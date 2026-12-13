import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CrawlJobDetail, CrawlJobSummary } from "@linkwarden/types/global";

export const ACTIVE_CRAWL_STATUSES = new Set(["QUEUED", "RUNNING"]);

async function getResponse<T>(url: string, options?: RequestInit) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.response || "Crawl request failed.");
  return data.response as T;
}

export const useCrawls = ({
  seedLinkId,
  enabled = true,
}: {
  seedLinkId?: number;
  enabled?: boolean;
} = {}) => {
  const query = seedLinkId ? `?seedLinkId=${seedLinkId}` : "";

  return useQuery({
    queryKey: ["crawls", { seedLinkId }],
    queryFn: () => getResponse<CrawlJobSummary[]>(`/api/v1/crawls${query}`),
    enabled,
    refetchInterval: (query) =>
      query.state.data?.some((job) => ACTIVE_CRAWL_STATUSES.has(job.status))
        ? 3_000
        : false,
  });
};

export const useCrawl = (crawlId?: number) =>
  useQuery({
    queryKey: ["crawl", crawlId],
    queryFn: () => getResponse<CrawlJobDetail>(`/api/v1/crawls/${crawlId}`),
    enabled: Boolean(crawlId),
    refetchInterval: (query) =>
      query.state.data && ACTIVE_CRAWL_STATUSES.has(query.state.data.status)
        ? 3_000
        : false,
  });

export const useCancelCrawl = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (crawlId: number) =>
      getResponse<string>(`/api/v1/crawls/${crawlId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crawls"] });
      queryClient.invalidateQueries({ queryKey: ["crawl"] });
      queryClient.invalidateQueries({ queryKey: ["links"] });
    },
  });
};

export const useRetryCrawl = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (crawlId: number) =>
      getResponse<string>(`/api/v1/crawls/${crawlId}/retry`, {
        method: "POST",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crawls"] });
      queryClient.invalidateQueries({ queryKey: ["crawl"] });
    },
  });
};
