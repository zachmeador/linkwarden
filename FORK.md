# Recursive Archiving Fork

This file is the living product brief, technical plan, and decision log for this
fork. Keep it current as implementation choices are made. Detailed one-off
design decisions can move to `docs/decisions/` later; `FORK.md` remains the
index and current status.

## North star

Starting from one saved page, Linkwarden can discover and preserve in-scope
pages up to a requested link depth. The result uses normal Linkwarden links and
preserved formats, survives worker restarts, shows useful progress, and can run
safely as a self-hosted Unraid container.

## Baseline

- Upstream repository: `https://github.com/linkwarden/linkwarden`
- Fork repository: `https://github.com/zachmeador/linkwarden`
- Baseline branch: `main`
- Feature branch: `codex/recursive-archiving`
- Starting commit: `7550ebb8`
- Upstream release near the starting point: `v2.16.1`
- Baseline recorded: 2026-08-21
- Local remotes: `origin` is the personal fork and `upstream` is Linkwarden.

## Product contract (implemented first release)

### Crawl depth

The create-link API and web UI gain a recursive-archive depth. The original
`value=1` was an example, not a proposed field name or a boolean flag. Its
meaning is one hop from the seed:

- Omitted or `0`: save and preserve only the submitted URL, matching upstream
  behavior.
- `1`: also preserve every in-scope document linked directly by the seed page.
- `2`: also follow and preserve in-scope document links found on depth-1 pages.
- Higher values continue the same breadth-first rule through that many hops.

The typed API uses the integer `crawl.depth`. A crawl stops when no
new in-scope document URLs remain at or below the requested depth, or when a
separate safety limit is reached. There is no “unlimited depth” sentinel; a
deliberately high depth still remains bounded by the mandatory page budget.

### Site scope

“Same TLD” is intentionally not used: a TLD such as `.com` spans unrelated
sites. The first release uses exact-host scope. The final safe URL of the seed
page establishes that hostname, so a seed redirect can deliberately move the
crawl to its canonical host. Subdomains and `www` aliases are otherwise separate
hosts and are not followed.

### What is discovered

- Follow `http:` and `https:` navigation targets found in rendered `<a href>`
  elements.
- Resolve relative URLs and `<base href>` against the final page URL.
- Ignore fragments when identifying a page.
- Ignore `mailto:`, `tel:`, `javascript:`, `data:`, `blob:`, browser-internal
  URLs, forms, buttons, and non-GET actions.
- Do not create separate Link records for images, stylesheets, fonts, scripts,
  or other assets merely referenced by a page. An explicit anchor to a PDF,
  image, or other downloadable URL remains a candidate and Linkwarden determines
  its supported link type when it processes the URL.
- Strip a conservative list of well-known tracking parameters such as `utm_*`,
  `fbclid`, and `gclid`. Preserve other query parameters: for example,
  `/article?page=1` and `/article?page=2` are separate pages, while
  `/article#section` is the same page as `/article`. Hard limits protect against
  calendars, faceted search, and other unbounded query spaces.
- Every candidate is canonicalized, scope-checked, SSRF-checked, and deduplicated
  before it is queued.

### Where results go

- The seed remains a normal Linkwarden link.
- Discovered pages normally become visible Linkwarden links associated with the
  crawl and use the seed's owner, collection, and tags. If duplicate prevention
  reuses a Link already stored elsewhere, its existing collection is retained.
- URLs are always deduplicated within a crawl, independent of the user's
  `preventDuplicateLinks` preference.
- Across separate saves/crawls, retain Linkwarden's existing duplicate
  preference. Its default allows another Link for the same URL, producing a new
  preservation. When `preventDuplicateLinks` is enabled, associate the crawl
  page with the existing Link, do not overwrite its archive, and still visit it
  as needed to continue discovery.
- A crawl job retains the parent/child discovery relationship even though the
  normal link list remains flat.

### Job lifecycle

Job states are `QUEUED`, `RUNNING`, `COMPLETED`, `PARTIAL`, `FAILED`, and
`CANCELED`.

- A crawl is `COMPLETED` when every discovered page has reached a terminal
  state and no more pages can be inserted.
- It is `PARTIAL` when a page/account limit is reached or some pages permanently
  fail after retry, while at least one page was preserved.
- Canceling prevents new discovery and queued work but does not delete links or
  archives already created.
- Restarts resume queued/running work without creating duplicate crawl pages.

## Safety and resource contract

