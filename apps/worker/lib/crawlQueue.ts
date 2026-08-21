import { randomUUID } from "node:crypto";
import { prisma } from "@linkwarden/prisma";
import {
  CrawlJobStatus,
  CrawlPageStatus,
  Prisma,
} from "@linkwarden/prisma/client";
import {
  getCrawlRetryDelayMs,
  getTerminalCrawlStatus,
} from "@linkwarden/lib/crawlState";

const ACTIVE_JOB_STATUSES: CrawlJobStatus[] = [
  CrawlJobStatus.QUEUED,
  CrawlJobStatus.RUNNING,
];

const readNonNegativeInteger = (
  value: string | undefined,
  fallback: number
) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
};

export const CRAWL_REQUEST_DELAY_MS = readNonNegativeInteger(
  process.env.CRAWL_REQUEST_DELAY_MS,
  500
);
export const CRAWL_MAX_RETRIES = Math.max(
  1,
  readNonNegativeInteger(process.env.CRAWL_MAX_RETRIES, 3)
);

const browserTimeoutMinutes = Math.max(
  1,
  readNonNegativeInteger(process.env.BROWSER_TIMEOUT, 5)
);
const CRAWL_LEASE_TIMEOUT_MS = (browserTimeoutMinutes + 2) * 60_000;

const crawlPageInclude = Prisma.validator<Prisma.CrawlPageInclude>()({
  link: {
    include: {
      collection: { include: { owner: true } },
      tags: true,
    },
  },
  crawlJob: {
    include: {
      owner: { select: { id: true, preventDuplicateLinks: true } },
      seedLink: { include: { tags: true } },
    },
  },
});

export type ClaimedCrawlPage = Prisma.CrawlPageGetPayload<{
  include: typeof crawlPageInclude;
}> & { leaseId: string };

async function recoverExpiredClaims(now: Date) {
  await prisma.crawlPage.updateMany({
    where: {
      status: CrawlPageStatus.PROCESSING,
      crawlJob: {
        OR: [
          { leaseId: null },
          { leaseExpiresAt: null },
          { leaseExpiresAt: { lt: now } },
        ],
      },
    },
    data: {
      status: CrawlPageStatus.PENDING,
      startedAt: null,
      nextAttemptAt: now,
      lastError: "Worker lease expired; page returned to the queue.",
    },
  });

  await prisma.crawlJob.updateMany({
    where: { leaseExpiresAt: { lt: now } },
    data: { leaseId: null, leaseExpiresAt: null },
  });

  await prisma.crawlHostLease.updateMany({
    where: { leaseExpiresAt: { lt: now } },
    data: { leaseId: null, leaseExpiresAt: null },
  });
}

async function releaseJobLease(
  crawlJobId: number,
  leaseId: string,
  nextRequestAt?: Date
) {
  await prisma.crawlJob.updateMany({
    where: { id: crawlJobId, leaseId },
    data: { leaseId: null, leaseExpiresAt: null, nextRequestAt },
  });
}

