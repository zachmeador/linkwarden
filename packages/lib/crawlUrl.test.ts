import { describe, expect, it } from "vitest";
import {
  canDiscoverAtDepth,
  canonicalizeCrawlUrl,
  getCrawlScopeHostname,
  isUrlWithinCrawlHost,
  normalizeCrawlCandidate,
  normalizeCrawlCandidates,
} from "./crawlUrl";

describe("crawl URL canonicalization", () => {
  it("resolves relative URLs and normalizes host casing and default ports", () => {
    expect(
      canonicalizeCrawlUrl("../guide", "HTTPS://EXAMPLE.COM:443/docs/start")
    ).toBe("https://example.com/guide");
  });

  it("normalizes internationalized hostnames to their ASCII form", () => {
    expect(canonicalizeCrawlUrl("https://bücher.example/guide")).toBe(
      "https://xn--bcher-kva.example/guide"
    );
  });

  it("removes fragments and known tracking parameters", () => {
    expect(
      canonicalizeCrawlUrl(
        "https://example.com/article?page=2&utm_source=email&fbclid=abc#intro"
      )
    ).toBe("https://example.com/article?page=2");
  });

  it("strips tracking parameter names case-insensitively", () => {
    expect(
      canonicalizeCrawlUrl(
        "https://example.com/article?UTM_Campaign=launch&lang=en&gClId=abc"
      )
    ).toBe("https://example.com/article?lang=en");
  });

  it("preserves meaningful query parameters and their order", () => {
    expect(canonicalizeCrawlUrl("https://example.com/search?q=a&page=2")).toBe(
      "https://example.com/search?q=a&page=2"
    );
  });

  it("rejects non-network schemes and credential-bearing URLs", () => {
    expect(canonicalizeCrawlUrl("mailto:hello@example.com")).toBeNull();
    expect(canonicalizeCrawlUrl("javascript:alert(1)")).toBeNull();
    expect(canonicalizeCrawlUrl("https://user:secret@example.com/")).toBeNull();
  });

  it("rejects URLs too large for Linkwarden links", () => {
    expect(
      canonicalizeCrawlUrl(`https://example.com/${"a".repeat(2_100)}`)
    ).toBeNull();
  });
});

describe("crawl host scope", () => {
  it("derives the exact normalized hostname from the effective seed URL", () => {
    expect(getCrawlScopeHostname("https://EXAMPLE.com./start")).toBe(
      "example.com"
    );
  });

  it("allows protocol and port changes on the exact hostname", () => {
    expect(
      isUrlWithinCrawlHost("http://example.com:8080/a", "example.com")
    ).toBe(true);
  });

  it("rejects subdomains, www aliases, and suffix lookalikes", () => {
    expect(
      isUrlWithinCrawlHost("https://docs.example.com", "example.com")
    ).toBe(false);
    expect(isUrlWithinCrawlHost("https://www.example.com", "example.com")).toBe(
      false
    );
    expect(
      isUrlWithinCrawlHost("https://example.com.evil.test", "example.com")
    ).toBe(false);
  });

  it("filters and deduplicates candidates after canonicalization", () => {
    expect(
      normalizeCrawlCandidates({
        hrefs: [
          "/about#team",
          "https://example.com/about#history",
          "/about?utm_source=email",
          "https://outside.test/about",
          "tel:+15555550100",
        ],
        pageUrl: "https://example.com/start",
        scopeHostname: "example.com",
      })
    ).toEqual(["https://example.com/about"]);
  });

  it("resolves candidates against the final page URL", () => {
    expect(
      normalizeCrawlCandidate({
        href: "next",
        pageUrl: "https://example.com/redirected/",
        scopeHostname: "example.com",
      })
    ).toBe("https://example.com/redirected/next");
  });
});

describe("crawl depth", () => {
  it("discovers children only below the configured maximum depth", () => {
    expect(canDiscoverAtDepth(0, 1)).toBe(true);
    expect(canDiscoverAtDepth(1, 1)).toBe(false);
    expect(canDiscoverAtDepth(1, 2)).toBe(true);
    expect(canDiscoverAtDepth(2, 2)).toBe(false);
  });
});