Recursive crawling turns a one-page action into potentially thousands of
browser jobs, so these are part of the feature rather than optional polish:

- A per-job hard page limit, separate from crawl depth, with a default of 500.
- A deployment-level maximum that job/API input cannot exceed.
- A host lease permits one active crawl page per hostname across workers, with
  a default 500 ms delay between navigations.
- Existing browser timeout, archive batch size, request interception, redirect
  validation, and SSRF protections remain active for every page and subrequest.
- User-info URLs (`https://user:pass@example.com`) are rejected and credentials
  are never copied to discovered URLs.
- Discovery never submits forms or deliberately performs state-changing
  requests.
- Page failures are recorded with bounded retry and do not stall the whole job.
- Jobs can be canceled and their page/error counts can be inspected.
- Queue claiming must be atomic so multiple worker processes cannot process the
  same crawl page concurrently.

This fork deliberately ignores `robots.txt` for user-directed personal archive
jobs. Site-scope, depth, page-budget, pacing, cancellation, and SSRF guardrails
still apply.

## Technical direction

### Existing path to preserve

The upstream flow is already a useful queue:

1. `POST /api/v1/links` validates and creates a `Link` with
   `lastPreserved = null`.
2. `apps/worker/workers/linkProcessing.ts` polls unpreserved links fairly.
3. `apps/worker/lib/archiveHandler.ts` opens the URL with Playwright and writes
   the enabled screenshot, PDF, readable, Monolith, preview, and Wayback
   formats.
4. The worker sets `lastPreserved` and downstream indexing picks up the link.

Recursive archiving should reuse that preservation machinery. It should not
create a second screenshot/PDF/Monolith implementation.

### Implemented data model

Add first-class crawl records rather than placing only a boolean on `Link`.
A boolean cannot represent progress, retries, cancellation, deduplication, or
restart safety.

`CrawlJob` includes:

- id, owner/user id, optional seed link id, and target collection id (the job
  remains inspectable if the seed bookmark is deleted)
- requested seed URL and effective seed URL
- resolved exact-host scope
- status, maximum depth, and maximum pages; page counts are derived by status
- created, started, completed, canceled, and updated timestamps
- terminal reason when limited, failed, or canceled

`CrawlPage` includes:

- crawl job id and optional parent crawl-page id
- associated Link id
- discovered URL, canonical URL, and a fixed-size canonical URL hash
- discovery depth
- queue state, attempt count, last error, and relevant timestamps

Use a unique constraint on `(crawlJobId, canonicalUrlHash)` and verify the full
canonical URL on the extremely unlikely hash collision. Do not rely on a unique
index over an arbitrary-length URL.

### Implemented worker flow

1. Creating a seed link with a positive crawl depth creates its `CrawlJob` and
   seed `CrawlPage` in the same database transaction.
2. Crawl-aware queue claiming marks a page `PROCESSING` atomically and holds
   both a job lease and a hostname lease.
3. The existing archive handler preserves its associated Link.
4. While the rendered page is still open, a focused discovery helper extracts
   anchors, canonicalizes and filters candidates, and inserts unseen crawl pages
   transactionally only when the current page's depth is below the job's
   requested maximum depth.
5. New Link records retain `lastPreserved = null`, but the ordinary link queue
   excludes links with pending crawl pages. The crawl worker owns their archive
   and discovery visit, avoiding duplicate processing. Existing links retained
   by duplicate prevention keep their archived formats rather than having them
   cleared or silently overwritten.
6. The current page reaches a terminal crawl state only after preservation and
   discovery results are recorded.
7. The job finalizes when no crawl pages remain pending or processing.

Expired leases return processing pages to the queue after a worker crash.
Failures use bounded exponential retry. A permanently failed crawl-created link
is marked unavailable so the ordinary link queue cannot later process it as a
separate job.

### Implementation map

- `packages/prisma/schema.prisma` and a new migration for crawl jobs/pages.
- `packages/lib/schemaValidation.ts` for create-link crawl options and crawl
  actions.
- `packages/lib/crawlUrl.ts`, `crawlHash.ts`, and `crawlState.ts` for shared
  normalization, hashing, depth, retry, and final-state rules.
- `apps/web/lib/api/controllers/links/postLink.ts` for transactional seed/job
  creation.
- `apps/web/pages/api/v1/crawls/` for status, list, cancel, and retry endpoints.
- `apps/worker/lib/archiveHandler.ts` for the discovery hook while the page is
  open.
