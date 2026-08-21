import { ReactElement } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import toast from "react-hot-toast";
import MainLayout from "@/layouts/MainLayout";
import getServerSideProps from "@/lib/client/getServerSideProps";
import { NextPageWithLayout } from "../_app";
import {
  useCancelCrawl,
  useCrawl,
  useRetryCrawl,
} from "@linkwarden/router/crawls";
import { Button } from "@/components/ui/button";

const ACTIVE_STATUSES = new Set(["QUEUED", "RUNNING"]);

const CrawlPage: NextPageWithLayout = () => {
  const router = useRouter();
  const crawlId = Number(router.query.id);
  const { data: crawl, isLoading, error } = useCrawl(crawlId);
  const cancelCrawl = useCancelCrawl();
  const retryCrawl = useRetryCrawl();

  if (isLoading) {
    return <div className="m-5 h-64 animate-pulse rounded-xl bg-base-200" />;
  }

  if (error || !crawl) {
    return (
      <div className="m-5 rounded-xl bg-base-200 p-5">
        {error instanceof Error ? error.message : "Crawl not found."}
      </div>
    );
  }

  const runAction = async (action: () => Promise<unknown>, message: string) => {
    try {
      await action();
      toast.success(message);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Crawl action failed."
      );
    }
  };

  return (
    <div className="flex h-full w-full flex-col gap-5 p-3 sm:p-5">
      <div className="rounded-xl bg-base-200 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-2xl font-thin">Recursive archive #{crawl.id}</p>
            <p className="mt-1 break-all text-sm text-neutral">
              {crawl.effectiveUrl || crawl.requestedUrl}
            </p>
          </div>
          <span className="rounded-full bg-base-300 px-3 py-1 text-sm">
            {crawl.status.toLowerCase()}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-6">
          <Stat label="Discovered" value={crawl.counts.total} />
          <Stat label="Queued" value={crawl.counts.pending} />
          <Stat label="Active" value={crawl.counts.processing} />
          <Stat label="Archived" value={crawl.counts.completed} />
          <Stat label="Failed" value={crawl.counts.failed} />
          <Stat label="Depth" value={crawl.maxDepth} />
        </div>

        <p className="mt-3 text-xs text-neutral">
          Exact hostname: {crawl.scopeHostname} · page limit: {crawl.maxPages}
          {crawl.stopReason ? ` · ${crawl.stopReason}` : ""}
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          <Button asChild variant="simple" size="sm">
            <Link href={`/links?crawlId=${crawl.id}`}>View crawl links</Link>
          </Button>
          {crawl.seedLinkId && (
            <Button asChild variant="simple" size="sm">
              <Link href={`/links/${crawl.seedLinkId}`}>
                View starting link
              </Link>
            </Button>
          )}
          {ACTIVE_STATUSES.has(crawl.status) && (
            <Button
              variant="destructive"
              size="sm"
              disabled={cancelCrawl.isPending}
              onClick={() =>
                runAction(
                  () => cancelCrawl.mutateAsync(crawl.id),
                  "Crawl canceled."
                )
              }
            >
              Cancel crawl
            </Button>
          )}
          {crawl.counts.failed > 0 && !ACTIVE_STATUSES.has(crawl.status) && (
            <Button
              variant="simple"
              size="sm"
              disabled={retryCrawl.isPending}
              onClick={() =>
                runAction(
                  () => retryCrawl.mutateAsync(crawl.id),
                  "Failed pages queued for retry."
                )
              }
            >
              Retry failed pages
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl bg-base-200">
        <div className="border-b border-base-300 p-4">
          <p className="font-medium">Recently discovered pages</p>
          <p className="text-xs text-neutral">Showing the latest 100 pages.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="table table-sm w-full">
            <thead>
              <tr>
                <th>Depth</th>
                <th>Status</th>
                <th>URL</th>
                <th>Attempts</th>
              </tr>
            </thead>
            <tbody>
              {crawl.pages.map((page) => (
                <tr key={page.id}>
                  <td>{page.depth}</td>
                  <td>{page.status.toLowerCase()}</td>
                  <td className="max-w-xl truncate" title={page.url}>
                    {page.linkId ? (
                      <Link
                        className="hover:underline"
                        href={`/links/${page.linkId}`}
                      >
                        {page.url}
                      </Link>
                    ) : (
                      page.url
                    )}
                    {page.lastError && (
                      <p
                        className="truncate text-xs text-error"
                        title={page.lastError}
                      >
                        {page.lastError}
                      </p>
                    )}
                  </td>
                  <td>{page.attempts}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md bg-base-100 p-3">
      <p className="text-xs text-neutral">{label}</p>
      <p className="text-xl">{value}</p>
    </div>
  );
}

CrawlPage.getLayout = function getLayout(page: ReactElement) {
  return <MainLayout>{page}</MainLayout>;
};

export default CrawlPage;
export { getServerSideProps };
