import { createHash } from "node:crypto";

export function hashCrawlUrl(canonicalUrl: string) {
  return createHash("sha256").update(canonicalUrl).digest("hex");
}
