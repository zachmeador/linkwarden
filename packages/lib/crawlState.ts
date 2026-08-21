export type TerminalCrawlStatus = "COMPLETED" | "PARTIAL" | "FAILED";

export function getCrawlRetryDelayMs(attempts: number) {
  const normalizedAttempts = Math.max(1, Math.floor(attempts));
  return Math.min(60_000, 1_000 * 2 ** (normalizedAttempts - 1));
}

export function getTerminalCrawlStatus({
  completed,
  failed,
  stopReason,
}: {
  completed: number;
  failed: number;
  stopReason?: string | null;
}): TerminalCrawlStatus {
  if (completed === 0 && failed > 0) return "FAILED";
  if (failed > 0 || stopReason) return "PARTIAL";
  return "COMPLETED";
}
