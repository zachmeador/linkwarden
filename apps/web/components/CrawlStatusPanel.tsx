import Link from "next/link";
import toast from "react-hot-toast";
import {
  ACTIVE_CRAWL_STATUSES,
  useCancelCrawl,
  useCrawls,
  useRetryCrawl,
} from "@linkwarden/router/crawls";
import { Button } from "./ui/button";

export async function runCrawlAction(
  action: () => Promise<unknown>,
  success: string
) {
  try {
    await action();
    toast.success(success);
  } catch (error) {
    toast.error(
      error instanceof Error ? error.message : "Crawl action failed."
    );
  }
}

const statusClasses: Record<string, string> = {
  QUEUED: "bg-info/20 text-info",
  RUNNING: "bg-primary/20 text-primary",
  COMPLETED: "bg-success/20 text-success",
  PARTIAL: "bg-warning/20 text-warning",
  FAILED: "bg-error/20 text-error",
  CANCELED: "bg-neutral/20 text-neutral",
};

const stopReasonLabels: Record<string, string> = {
  PAGE_LIMIT_REACHED: "Stopped at the configured page limit.",
  ACCOUNT_LINK_LIMIT_REACHED: "Stopped at the account link limit.",
};

export default function CrawlStatusPanel({
  seedLinkId,
}: {
  seedLinkId: number;
}) {
  const { data: crawls = [], isLoading } = useCrawls({ seedLinkId });
  const cancelCrawl = useCancelCrawl();
  const retryCrawl = useRetryCrawl();
  const crawl = crawls[0];

  if (isLoading || !crawl) return null;

  return (
    <div className="mt-5 rounded-md border border-base-300 bg-base-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium">Recursive archive</p>
          <p className="text-xs text-neutral">
            Exact host · depth {crawl.maxDepth} · {crawl.counts.total}/
            {crawl.maxPages} pages discovered
          </p>
        </div>
        <span
          className={`rounded-full px-2 py-1 text-xs ${
            statusClasses[crawl.status] ?? "bg-base-300"
          }`}
        >
          {crawl.status.toLowerCase()}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
        <Count label="Queued" value={crawl.counts.pending} />
        <Count label="Active" value={crawl.counts.processing} />
        <Count label="Archived" value={crawl.counts.completed} />
        <Count label="Failed" value={crawl.counts.failed} />
        <Count label="Canceled" value={crawl.counts.canceled} />
      </div>

      {crawl.stopReason && (
        <p className="mt-3 text-xs text-warning">
          {stopReasonLabels[crawl.stopReason] ?? crawl.stopReason}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <Button asChild variant="simple" size="sm">
          <Link href={`/crawls/${crawl.id}`}>View crawl</Link>
        </Button>
        <Button asChild variant="simple" size="sm">
          <Link href={`/links?crawlId=${crawl.id}`}>View crawl links</Link>
        </Button>
        {ACTIVE_CRAWL_STATUSES.has(crawl.status) && (
          <Button
            variant="destructive"
            size="sm"
            disabled={cancelCrawl.isPending}
            onClick={() =>
              runCrawlAction(
                () => cancelCrawl.mutateAsync(crawl.id),
                "Crawl canceled."
              )
            }
          >
            Cancel
          </Button>
        )}
        {crawl.counts.failed > 0 &&
          !ACTIVE_CRAWL_STATUSES.has(crawl.status) && (
            <Button
              variant="simple"
              size="sm"
              disabled={retryCrawl.isPending}
              onClick={() =>
                runCrawlAction(
                  () => retryCrawl.mutateAsync(crawl.id),
                  "Failed pages queued for retry."
                )
              }
            >
              Retry failed
            </Button>
          )}
      </div>

      {crawls.length > 1 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-neutral">
          <span>Earlier runs:</span>
          {crawls.slice(1, 6).map((earlier) => (
            <Link
              key={earlier.id}
              className="hover:text-primary hover:underline"
              href={`/crawls/${earlier.id}`}
            >
              #{earlier.id}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded bg-base-100 p-2">
      <p className="text-neutral">{label}</p>
      <p className="text-base font-medium">{value}</p>
    </div>
  );
}
