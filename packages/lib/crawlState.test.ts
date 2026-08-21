import { describe, expect, it } from "vitest";
import { getCrawlRetryDelayMs, getTerminalCrawlStatus } from "./crawlState";

describe("crawl retry policy", () => {
  it("uses bounded exponential backoff", () => {
    expect(getCrawlRetryDelayMs(1)).toBe(1_000);
    expect(getCrawlRetryDelayMs(2)).toBe(2_000);
    expect(getCrawlRetryDelayMs(3)).toBe(4_000);
    expect(getCrawlRetryDelayMs(20)).toBe(60_000);
  });
});

describe("crawl terminal status", () => {
  it("completes when every page succeeds and no limit stopped the job", () => {
    expect(getTerminalCrawlStatus({ completed: 10, failed: 0 })).toBe(
      "COMPLETED"
    );
  });

  it("is partial when at least one page succeeds and another fails", () => {
    expect(getTerminalCrawlStatus({ completed: 9, failed: 1 })).toBe("PARTIAL");
  });

  it("is partial when a safety limit stops an otherwise successful crawl", () => {
    expect(
      getTerminalCrawlStatus({
        completed: 10,
        failed: 0,
        stopReason: "PAGE_LIMIT_REACHED",
      })
    ).toBe("PARTIAL");
  });

  it("fails when no page succeeds", () => {
    expect(getTerminalCrawlStatus({ completed: 0, failed: 1 })).toBe("FAILED");
  });
});
