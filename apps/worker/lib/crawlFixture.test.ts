import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  getCrawlScopeHostname,
  normalizeCrawlCandidates,
} from "@linkwarden/lib/crawlUrl";

const fixturePages: Record<string, string> = {
  "https://archive.test/": `
    <a href="/a">A</a>
    <a href="/b#first">B</a>
    <a href="/b#second">B duplicate fragment</a>
    <a href="/tracked?utm_source=email">Tracked</a>
    <a href="https://outside.test/page">External</a>
    <a href="mailto:test@example.com">Email</a>
    <form action="/submitted"><button>Submit</button></form>
  `,
  "https://archive.test/a": `
    <a href="/">Cycle to seed</a>
    <a href="/deep?item=1">Deep one</a>
  `,
  "https://archive.test/b": `
    <a href="/deep?item=2">Deep two</a>
    <a href="https://sub.archive.test/ignored">Subdomain</a>
  `,
  "https://archive.test/tracked": "<p>No children</p>",
  "https://archive.test/deep?item=1": "<p>One</p>",
  "https://archive.test/deep?item=2": "<p>Two</p>",
};

function crawlFixture(maximumDepth: number) {
  const seed = "https://archive.test/";
  const scopeHostname = getCrawlScopeHostname(seed)!;
  const queue = [{ url: seed, depth: 0 }];
  const discovered = new Map([[seed, 0]]);

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= maximumDepth) continue;

    const html = fixturePages[current.url];
    if (!html) continue;

    const document = new JSDOM(html, { url: current.url }).window.document;
    const hrefs = Array.from(document.querySelectorAll("a[href]")).map(
      (anchor) => (anchor as unknown as { href: string }).href
    );
    const candidates = normalizeCrawlCandidates({
      hrefs,
      pageUrl: current.url,
      scopeHostname,
    });

    for (const url of candidates) {
      if (discovered.has(url)) continue;
      const depth = current.depth + 1;
      discovered.set(url, depth);
      queue.push({ url, depth });
    }
  }

  return discovered;
}

describe("recursive crawl fixture", () => {
  it("archives only direct links at depth one", () => {
    expect(Array.from(crawlFixture(1).entries())).toEqual([
      ["https://archive.test/", 0],
      ["https://archive.test/a", 1],
      ["https://archive.test/b", 1],
      ["https://archive.test/tracked", 1],
    ]);
  });

  it("follows a second hop, breaks cycles, and preserves meaningful queries", () => {
    expect(Array.from(crawlFixture(2).entries())).toEqual([
      ["https://archive.test/", 0],
      ["https://archive.test/a", 1],
      ["https://archive.test/b", 1],
      ["https://archive.test/tracked", 1],
      ["https://archive.test/deep?item=1", 2],
      ["https://archive.test/deep?item=2", 2],
    ]);
  });
});
