import { prisma } from "@linkwarden/prisma";
import fetchTitleAndHeaders from "@/lib/shared/fetchTitleAndHeaders";
import { createFolder } from "@linkwarden/filesystem";
import setCollection from "../../setCollection";
import {
  PostLinkSchema,
  PostLinkSchemaType,
} from "@linkwarden/lib/schemaValidation";
import { hasPassedLimit } from "@linkwarden/lib/verifyCapacity";
import { nextCollectionOrder } from "@linkwarden/lib/linkOrder";
import { isUrlSafeForServerSideFetch } from "@linkwarden/lib/ssrf";
import {
  ABSOLUTE_CRAWL_PAGE_LIMIT,
  canonicalizeCrawlUrl,
  DEFAULT_CRAWL_PAGE_LIMIT,
  getCrawlScopeHostname,
} from "@linkwarden/lib/crawlUrl";
import { hashCrawlUrl } from "@linkwarden/lib/crawlHash";

function getCrawlPageLimit(requestedLimit?: number) {
  const configuredLimit = Number(process.env.CRAWL_MAX_PAGES);
  const deploymentLimit =
    Number.isInteger(configuredLimit) && configuredLimit > 0
      ? Math.min(configuredLimit, ABSOLUTE_CRAWL_PAGE_LIMIT)
      : ABSOLUTE_CRAWL_PAGE_LIMIT;

  return Math.min(requestedLimit ?? DEFAULT_CRAWL_PAGE_LIMIT, deploymentLimit);
}

