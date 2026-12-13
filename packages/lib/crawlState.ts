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

type PreservedFormats = {
  readable?: string | null;
  image?: string | null;
  monolith?: string | null;
  pdf?: string | null;
  preview?: string | null;
};

// Marks the formats a crawl never produced as unavailable, so the ordinary
// link queue doesn't pick the link up on its own.
export function markFormatsUnavailable(
  link: PreservedFormats = {},
  now = new Date()
) {
  return {
    lastPreserved: now,
    indexVersion: null,
    readable: link.readable ?? "unavailable",
    image: link.image ?? "unavailable",
    monolith: link.monolith ?? "unavailable",
    pdf: link.pdf ?? "unavailable",
    preview: link.preview ?? "unavailable",
  };
}

// Undoes markFormatsUnavailable so a retried crawl page is preserved again.
export function clearUnavailableFormats(link: PreservedFormats) {
  const clear = (value?: string | null) =>
    value === "unavailable" ? null : undefined;

  return {
    lastPreserved: null,
    readable: clear(link.readable),
    image: clear(link.image),
    monolith: clear(link.monolith),
    pdf: clear(link.pdf),
    preview: clear(link.preview),
  };
}
