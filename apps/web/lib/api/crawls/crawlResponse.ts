import { prisma } from "@linkwarden/prisma";
import { CrawlPageStatus } from "@linkwarden/prisma/client";

export type CrawlCounts = {
  total: number;
  pending: number;
  processing: number;
  completed: number;
  failed: number;
  canceled: number;
};

const emptyCounts = (): CrawlCounts => ({
  total: 0,
  pending: 0,
  processing: 0,
  completed: 0,
  failed: 0,
  canceled: 0,
});

export async function getCrawlCounts(crawlJobIds: number[]) {
  const countsByJob = new Map<number, CrawlCounts>();
  crawlJobIds.forEach((id) => countsByJob.set(id, emptyCounts()));

  if (crawlJobIds.length === 0) return countsByJob;

  const groups = await prisma.crawlPage.groupBy({
    by: ["crawlJobId", "status"],
    where: { crawlJobId: { in: crawlJobIds } },
    _count: { _all: true },
  });

  for (const group of groups) {
    const counts = countsByJob.get(group.crawlJobId) ?? emptyCounts();
    const count = group._count._all;
    counts.total += count;

    if (group.status === CrawlPageStatus.PENDING) counts.pending += count;
    else if (group.status === CrawlPageStatus.PROCESSING)
      counts.processing += count;
    else if (group.status === CrawlPageStatus.COMPLETED)
      counts.completed += count;
    else if (group.status === CrawlPageStatus.FAILED) counts.failed += count;
    else if (group.status === CrawlPageStatus.CANCELED)
      counts.canceled += count;

    countsByJob.set(group.crawlJobId, counts);
  }

  return countsByJob;
}

export async function addCrawlCounts<T extends { id: number }>(jobs: T[]) {
  const countsByJob = await getCrawlCounts(jobs.map((job) => job.id));
  return jobs.map((job) => ({
    ...job,
    counts: countsByJob.get(job.id) ?? emptyCounts(),
  }));
}