export default async function postLink(
  body: PostLinkSchemaType,
  userId: number
) {
  const dataValidation = PostLinkSchema.safeParse(body);

  if (!dataValidation.success) {
    return {
      response: `Error: ${
        dataValidation.error.issues[0].message
      } [${dataValidation.error.issues[0].path.join(", ")}]`,
      status: 400,
    };
  }

  const link = dataValidation.data;
  const crawlDepth = link.crawl?.depth ?? 0;
  const crawlEnabled = crawlDepth > 0;
  const crawlCanonicalUrl = link.url ? canonicalizeCrawlUrl(link.url) : null;
  const crawlScopeHostname = crawlCanonicalUrl
    ? getCrawlScopeHostname(crawlCanonicalUrl)
    : null;
  const crawlPageLimit = getCrawlPageLimit(link.crawl?.maxPages);
  const shouldPreserveUrl = link.url
    ? await isUrlSafeForServerSideFetch(link.url)
    : false;

  const linkCollection = await setCollection({
    userId,
    collectionId: link.collection?.id,
    collectionName: link.collection?.name,
  });

  if (!linkCollection)
    return { response: "Collection is not accessible.", status: 400 };

  const user = await prisma.user.findUnique({
    where: {
      id: userId,
    },
  });

  if (user?.preventDuplicateLinks) {
    const url = link.url?.trim().replace(/\/+$/, ""); // trim and remove trailing slashes from the URL
    const hasWwwPrefix = url?.includes(`://www.`);
    const urlWithoutWww = hasWwwPrefix ? url?.replace(`://www.`, "://") : url;
    const urlWithWww = hasWwwPrefix ? url : url?.replace("://", `://www.`);

    const existingLink = await prisma.link.findFirst({
      where: {
        OR: [{ url: urlWithWww }, { url: urlWithoutWww }],
        collection: {
          ownerId: userId,
        },
      },
      include: { tags: true, collection: true },
    });

    if (existingLink && crawlEnabled) {
      if (
        !crawlCanonicalUrl ||
        !crawlScopeHostname ||
        !shouldPreserveUrl ||
        existingLink.type !== "url"
      ) {
        return {
          response: "Recursive archiving requires a safe HTTP(S) webpage URL.",
          status: 400,
        };
      }

      const crawlJob = await prisma.crawlJob.create({
        data: {
          owner: { connect: { id: userId } },
          seedLink: { connect: { id: existingLink.id } },
          collection: { connect: { id: existingLink.collectionId } },
          requestedUrl: link.url!.trim(),
          scopeHostname: crawlScopeHostname,
          maxDepth: crawlDepth,
          maxPages: crawlPageLimit,
          pages: {
            create: {
              link: { connect: { id: existingLink.id } },
              url: link.url!.trim(),
              canonicalUrl: crawlCanonicalUrl,
              canonicalHash: hashCrawlUrl(crawlCanonicalUrl),
              depth: 0,
              createdLink: false,
            },
          },
        },
      });

      return {
        response: { ...existingLink, crawlJobId: crawlJob.id },
        status: 200,
      };
    }

    if (existingLink)
      return {
        response: "Link already exists",
        status: 409,
      };
  }

  const hasTooManyLinks = await hasPassedLimit(userId, 1);

  if (hasTooManyLinks) {
    return {
      response: `Your subscription has reached the maximum number of links allowed.`,
      status: 400,
    };
  }

  const { title = "", headers = new Headers() } =
    link.url && shouldPreserveUrl ? await fetchTitleAndHeaders(link.url) : {};

  const name =
    link.name && link.name !== ""
      ? link.name
      : link.url
        ? shouldPreserveUrl && title
          ? title
          : link.url
        : "";

  const contentType = headers?.get("content-type");
  let linkType = "url";
  let imageExtension = "png";

  if (!link.url) linkType = link.type || "url";
  else if (contentType === "application/pdf") linkType = "pdf";
  else if (contentType?.startsWith("image")) {
    linkType = "image";
    if (contentType === "image/jpeg") imageExtension = "jpeg";
    else if (contentType === "image/png") imageExtension = "png";
  }

  if (
    crawlEnabled &&
    (!link.url ||
      !shouldPreserveUrl ||
      !crawlCanonicalUrl ||
      !crawlScopeHostname ||
      linkType !== "url")
  ) {
    return {
      response: "Recursive archiving requires a safe HTTP(S) webpage URL.",
      status: 400,
    };
  }

  if (!link.tags) link.tags = [];

  const collectionOrder = await nextCollectionOrder(linkCollection.id);

  const { newLink, crawlJobId } = await prisma.$transaction(async (tx) => {
    const newLink = await tx.link.create({
      data: {
        url: link.url?.trim() || null,
        collectionOrder,
        name,
        description: link.description,
        type: linkType,
        createdBy: {
          connect: {
            id: userId,
          },
        },
        collection: {
          connect: {
            id: linkCollection.id,
          },
        },
        tags: {
          connectOrCreate: link.tags?.map((tag) => ({
            where: {
              name_ownerId: {
                name: tag.name.trim(),
                ownerId: linkCollection.ownerId,
              },
            },
            create: {
              name: tag.name.trim(),
              owner: {
                connect: {
                  id: linkCollection.ownerId,
                },
              },
            },
          })),
        },
        ...(!shouldPreserveUrl && link.url
          ? {
              lastPreserved: new Date().toISOString(),
              readable: "unavailable",
              image: "unavailable",
              monolith: "unavailable",
              pdf: "unavailable",
              preview: "unavailable",
              indexVersion: null,
            }
          : {}),
      },
      include: { tags: true, collection: true },
    });

    const crawlJob =
      crawlEnabled && crawlCanonicalUrl && crawlScopeHostname && link.url
        ? await tx.crawlJob.create({
            data: {
              owner: { connect: { id: userId } },
              seedLink: { connect: { id: newLink.id } },
              collection: { connect: { id: newLink.collectionId } },
              requestedUrl: link.url.trim(),
              scopeHostname: crawlScopeHostname,
              maxDepth: crawlDepth,
              maxPages: crawlPageLimit,
              pages: {
                create: {
                  link: { connect: { id: newLink.id } },
                  url: link.url.trim(),
                  canonicalUrl: crawlCanonicalUrl,
                  canonicalHash: hashCrawlUrl(crawlCanonicalUrl),
                  depth: 0,
                  createdLink: true,
                },
              },
            },
          })
        : null;

    return { newLink, crawlJobId: crawlJob?.id };
  });

  await prisma.link.update({
    where: { id: newLink.id },
    data: {
      image: link.image
        ? `archives/${newLink.collectionId}/${newLink.id}.${
            link.image === "png" ? "png" : "jpeg"
          }`
        : undefined,
    },
  });

  createFolder({ filePath: `archives/${newLink.collectionId}` });

  return {
    response: crawlJobId ? { ...newLink, crawlJobId } : newLink,
    status: 200,
  };
}