- `apps/worker/lib/crawlQueue.ts`, `discoverCrawlLinks.ts`, and
  `apps/worker/workers/crawlProcessing.ts` for queue claiming, insertion,
  retry, finalization, and throttling.
- `apps/web/components/ModalContent/NewLinkModal.tsx` for enable/depth/limit
  controls.
- `CrawlStatusPanel.tsx` and `/crawls/[id]` for progress and controls.
- `.env.sample` for deployment-level limits and rate controls.

Keep pure URL/scope logic out of the web and worker apps so both sides share the
same rules and unit tests.

## Milestones

### M0 — Fork hygiene and reproducible baseline

- [x] Create the GitHub fork.
- [x] Configure local `origin` (fork) plus `upstream`.
- [x] Create the feature branch from the recorded baseline.
- [x] Run the relevant unit tests, worker/web typechecks, lint, Prisma
      validation, and production web build.
- [ ] Choose the long-term upstream merge/rebase and fork release-tag policy
      before the first published image.

### M1 — Crawl rules as tested library code

- [x] Add canonical URL normalization.
- [x] Add exact-host scope matching.
- [x] Add rendered-anchor extraction and protocol filtering.
- [x] Cover relative URLs, fragments, ports, redirects, host aliases, cycles,
      tracking and meaningful query strings, unsafe URL shapes, URL-size
      limits, and exact depth boundaries with tests.

### M2 — Persistent job model and API

- [x] Add Prisma enums/models, indexes, relations, and migration.
- [x] Extend the create-link schema with crawl settings.
- [x] Create seed link, job, and first page atomically.
- [x] Add authenticated status/list/cancel/retry endpoints with ownership
      checks.
- [x] Make job/page insertion idempotent.

### M3 — Recursive worker

- [x] Atomically claim crawl work.
- [x] Discover links from the page already opened for preservation.
- [x] Enqueue in-scope pages and normal Link records transactionally.
- [x] Add bounded retry, per-host pacing, cancel handling, and job finalization.
- [x] Ensure a crash/restart resumes without loss or duplicate pages.
- [x] Keep the ordinary non-crawl preservation path unchanged.

### M4 — User experience and observability

- [x] Add recursive archive controls to the new-link modal.
- [x] Explain exact-host scope and depth in plain language.
- [x] Show job status and discovered/queued/preserved/failed counts.
- [x] Show the active cap and terminal reason.
- [x] Add cancel and retry-failed actions.
- [x] Add crawl detail/filter views and worker logs containing job/page ids.

### M5 — Hardening

- [x] Add an atomic-claim concurrency test for multiple workers.
- [x] Establish scope from the safe final seed URL and reuse Linkwarden's
      per-request `safeFetch` DNS controls plus its Monolith DNS-pinning proxy
      for the default local-browser deployment.
- [x] Bound depth, total pages, anchors per page, URL length, retry count, and
      crawl concurrency; test cyclic/query-heavy fixture behavior.
- [x] Handle partial/permanent failure, cancellation, lease expiry, retry, and
      links deleted during processing.
- [x] Decide `robots.txt` behavior: ignore it for crawl jobs.
- [ ] Measure storage/runtime on the deployment target; this is an M6 release
      validation because results depend on enabled archive formats and pages.

### M6 — Unraid release

- [x] Add a no-registry Compose path that builds a local image directly from
      the fork's selected Git branch/tag/commit.
- [ ] Optionally publish a multi-architecture image later if local builds become
      inconvenient; publishing is not required for the Unraid test setup.
- [x] Add an Unraid-oriented Compose file and deployment guide.
- [x] Persist Linkwarden archive data and PostgreSQL data on explicit Unraid
      appdata paths. Meilisearch is intentionally disabled for the first setup.
- [x] Add database/app health checks, restart policy, log rotation, Chromium
      shared memory, and a graceful-stop window.
- [ ] Set measured CPU/memory limits after the first representative crawl.
- [ ] Document database/archive backup and restore before production use.
- [ ] Run a full fixture-site crawl on the Unraid host and verify preserved
      output after a container restart.

## Acceptance fixture and release validation

The source test fixture covers:

- a seed page linking to two internal pages
- a deeper page and a cycle back to the seed
- duplicate URLs that differ only by fragments
- relative and absolute internal URLs
- an external-domain URL and an optional subdomain URL
- query-string variants
- non-document links and a form

