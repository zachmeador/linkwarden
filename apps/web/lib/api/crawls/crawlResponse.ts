import { prisma } from "@linkwarden/prisma";
import { CrawlCounts } from "@linkwarden/types/global";

const emptyCounts = (): CrawlCounts => ({
  total: 0,
  pending: 0,
  processing: 0,
  completed: 0,
  failed: 0,
  canceled: 0,
});

export async function addCrawlCounts<T extends { id: number }>(jobs: T[]) {
  const countsByJob = new Map(jobs.map((job) => [job.id, emptyCounts()]));

  const groups = jobs.length
    ? await prisma.crawlPage.groupBy({
        by: ["crawlJobId", "status"],
        where: { crawlJobId: { in: jobs.map((job) => job.id) } },
        _count: { _all: true },
      })
    : [];

  for (const group of groups) {
    const counts = countsByJob.get(group.crawlJobId)!;
    counts.total += group._count._all;
    counts[group.status.toLowerCase() as Exclude<keyof CrawlCounts, "total">] +=
      group._count._all;
  }

  return jobs.map((job) => ({ ...job, counts: countsByJob.get(job.id)! }));
}
