const TRACKING_QUERY_PARAMETERS = new Set([
  "_ga",
  "_gl",
  "dclid",
  "fbclid",
  "gclid",
  "igshid",
  "mc_cid",
  "mc_eid",
  "msclkid",
  "ttclid",
  "twclid",
  "yclid",
]);

export const DEFAULT_CRAWL_PAGE_LIMIT = 500;
export const ABSOLUTE_CRAWL_PAGE_LIMIT = 10_000;
export const MAX_CRAWL_DEPTH = 100;
export const MAX_CRAWL_URL_LENGTH = 2_048;

function normalizeHostname(hostname: string) {
  return hostname.trim().toLowerCase().replace(/\.+$/, "");
}

function isTrackingQueryParameter(name: string) {
  const normalized = name.toLowerCase();
  return (
    normalized.startsWith("utm_") || TRACKING_QUERY_PARAMETERS.has(normalized)
  );
}

/**
 * Canonicalize an HTTP(S) document URL for crawl deduplication.
 *
 * This deliberately preserves path trailing slashes and meaningful query
 * parameters because either can change server behavior. Fragments are removed
 * because they identify a position within a document, not another document.
 */
export function canonicalizeCrawlUrl(input: string, baseUrl?: string) {
  let url: URL;

  try {
    url = baseUrl ? new URL(input, baseUrl) : new URL(input);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;

  const hostname = normalizeHostname(url.hostname);
  if (!hostname) return null;

  url.hostname = hostname;
  url.hash = "";

  for (const name of Array.from(url.searchParams.keys())) {
    if (isTrackingQueryParameter(name)) url.searchParams.delete(name);
  }

  const canonicalUrl = url.toString();
  return canonicalUrl.length <= MAX_CRAWL_URL_LENGTH ? canonicalUrl : null;
}

export function getCrawlScopeHostname(effectiveSeedUrl: string) {
  const canonicalUrl = canonicalizeCrawlUrl(effectiveSeedUrl);
  return canonicalUrl ? new URL(canonicalUrl).hostname : null;
}

/**
 * Canonicalize the anchors found on a page and keep the in-scope ones, keyed by
 * canonical URL. The first anchor text seen for a URL is kept as its name.
 */
export function normalizeCrawlCandidates({
  anchors,
  pageUrl,
  scopeHostname,
}: {
  anchors: { href: string; text: string }[];
  pageUrl: string;
  scopeHostname: string;
}) {
  const candidates = new Map<string, string>();

  for (const { href, text } of anchors) {
    const canonicalUrl = canonicalizeCrawlUrl(href, pageUrl);
    if (
      canonicalUrl &&
      new URL(canonicalUrl).hostname === scopeHostname &&
      !candidates.has(canonicalUrl)
    ) {
      candidates.set(canonicalUrl, text);
    }
  }

  return candidates;
}
