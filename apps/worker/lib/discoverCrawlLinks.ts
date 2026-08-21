import { Page } from "playwright";
import { prisma } from "@linkwarden/prisma";
import { CrawlJobStatus, Prisma } from "@linkwarden/prisma/client";
import {
  canDiscoverAtDepth,
  canonicalizeCrawlUrl,
  getCrawlScopeHostname,
  normalizeCrawlCandidate,
} from "@linkwarden/lib/crawlUrl";
import { hashCrawlUrl } from "@linkwarden/lib/crawlHash";
import { isUrlSafeForServerSideFetch } from "@linkwarden/lib/ssrf";
import { hasPassedLimit } from "@linkwarden/lib/verifyCapacity";
import { ClaimedCrawlPage } from "./crawlQueue";

type DiscoveredAnchor = {
  href: string;
  text: string;
};

const configuredLinksPerPage = Number(process.env.CRAWL_MAX_LINKS_PER_PAGE);
const MAX_LINKS_PER_PAGE =
  Number.isInteger(configuredLinksPerPage) && configuredLinksPerPage > 0
    ? Math.min(configuredLinksPerPage, 20_000)
    : 5_000;

const ACTIVE_JOB_STATUSES: CrawlJobStatus[] = [
  CrawlJobStatus.QUEUED,
  CrawlJobStatus.RUNNING,
];

function duplicateUrlVariants(canonicalUrl: string) {
  const withoutTrailingSlash = canonicalUrl.replace(/\/+$/, "");
  return withoutTrailingSlash === canonicalUrl
    ? [canonicalUrl]
    : [canonicalUrl, withoutTrailingSlash];
}

async function extractAnchors(page: Page): Promise<DiscoveredAnchor[]> {
  return page.locator("a[href]").evaluateAll(
    (anchors, maximum) =>
      anchors.slice(0, maximum).map((anchor) => ({
        href: (anchor as HTMLAnchorElement).href,
        text: (anchor.textContent ?? "").replace(/\s+/g, " ").trim(),
      })),
    MAX_LINKS_PER_PAGE
  );
}

async function resolveEffectiveScope(page: Page, crawlPage: ClaimedCrawlPage) {
  const finalUrl = canonicalizeCrawlUrl(page.url());
  if (!finalUrl) return null;

  if (crawlPage.depth !== 0) {
    return {
      finalUrl,
      scopeHostname: crawlPage.crawlJob.scopeHostname,
    };
  }

  const scopeHostname = getCrawlScopeHostname(finalUrl);
  if (!scopeHostname) return null;

  await prisma.crawlJob.updateMany({
    where: {
      id: crawlPage.crawlJobId,
      status: { in: ACTIVE_JOB_STATUSES },
    },
    data: { effectiveUrl: finalUrl, scopeHostname },
  });

  return { finalUrl, scopeHostname };
}

async function findExistingLink(
  client: Prisma.TransactionClient | typeof prisma,
  crawlPage: ClaimedCrawlPage,
  canonicalUrl: string,
  canonicalHash: string
) {
  if (!crawlPage.crawlJob.owner.preventDuplicateLinks) return null;

  return client.link.findFirst({
    where: {
      collection: { ownerId: crawlPage.crawlJob.ownerId },
      OR: [
        { url: { in: duplicateUrlVariants(canonicalUrl) } },
        {
          crawlPages: {
            some: {
              canonicalHash,
              crawlJob: { ownerId: crawlPage.crawlJob.ownerId },
            },
          },
        },
      ],
    },
    select: { id: true },
  });
}

