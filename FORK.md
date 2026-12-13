# Recursive archiving fork

This fork of [Linkwarden](https://github.com/linkwarden/linkwarden) adds one
feature: when you save a page, Linkwarden can also save the pages it links to.

## Using it

In **New Link → More options**, tick **Crawl linked pages** and set a depth and
a page limit. Depth 1 saves the pages the starting page links to; depth 2 also
saves the pages those link to, and so on. Every saved page becomes an ordinary
link in the same collection, with the starting page's tags. A panel on the
starting link shows progress and lets you cancel the crawl or retry failed
pages.

Crawled pages are archived like any other link, so tags with their own archive
settings apply to them too.

The API takes the same options as `crawl: { depth, maxPages }` on
`POST /api/v1/links`. `GET /api/v1/crawls`, `GET` and `DELETE
/api/v1/crawls/:id`, and `POST /api/v1/crawls/:id/retry` list, inspect, cancel,
and retry crawls.

## What it follows

- Only `<a href>` links on the exact hostname the starting page ends up on
  after redirects. Subdomains and `www` count as other sites.
- Fragments and common tracking parameters (`utm_*`, `fbclid`, `gclid`, and a
  few more) are dropped when comparing URLs. Other query parameters are kept.
- Every URL passes Linkwarden's server-side request checks before it's queued.
- `robots.txt` is ignored, since crawls are started by hand.

## Limits

| Setting                    | Default | Meaning                                     |
| -------------------------- | ------- | ------------------------------------------- |
| Page limit per crawl       | 500     | Set per crawl, up to `CRAWL_MAX_PAGES`      |
| `CRAWL_MAX_PAGES`          | 10,000  | Highest page limit a crawl may ask for      |
| `CRAWL_REQUEST_DELAY_MS`   | 500     | Pause between pages on the same host        |
| `CRAWL_MAX_RETRIES`        | 3       | Attempts per page before it's marked failed |
| `CRAWL_MAX_LINKS_PER_PAGE` | 5,000   | Links read from any one page                |

## How it fits into Linkwarden

Crawls are stored as `CrawlJob` and `CrawlPage` rows. A separate loop in the
worker (`apps/worker/workers/crawlProcessing.ts`) claims one page at a time,
runs it through Linkwarden's own `archiveHandler`, and collects links while the
page is still open (`apps/worker/lib/discoverCrawlLinks.ts`). The ordinary link
queue skips links that a crawl still has pending. URL rules shared by the web
app and worker live in `packages/lib/crawlUrl.ts`.
