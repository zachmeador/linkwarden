import { describe, expect, it } from "vitest";
import {
  canonicalizeCrawlUrl,
  getCrawlScopeHostname,
  normalizeCrawlCandidates,
} from "./crawlUrl";

const candidates = (hrefs: string[], pageUrl = "https://example.com/start") =>
  Array.from(
    normalizeCrawlCandidates({
      anchors: hrefs.map((href) => ({ href, text: href })),
      pageUrl,
      scopeHostname: "example.com",
    }).keys()
  );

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
    expect(candidates(["http://example.com:8080/a"])).toEqual([
      "http://example.com:8080/a",
    ]);
  });

  it("rejects subdomains, www aliases, and suffix lookalikes", () => {
    expect(
      candidates([
        "https://docs.example.com",
        "https://www.example.com",
        "https://example.com.evil.test",
      ])
    ).toEqual([]);
  });

  it("filters and deduplicates candidates after canonicalization", () => {
    expect(
      candidates([
        "/about#team",
        "https://example.com/about#history",
        "/about?utm_source=email",
        "https://outside.test/about",
        "tel:+15555550100",
      ])
    ).toEqual(["https://example.com/about"]);
  });

  it("keeps the first anchor text for a URL", () => {
    expect(
      normalizeCrawlCandidates({
        anchors: [
          { href: "/about", text: "About" },
          { href: "/about#team", text: "Team" },
        ],
        pageUrl: "https://example.com/",
        scopeHostname: "example.com",
      })
    ).toEqual(new Map([["https://example.com/about", "About"]]));
  });

  it("resolves candidates against the final page URL", () => {
    expect(candidates(["next"], "https://example.com/redirected/")).toEqual([
      "https://example.com/redirected/next",
    ]);
  });
});