The final M6 container soak should add a real HTTP fixture with redirects,
unreachable/slow pages, cancellation during processing, and a worker restart.

The feature is ready for its first usable release when:

- each expected in-scope document is represented once in the crawl job
- pages at the requested maximum depth are archived but their links are not
  followed
- external/out-of-scope and non-document links are not enqueued
- every successful crawl page has a normal Linkwarden preserved result
- the configured limit yields a visible `PARTIAL` result rather than runaway
  work
- cancellation and worker restart are safe and idempotent
- an ordinary saved link still follows the upstream behavior
- the fork image runs against persistent Unraid volumes and restores cleanly

## Decision register

Confirmed choices and non-blocking working defaults are tracked here. A
proposed row can be changed later without blocking M1:

| Decision                    | Proposed default                                                                    | Status      |
| --------------------------- | ----------------------------------------------------------------------------------- | ----------- |
| Meaning of depth `1`        | Archive direct in-scope links from the seed; do not follow their links              | Confirmed   |
| Default scope               | Exact effective seed host                                                           | Confirmed   |
| Optional broader scope      | Out of scope for the first release                                                  | Confirmed   |
| Default page cap            | 500, with a deployment ceiling of 10,000                                            | Implemented |
| Existing URLs across crawls | Follow the user's existing duplicate preference; never silently overwrite           | Confirmed   |
| Discovered pages            | Visible normal Links in the seed's collection                                       | Confirmed   |
| Query strings               | Strip known tracking parameters; preserve meaningful queries; deduplicate fragments | Confirmed   |
| Crawl pacing                | One active crawl page per host, 500 ms minimum delay                                | Implemented |
| `robots.txt`                | Ignore for user-directed personal archive jobs                                      | Confirmed   |
| Authenticated sites         | Out of scope for the first release                                                  | Confirmed   |
| Scheduled recrawls          | Out of scope for the first release                                                  | Confirmed   |

## Verification

Completed locally on 2026-08-21:

- Source test suite excluding the existing live-database migration integration
  test: 15 files and 66 tests passed.
- Worker TypeScript typecheck passed.
- Web TypeScript typecheck and ESLint passed.
- Prisma schema validation passed against a syntactically valid PostgreSQL URL.
- Production Next.js build passed and includes the crawl API/detail routes.
- `git diff --check` passed.

A live PostgreSQL migration/crawl and the browser-driven container soak remain
M6 deployment checks. The local workspace has no configured Linkwarden database
or running stack, so those were not represented as completed source tests.

## Work log

### 2026-08-21

- Inspected the upstream create-link, preservation worker, Playwright safety,
  Prisma, Docker, and Unraid-relevant persistence paths.
- Selected first-class persistent crawl jobs instead of a Link-only flag.
- Selected the existing archive handler as the preservation engine and proposed
  discovering anchors during its existing Playwright visit.
- Corrected the initial interpretation of `1`: it is one hop of crawl depth,
  not a boolean enable flag.
- Recorded the personal fork at `https://github.com/zachmeador/linkwarden`.
- Confirmed that crawl jobs ignore `robots.txt`.
- Confirmed exact-host scope, normal visible Link records, existing duplicate
  preferences, and public pages only for the first release.
- Refined query handling: strip known tracking parameters while preserving
  meaningful query parameters.
- Configured `origin` for the personal fork, retained Linkwarden as `upstream`,
  and created `codex/recursive-archiving` at the recorded baseline.
- Added persistent crawl jobs/pages/host leases and their Prisma migration.
- Added exact-host URL rules, tracking cleanup, crawl-depth semantics, URL
  hashing, retry/final-state rules, and deterministic fixture tests.
- Added transactional seed creation, authenticated crawl list/status/cancel/
  retry APIs, and crawl-scoped link filtering.
- Added crawl processing that reuses the archive handler's rendered page,
  creates visible links in the seed collection, enforces limits and SSRF checks,
  resumes expired leases, and avoids duplicate ordinary-worker processing.
- Added new-link crawl controls, seed-link status, crawl details, progress/error
  counts, cancel/retry controls, and crawl-aware link views.
- Completed the source-level M1–M5 verification recorded above. M6 remains the
  Unraid image, persistence, backup/restore, and deployment soak milestone.
- Added a no-registry Unraid Compose path that builds the local image directly
  from this fork's selected Git ref, persists app/database data under appdata,
  and uses PostgreSQL search without the optional Meilisearch service.
