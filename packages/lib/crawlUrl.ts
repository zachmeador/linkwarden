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
  if (!canonicalUrl) return null;

  return normalizeHostname(new URL(canonicalUrl).hostname);
}

export function isUrlWithinCrawlHost(url: string, scopeHostname: string) {
  const canonicalUrl = canonicalizeCrawlUrl(url);
  if (!canonicalUrl) return false;

  return (
    normalizeHostname(new URL(canonicalUrl).hostname) ===
    normalizeHostname(scopeHostname)
  );
}

export function normalizeCrawlCandidate({
  href,
  pageUrl,
  scopeHostname,
}: {
  href: string;
  pageUrl: string;
  scopeHostname: string;
}) {
  const canonicalUrl = canonicalizeCrawlUrl(href, pageUrl);
  if (!canonicalUrl) return null;
  if (!isUrlWithinCrawlHost(canonicalUrl, scopeHostname)) return null;

  return canonicalUrl;
}

export function normalizeCrawlCandidates({
  hrefs,
  pageUrl,
  scopeHostname,
}: {
  hrefs: Iterable<string>;
  pageUrl: string;
  scopeHostname: string;
}) {
  const candidates: string[] = [];
  const seen = new Set<string>();

  for (const href of Array.from(hrefs)) {
    const candidate = normalizeCrawlCandidate({
      href,
      pageUrl,
      scopeHostname,
    });

    if (candidate && !seen.has(candidate)) {
      seen.add(candidate);
      candidates.push(candidate);
    }
  }

  return candidates;
}

export function canDiscoverAtDepth(currentDepth: number, maximumDepth: number) {
  return currentDepth < maximumDepth;
}
