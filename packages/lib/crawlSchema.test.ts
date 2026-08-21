import { describe, expect, it } from "vitest";
import { PostLinkSchema } from "./schemaValidation";

const baseLink = {
  url: "https://example.com",
  type: "url" as const,
};

describe("recursive archive input", () => {
  it("accepts an omitted crawl or depth zero for upstream behavior", () => {
    expect(PostLinkSchema.safeParse(baseLink).success).toBe(true);
    expect(
      PostLinkSchema.safeParse({ ...baseLink, crawl: { depth: 0 } }).success
    ).toBe(true);
  });

  it("accepts positive integer depth and a bounded page limit", () => {
    expect(
      PostLinkSchema.safeParse({
        ...baseLink,
        crawl: { depth: 3, maxPages: 500 },
      }).success
    ).toBe(true);
  });

  it("rejects fractional or excessive depth", () => {
    expect(
      PostLinkSchema.safeParse({ ...baseLink, crawl: { depth: 1.5 } }).success
    ).toBe(false);
    expect(
      PostLinkSchema.safeParse({ ...baseLink, crawl: { depth: 101 } }).success
    ).toBe(false);
  });

  it("rejects invalid page limits", () => {
    expect(
      PostLinkSchema.safeParse({
        ...baseLink,
        crawl: { depth: 1, maxPages: 0 },
      }).success
    ).toBe(false);
    expect(
      PostLinkSchema.safeParse({
        ...baseLink,
        crawl: { depth: 1, maxPages: 10_001 },
      }).success
    ).toBe(false);
  });
});