async function enqueueCandidate(
  crawlPage: ClaimedCrawlPage,
  candidate: { url: string; text: string }
) {
  const canonicalHash = hashCrawlUrl(candidate.url);
  const existingCrawlPage = await prisma.crawlPage.findUnique({
    where: {
      crawlJobId_canonicalHash: {
        crawlJobId: crawlPage.crawlJobId,
        canonicalHash,
      },
    },
    select: { canonicalUrl: true },
  });

  if (existingCrawlPage) {
    if (existingCrawlPage.canonicalUrl !== candidate.url) {
      throw new Error("Crawl URL hash collision detected.");
    }
    return { inserted: false, stopped: false };
  }

  const existingLink = await findExistingLink(
    prisma,
    crawlPage,
    candidate.url,
    canonicalHash
  );

  if (!existingLink && (await hasPassedLimit(crawlPage.crawlJob.ownerId, 1))) {
    await prisma.crawlJob.updateMany({
      where: {
        id: crawlPage.crawlJobId,
        status: { in: ACTIVE_JOB_STATUSES },
      },
      data: { stopReason: "ACCOUNT_LINK_LIMIT_REACHED" },
    });
    return { inserted: false, stopped: true };
  }

  return prisma.$transaction(
    async (tx) => {
      const activeJob = await tx.crawlJob.updateMany({
        where: {
          id: crawlPage.crawlJobId,
          status: { in: ACTIVE_JOB_STATUSES },
        },
        data: { updatedAt: new Date() },
      });

      if (activeJob.count !== 1) {
        return { inserted: false, stopped: true };
      }

      const job = await tx.crawlJob.findUnique({
        where: { id: crawlPage.crawlJobId },
        select: { maxPages: true },
      });

      if (!job) {
        return { inserted: false, stopped: true };
      }

      const existingPage = await tx.crawlPage.findUnique({
        where: {
          crawlJobId_canonicalHash: {
            crawlJobId: crawlPage.crawlJobId,
            canonicalHash,
          },
        },
        select: { canonicalUrl: true },
      });

      if (existingPage) {
        if (existingPage.canonicalUrl !== candidate.url) {
          throw new Error("Crawl URL hash collision detected.");
        }
        return { inserted: false, stopped: false };
      }

      const currentPageCount = await tx.crawlPage.count({
        where: { crawlJobId: crawlPage.crawlJobId },
      });

      if (currentPageCount >= job.maxPages) {
        await tx.crawlJob.update({
          where: { id: crawlPage.crawlJobId },
          data: { stopReason: "PAGE_LIMIT_REACHED" },
        });
        return { inserted: false, stopped: true };
      }

      const link =
        existingLink ??
        (await tx.link.create({
          data: {
            url: candidate.url,
            name: (candidate.text || candidate.url).slice(0, 2_048),
            description: "",
            type: "url",
            createdBy: { connect: { id: crawlPage.crawlJob.ownerId } },
            collection: {
              connect: { id: crawlPage.crawlJob.collectionId },
            },
            tags: {
              connect: (
                crawlPage.crawlJob.seedLink?.tags ??
                crawlPage.link?.tags ??
                []
              ).map((tag) => ({ id: tag.id })),
            },
          },
          select: { id: true },
        }));

      await tx.crawlPage.create({
        data: {
          crawlJob: { connect: { id: crawlPage.crawlJobId } },
          parent: { connect: { id: crawlPage.id } },
          link: { connect: { id: link.id } },
          url: candidate.url,
          canonicalUrl: candidate.url,
          canonicalHash,
          depth: crawlPage.depth + 1,
          createdLink: !existingLink,
        },
      });

      return { inserted: true, stopped: false };
    },
    { timeout: 30_000 }
  );
}

export default async function discoverCrawlLinks(
  page: Page,
  crawlPage: ClaimedCrawlPage
) {
  if (!canDiscoverAtDepth(crawlPage.depth, crawlPage.crawlJob.maxDepth)) {
    return;
  }

  const effectiveScope = await resolveEffectiveScope(page, crawlPage);
  if (!effectiveScope) return;

  const anchors = await extractAnchors(page);
  const candidates = new Map<string, string>();

  for (const anchor of anchors) {
    const normalized = normalizeCrawlCandidate({
      href: anchor.href,
      pageUrl: effectiveScope.finalUrl,
      scopeHostname: effectiveScope.scopeHostname,
    });
    if (normalized && !candidates.has(normalized)) {
      candidates.set(normalized, anchor.text);
    }
  }

  for (const [url, text] of candidates) {
    const freshJob = await prisma.crawlJob.findUnique({
      where: { id: crawlPage.crawlJobId },
      select: { status: true },
    });
    if (!freshJob || !ACTIVE_JOB_STATUSES.includes(freshJob.status)) return;

    if (!(await isUrlSafeForServerSideFetch(url))) continue;

    const result = await enqueueCandidate(crawlPage, { url, text });
    if (result.stopped) return;
  }
}
