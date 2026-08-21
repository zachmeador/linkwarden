import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => {
  const jobs = [
    {
      id: 1,
      ownerId: 1,
      seedLinkId: 10,
      collectionId: 20,
      requestedUrl: "https://example.com/",
      effectiveUrl: null,
      scopeHostname: "example.com",
      maxDepth: 2,
      maxPages: 500,
      status: "QUEUED",
      stopReason: null,
      nextRequestAt: null,
      leaseId: null,
      leaseExpiresAt: null,
      startedAt: null,
      completedAt: null,
      canceledAt: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    },
    {
      id: 2,
      ownerId: 2,
      seedLinkId: 20,
      collectionId: 30,
      requestedUrl: "https://other.test/",
      effectiveUrl: null,
      scopeHostname: "other.test",
      maxDepth: 1,
      maxPages: 100,
      status: "QUEUED",
      stopReason: null,
      nextRequestAt: null,
      leaseId: null,
      leaseExpiresAt: null,
      startedAt: null,
      completedAt: null,
      canceledAt: null,
      createdAt: new Date(1),
      updatedAt: new Date(1),
    },
  ];

  const state = {
    enabledJobIds: new Set([1]),
    jobLeases: new Map<number, string>(),
    hostLeases: new Map<string, string>(),
    blockedHosts: new Set<string>(),
    pageStatuses: new Map<number, string>([
      [100, "PENDING"],
      [200, "PENDING"],
    ]),
    attempts: new Map<number, number>([
      [100, 0],
      [200, 0],
    ]),
  };

  const prisma = {
    crawlJob: {
      findFirst: vi.fn(async ({ where }: any) => {
        const excluded = new Set(where.id?.notIn ?? []);
        return (
          jobs.find(
            (job) =>
              state.enabledJobIds.has(job.id) &&
              !excluded.has(job.id) &&
              !state.jobLeases.has(job.id) &&
              state.pageStatuses.get(job.id * 100) === "PENDING"
          ) ?? null
        );
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        if (!where.id) return { count: 0 };

        if (data.leaseId && !state.jobLeases.has(where.id)) {
          state.jobLeases.set(where.id, data.leaseId);
          return { count: 1 };
        }

        if (
          data.leaseId === null &&
          state.jobLeases.get(where.id) === where.leaseId
        ) {
          state.jobLeases.delete(where.id);
          return { count: 1 };
        }

        return { count: 0 };
      }),
    },
    crawlHostLease: {
      upsert: vi.fn(async () => ({})),
      updateMany: vi.fn(async ({ where, data }: any) => {
        if (!where.hostname) return { count: 0 };

        if (data.leaseId) {
          if (
            state.blockedHosts.has(where.hostname) ||
            state.hostLeases.has(where.hostname)
          ) {
            return { count: 0 };
          }

          state.hostLeases.set(where.hostname, data.leaseId);
          return { count: 1 };
        }

        if (
          data.leaseId === null &&
          state.hostLeases.get(where.hostname) === where.leaseId
        ) {
          state.hostLeases.delete(where.hostname);
          return { count: 1 };
        }

        return { count: 0 };
      }),
    },
    crawlPage: {
      updateMany: vi.fn(async ({ where }: any) => {
        if (!where.id) {
          let recovered = 0;
          for (const jobId of state.enabledJobIds) {
            const pageId = jobId * 100;
            if (
              state.pageStatuses.get(pageId) === "PROCESSING" &&
              !state.jobLeases.has(jobId)
            ) {
              state.pageStatuses.set(pageId, "PENDING");
              recovered += 1;
            }
          }
          return { count: recovered };
        }
        if (state.pageStatuses.get(where.id) === "PENDING") {
          state.pageStatuses.set(where.id, "PROCESSING");
          state.attempts.set(where.id, (state.attempts.get(where.id) ?? 0) + 1);
          return { count: 1 };
        }
        return { count: 0 };
      }),
      findFirst: vi.fn(async ({ where }: any) => {
        const id = where.crawlJobId * 100;
        return state.pageStatuses.get(id) === "PENDING"
          ? { id, crawlJobId: where.crawlJobId, depth: 0 }
          : null;
      }),
      findUnique: vi.fn(async ({ where }: any) => {
        const id = where.id;
        const job = jobs.find((candidate) => candidate.id === id / 100)!;
        return {
          id,
          crawlJobId: job.id,
          parentId: null,
          linkId: job.seedLinkId,
          url: job.requestedUrl,
          canonicalUrl: job.requestedUrl,
          canonicalHash: "a".repeat(64),
          depth: 0,
          status: state.pageStatuses.get(id),
          createdLink: true,
          attempts: state.attempts.get(id),
          lastError: null,
          nextAttemptAt: new Date(0),
          startedAt: new Date(),
          completedAt: null,
          createdAt: new Date(0),
          updatedAt: new Date(0),
          link: null,
          crawlJob: {
            ...job,
            owner: { id: job.ownerId, preventDuplicateLinks: false },
            seedLink: { id: job.seedLinkId, tags: [] },
          },
        };
      }),
    },
    $transaction: vi.fn(async (operations: Promise<unknown>[]) =>
      Promise.all(operations)
    ),
  };

  return { prisma, state };
});

vi.mock("@linkwarden/prisma", () => ({ prisma: mock.prisma }));

import { claimNextCrawlPage } from "./crawlQueue";

describe("crawl queue claiming", () => {
  beforeEach(() => {
    mock.state.enabledJobIds = new Set([1]);
    mock.state.jobLeases.clear();
    mock.state.hostLeases.clear();
    mock.state.blockedHosts.clear();
    mock.state.pageStatuses = new Map([
      [100, "PENDING"],
      [200, "PENDING"],
    ]);
    mock.state.attempts = new Map([
      [100, 0],
      [200, 0],
    ]);
    vi.clearAllMocks();
  });

  it("allows only one concurrent worker to claim a page from a job", async () => {
    const claims = await Promise.all([
      claimNextCrawlPage(),
      claimNextCrawlPage(),
    ]);

    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(mock.state.pageStatuses.get(100)).toBe("PROCESSING");
    expect(mock.state.attempts.get(100)).toBe(1);
    expect(mock.state.jobLeases.get(1)).toBeTruthy();
    expect(mock.state.hostLeases.get("example.com")).toBe(
      mock.state.jobLeases.get(1)
    );
  });

  it("skips a job on a busy host and claims a ready job on another host", async () => {
    mock.state.enabledJobIds = new Set([1, 2]);
    mock.state.blockedHosts.add("example.com");

    const claim = await claimNextCrawlPage();

    expect(claim?.crawlJobId).toBe(2);
    expect(mock.state.pageStatuses.get(100)).toBe("PENDING");
    expect(mock.state.pageStatuses.get(200)).toBe("PROCESSING");
    expect(mock.state.jobLeases.has(1)).toBe(false);
    expect(mock.state.jobLeases.get(2)).toBeTruthy();
  });

  it("recovers a processing page whose worker lease was lost", async () => {
    mock.state.pageStatuses.set(100, "PROCESSING");
    mock.state.attempts.set(100, 1);

    const claim = await claimNextCrawlPage();

    expect(claim?.id).toBe(100);
    expect(mock.state.pageStatuses.get(100)).toBe("PROCESSING");
    expect(mock.state.attempts.get(100)).toBe(2);
  });
});