export async function claimNextCrawlPage(): Promise<ClaimedCrawlPage | null> {
  const now = new Date();
  await recoverExpiredClaims(now);
  const skippedJobIds: number[] = [];

  for (let attempt = 0; attempt < 20; attempt++) {
    const candidateJob = await prisma.crawlJob.findFirst({
      where: {
        ...(skippedJobIds.length > 0 ? { id: { notIn: skippedJobIds } } : {}),
        status: { in: ACTIVE_JOB_STATUSES },
        AND: [
          {
            OR: [
              { leaseId: null },
              { leaseExpiresAt: null },
              { leaseExpiresAt: { lt: now } },
            ],
          },
          {
            OR: [{ nextRequestAt: null }, { nextRequestAt: { lte: now } }],
          },
        ],
        pages: {
          some: {
            status: CrawlPageStatus.PENDING,
            nextAttemptAt: { lte: now },
          },
        },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });

    if (!candidateJob) return null;

    const leaseId = randomUUID();
    const leaseExpiresAt = new Date(now.getTime() + CRAWL_LEASE_TIMEOUT_MS);
    const claimedJob = await prisma.crawlJob.updateMany({
      where: {
        id: candidateJob.id,
        status: { in: ACTIVE_JOB_STATUSES },
        OR: [
          { leaseId: null },
          { leaseExpiresAt: null },
          { leaseExpiresAt: { lt: now } },
        ],
      },
      data: {
        leaseId,
        leaseExpiresAt,
        status: CrawlJobStatus.RUNNING,
        startedAt: candidateJob.startedAt ?? now,
      },
    });

    if (claimedJob.count !== 1) continue;

    await prisma.crawlHostLease.upsert({
      where: { hostname: candidateJob.scopeHostname },
      create: { hostname: candidateJob.scopeHostname },
      update: {},
    });

    const claimedHost = await prisma.crawlHostLease.updateMany({
      where: {
        hostname: candidateJob.scopeHostname,
        availableAt: { lte: now },
        OR: [
          { leaseId: null },
          { leaseExpiresAt: null },
          { leaseExpiresAt: { lt: now } },
        ],
      },
      data: { leaseId, leaseExpiresAt },
    });

    if (claimedHost.count !== 1) {
      await releaseJobLease(
        candidateJob.id,
        leaseId,
        new Date(now.getTime() + Math.max(CRAWL_REQUEST_DELAY_MS, 250))
      );
      skippedJobIds.push(candidateJob.id);
      continue;
    }

    const candidatePage = await prisma.crawlPage.findFirst({
      where: {
        crawlJobId: candidateJob.id,
        status: CrawlPageStatus.PENDING,
        nextAttemptAt: { lte: now },
      },
      orderBy: [{ depth: "asc" }, { id: "asc" }],
    });

    if (!candidatePage) {
      await releaseCrawlLeases({
        crawlJobId: candidateJob.id,
        hostname: candidateJob.scopeHostname,
        leaseId,
        applyDelay: false,
      });
      skippedJobIds.push(candidateJob.id);
      continue;
    }

    const claimedPage = await prisma.crawlPage.updateMany({
      where: { id: candidatePage.id, status: CrawlPageStatus.PENDING },
      data: {
        status: CrawlPageStatus.PROCESSING,
        attempts: { increment: 1 },
        startedAt: now,
        lastError: null,
      },
    });

    if (claimedPage.count !== 1) {
      await releaseCrawlLeases({
        crawlJobId: candidateJob.id,
        hostname: candidateJob.scopeHostname,
        leaseId,
        applyDelay: false,
      });
      skippedJobIds.push(candidateJob.id);
      continue;
    }

    const page = await prisma.crawlPage.findUnique({
      where: { id: candidatePage.id },
      include: crawlPageInclude,
    });

    if (!page) {
      await releaseCrawlLeases({
        crawlJobId: candidateJob.id,
        hostname: candidateJob.scopeHostname,
        leaseId,
        applyDelay: false,
      });
      skippedJobIds.push(candidateJob.id);
      continue;
    }

    return { ...page, leaseId };
  }

  return null;
}

export async function releaseCrawlLeases({
  crawlJobId,
  hostname,
  leaseId,
  applyDelay = true,
}: {
  crawlJobId: number;
  hostname: string;
  leaseId: string;
  applyDelay?: boolean;
}) {
  const availableAt = new Date(
    Date.now() + (applyDelay ? CRAWL_REQUEST_DELAY_MS : 0)
  );

  await prisma.$transaction([
    prisma.crawlJob.updateMany({
      where: { id: crawlJobId, leaseId },
      data: {
        leaseId: null,
        leaseExpiresAt: null,
        nextRequestAt: availableAt,
      },
    }),
    prisma.crawlHostLease.updateMany({
      where: { hostname, leaseId },
      data: {
        leaseId: null,
        leaseExpiresAt: null,
        availableAt,
      },
    }),
  ]);
}

export async function finalizeCrawlJob(crawlJobId: number) {
  const job = await prisma.crawlJob.findUnique({
    where: { id: crawlJobId },
    select: { status: true, stopReason: true },
  });

  if (!job || job.status === CrawlJobStatus.CANCELED) return;

  const groups = await prisma.crawlPage.groupBy({
    by: ["status"],
    where: { crawlJobId },
    _count: { _all: true },
  });
  const count = (status: CrawlPageStatus) =>
    groups.find((group) => group.status === status)?._count._all ?? 0;

  if (
    count(CrawlPageStatus.PENDING) > 0 ||
    count(CrawlPageStatus.PROCESSING) > 0
  ) {
    return;
  }

  const completed = count(CrawlPageStatus.COMPLETED);
  const failed = count(CrawlPageStatus.FAILED);
  const status = getTerminalCrawlStatus({
    completed,
    failed,
    stopReason: job.stopReason,
  }) as CrawlJobStatus;

  await prisma.crawlJob.updateMany({
    where: {
      id: crawlJobId,
      status: { in: ACTIVE_JOB_STATUSES },
    },
    data: { status, completedAt: new Date() },
  });
}

export async function markCrawlPageCompleted(page: ClaimedCrawlPage) {
  await prisma.crawlPage.updateMany({
    where: {
      id: page.id,
      status: CrawlPageStatus.PROCESSING,
      linkId: page.linkId,
    },
    data: {
      status: CrawlPageStatus.COMPLETED,
      completedAt: new Date(),
      lastError: null,
    },
  });
  await finalizeCrawlJob(page.crawlJobId);
}

export async function markCrawlPageCanceled(page: ClaimedCrawlPage) {
  await prisma.crawlPage.updateMany({
    where: { id: page.id, status: CrawlPageStatus.PROCESSING },
    data: { status: CrawlPageStatus.CANCELED, completedAt: new Date() },
  });
}

async function resetCreatedLinkForRetry(page: ClaimedCrawlPage) {
  if (!page.createdLink || !page.linkId) return;

  const link = await prisma.link.findUnique({ where: { id: page.linkId } });
  if (!link) return;

  await prisma.link.update({
    where: { id: link.id },
    data: {
      lastPreserved: null,
      readable: link.readable === "unavailable" ? null : undefined,
      image: link.image === "unavailable" ? null : undefined,
      monolith: link.monolith === "unavailable" ? null : undefined,
      pdf: link.pdf === "unavailable" ? null : undefined,
      preview: link.preview === "unavailable" ? null : undefined,
    },
  });
}

async function markCreatedLinkUnavailable(page: ClaimedCrawlPage) {
  if (!page.createdLink || !page.linkId) return;

  const link = await prisma.link.findUnique({ where: { id: page.linkId } });
  if (!link || link.lastPreserved) return;

  await prisma.link.update({
    where: { id: link.id },
    data: {
      lastPreserved: new Date(),
      readable: link.readable ?? "unavailable",
      image: link.image ?? "unavailable",
      monolith: link.monolith ?? "unavailable",
      pdf: link.pdf ?? "unavailable",
      preview: link.preview ?? "unavailable",
      indexVersion: null,
    },
  });
}

export async function failOrRetryCrawlPage(
  page: ClaimedCrawlPage,
  error: unknown
) {
  const message =
    error instanceof Error ? error.message.slice(0, 4_000) : String(error);

  if (page.attempts < CRAWL_MAX_RETRIES) {
    await resetCreatedLinkForRetry(page);
    const retryDelay = getCrawlRetryDelayMs(page.attempts);
    await prisma.crawlPage.updateMany({
      where: { id: page.id, status: CrawlPageStatus.PROCESSING },
      data: {
        status: CrawlPageStatus.PENDING,
        nextAttemptAt: new Date(Date.now() + retryDelay),
        startedAt: null,
        lastError: message,
      },
    });
    return;
  }

  await markCreatedLinkUnavailable(page);
  await prisma.crawlPage.updateMany({
    where: { id: page.id, status: CrawlPageStatus.PROCESSING },
    data: {
      status: CrawlPageStatus.FAILED,
      completedAt: new Date(),
      lastError: message,
    },
  });
  await finalizeCrawlJob(page.crawlJobId);
}
