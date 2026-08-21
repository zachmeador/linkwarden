import type { NextApiRequest, NextApiResponse } from "next";
import { prisma } from "@linkwarden/prisma";
import verifyUser from "@/lib/api/verifyUser";
import { addCrawlCounts } from "@/lib/api/crawls/crawlResponse";

export default async function crawls(
  req: NextApiRequest,
  res: NextApiResponse
) {
  const user = await verifyUser({ req, res });
  if (!user) return;

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ response: "Method not allowed." });
  }

  const seedLinkId = req.query.seedLinkId
    ? Number(req.query.seedLinkId)
    : undefined;

  if (seedLinkId !== undefined && !Number.isInteger(seedLinkId)) {
    return res.status(400).json({ response: "Invalid seed link id." });
  }

  const jobs = await prisma.crawlJob.findMany({
    where: {
      ownerId: user.id,
      seedLinkId,
    },
    include: {
      seedLink: {
        select: { id: true, name: true, url: true },
      },
      collection: {
        select: { id: true, name: true },
      },
    },
    orderBy: { id: "desc" },
    take: 50,
  });

  return res.status(200).json({ response: await addCrawlCounts(jobs) });
}
