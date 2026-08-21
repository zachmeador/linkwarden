import type { NextApiRequest, NextApiResponse } from "next";
import { prisma } from "@linkwarden/prisma";
import verifyUser from "@/lib/api/verifyUser";

export default async function retryCrawl(
  req: NextApiRequest,
  res: NextApiResponse
) {
  const user = await verifyUser({ req, res });
  if (!user) return;

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ response: "Method not allowed." });
  }

  if (process.env.NEXT_PUBLIC_DEMO === "true") {
    return res.status(400).json({ response: "This action is disabled." });
  }

  const crawlJobId = Number(req.query.id);
  if (!Number.isInteger(crawlJobId)) {
    return res.status(400).json({ response: "Invalid crawl id." });
  }

  const existing = await prisma.crawlJob.findFirst({
    where: { id: crawlJobId, ownerId: user.id },
    select: { id: true, status: true },
  });

  if (!existing) {
    return res.status(404).json({ response: "Crawl not found." });
  }

  if (existing.status === "QUEUED" || existing.status === "RUNNING") {
    return res
      .status(409)
      .json({ response: "Wait for the active crawl before retrying pages." });
  }

  const failedPages = await prisma.crawlPage.findMany({
    where: { crawlJobId, status: "FAILED" },
    select: {
      createdLink: true,
      link: {
        select: {
          id: true,
          readable: true,
          image: true,
          monolith: true,
          pdf: true,
          preview: true,
        },
      },
    },
  });

  if (failedPages.length === 0) {
    return res
      .status(400)
      .json({ response: "This crawl has no failed pages." });
  }

  const createdLinks = new Map(
    failedPages
      .filter((page) => page.createdLink && page.link)
      .map((page) => [page.link!.id, page.link!])
  );

  await prisma.$transaction([
    ...Array.from(createdLinks.values()).map((link) =>
      prisma.link.update({
        where: { id: link.id },
        data: {
          lastPreserved: null,
          readable: link.readable === "unavailable" ? null : undefined,
          image: link.image === "unavailable" ? null : undefined,
          monolith: link.monolith === "unavailable" ? null : undefined,
          pdf: link.pdf === "unavailable" ? null : undefined,
          preview: link.preview === "unavailable" ? null : undefined,
        },
      })
    ),
    prisma.crawlPage.updateMany({
      where: { crawlJobId, status: "FAILED" },
      data: {
        status: "PENDING",
        attempts: 0,
        lastError: null,
        nextAttemptAt: new Date(),
        startedAt: null,
        completedAt: null,
      },
    }),
    prisma.crawlJob.update({
      where: { id: crawlJobId },
      data: {
        status: "QUEUED",
        stopReason: null,
        completedAt: null,
        canceledAt: null,
      },
    }),
  ]);

  return res.status(200).json({ response: "Failed pages queued for retry." });
}
