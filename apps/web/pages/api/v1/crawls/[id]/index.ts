import type { NextApiRequest, NextApiResponse } from "next";
import { prisma } from "@linkwarden/prisma";
import verifyUser from "@/lib/api/verifyUser";
import { addCrawlCounts } from "@/lib/api/crawls/crawlResponse";

export default async function crawl(req: NextApiRequest, res: NextApiResponse) {
  const user = await verifyUser({ req, res });
  if (!user) return;

  const crawlJobId = Number(req.query.id);
  if (!Number.isInteger(crawlJobId)) {
    return res.status(400).json({ response: "Invalid crawl id." });
  }

  const existing = await prisma.crawlJob.findFirst({
    where: { id: crawlJobId, ownerId: user.id },
    include: {
      seedLink: { select: { id: true, name: true, url: true } },
      collection: { select: { id: true, name: true } },
      pages: {
        orderBy: { id: "desc" },
        take: 100,
        select: {
          id: true,
          linkId: true,
          url: true,
          canonicalUrl: true,
          depth: true,
          status: true,
          attempts: true,
          lastError: true,
          createdAt: true,
          completedAt: true,
        },
      },
    },
  });

  if (!existing) {
    return res.status(404).json({ response: "Crawl not found." });
  }

  if (req.method === "GET") {
    const [response] = await addCrawlCounts([existing]);
    return res.status(200).json({ response });
  }

  if (req.method === "DELETE") {
    if (process.env.NEXT_PUBLIC_DEMO === "true") {
      return res.status(400).json({ response: "This action is disabled." });
    }

    if (existing.status !== "QUEUED" && existing.status !== "RUNNING") {
      return res
        .status(409)
        .json({ response: "Only an active crawl can be canceled." });
    }

    const now = new Date();

    await prisma.$transaction([
      prisma.crawlJob.updateMany({
        where: {
          id: crawlJobId,
          ownerId: user.id,
          status: { in: ["QUEUED", "RUNNING"] },
        },
        data: {
          status: "CANCELED",
          canceledAt: now,
          completedAt: now,
          leaseId: null,
          leaseExpiresAt: null,
        },
      }),
      prisma.link.updateMany({
        where: {
          lastPreserved: null,
          crawlPages: {
            some: {
              crawlJobId,
              status: { in: ["PENDING", "PROCESSING"] },
              createdLink: true,
            },
          },
          AND: {
            crawlPages: {
              none: {
                crawlJobId: { not: crawlJobId },
                status: { in: ["PENDING", "PROCESSING"] },
              },
            },
          },
        },
        data: {
          lastPreserved: now,
          readable: "unavailable",
          image: "unavailable",
          monolith: "unavailable",
          pdf: "unavailable",
          preview: "unavailable",
          indexVersion: null,
        },
      }),
      prisma.crawlPage.updateMany({
        where: {
          crawlJobId,
          status: { in: ["PENDING", "PROCESSING"] },
        },
        data: { status: "CANCELED", completedAt: now },
      }),
    ]);

    return res.status(200).json({ response: "Crawl canceled." });
  }

  res.setHeader("Allow", "GET, DELETE");
  return res.status(405).json({ response: "Method not allowed." });
}
