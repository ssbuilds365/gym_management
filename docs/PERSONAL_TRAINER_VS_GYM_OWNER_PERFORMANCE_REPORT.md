# Personal Trainer vs Gym Owner Performance Report

> Historical snapshot: Global Message and Database Storage have since been removed. See [the module-removal and member-data report](./MODULE_REMOVAL_MEMBER_DATA_CLEANUP_AND_PERFORMANCE_REPORT.md) for the current state and measurements.
> PT navigation and Recycle Bin changes made after this snapshot are documented in [the PT performance and Recycle Bin removal report](./PT_PERFORMANCE_AND_RECYCLE_BIN_REMOVAL_REPORT.md); this report describes the prior routed-component lifecycle.

## Executive summary

The largest observed difference was navigation architecture, not a single slow
Personal Trainer endpoint. Gym Owner features are loaded into a persistent
feature host in the application shell. Personal Trainer features use lazy
`loadComponent()` child routes and a router outlet: the shell/sidebar stays
mounted, but the active page component is deactivated and recreated when the
route changes. That can rerun component initialization and its API requests.
Both dashboards use lazy chunks, but a chunk cache does not preserve a component
instance or its fetched data.

This change improves the PT navigation path without replacing its routes or
retaining components that may own camera, biometric, timer, or subscription
resources. It makes preloading deduplicated and intent-prioritized, adds or
retains short-lived session-scoped data reuse for safe read paths, removes a
sequential dependency from Pending Payments, cancels stale Notes/Feedback
requests, and defers QR/ONNX code until the corresponding feature is used.

Authenticated owner-versus-trainer navigation and production API/database
timings were not available. No such measurements are claimed below.

## 1. Architecture comparison and root cause

| Area | Gym Owner | Personal Trainer | Finding |
|---|---|---|---|
| Shell and sidebar | Persistent application shell and feature host | Persistent PT shell with child `router-outlet` | PT shell remains stable, but routed page components are recreated on route changes. |
| Module loading | Dynamic feature imports; active module state remains hosted | Lazy `loadComponent()` routes for PT modules | Both split code; only the owner host preserves loaded module instances. |
| Same-route click | Existing host avoids unnecessary module replacement | Navigation now short-circuits when already on the same PT route | Prevents needless router work for repeat clicks. |
| Preloading | Sidebar hover/focus plus idle preloads | Sidebar hover/focus plus limited idle preloads | Shared queue previously capped/dropped queued requests. It now deduplicates pending features, prioritizes user intent, marks success only after completion, and allows retries after failure. |
| Data reuse | Shared owner service behavior | PT service uses short-lived per-session read caches for selected dashboard cards and module lists | Component recreation can still repeat uncached module requests; caches are deliberately not blanket-applied to mutable/financial data. |
| Initial dashboard work | Owner dashboard data path | PT dashboard uses independent card requests, with a shell reminder poll | PT card loading remains independent; a card does not need unrelated cards to finish first. |
| Heavy libraries | Lazy feature chunks | QR and ONNX imports are deferred to their feature actions; PDF/scanner imports were already lazy | Heavy resources are not imported just by opening the PT shell. |

The main PT navigation cost was therefore component lifecycle and repeated
initialization, compounded by a preload queue that could discard work and a few
read paths that had no reuse. It was not established that PT MongoDB queries
were slower than equivalent owner queries.

## 2. Audit of all 15 Personal Trainer modules

Several PT routes intentionally reuse the same feature components as Gym Owner.
The table distinguishes a verified PT-specific issue from shared behavior or
limitations that could not be measured in an authenticated session.

| Module | Comparison / observed cost | Change or current behavior |
|---|---|---|
| Dashboard | Multiple independent card requests; navigating back can recreate the page. | Existing per-card loading and OnPush behavior retained. Selected card responses are cached for 15 seconds per session; dashboard data invalidation remains connected to relevant mutations. |
| Members | Shared Members component; module is lazy, but member-list behavior is shared with Owner. | QR generation now dynamically imports `qrcode` only when requested. Existing paginated/search behavior remains unchanged. |
| Attendance | Shared Attendance component; biometric/QR features are heavier than ordinary attendance navigation. | Attendance report cache is session-scoped and short-lived; successful attendance mutations invalidate it. ONNX runtime now loads only when face detection is invoked. QR/scanner code remains feature-triggered. |
| Payments & Fees | Shared Payments component; payment results must stay fresh. | Existing paginated/search API request parameters are retained. No completed payment-response cache was added; payment correctness takes priority over stale reuse. |
| Pending Payments | Summary request was started only after the dues list completed, delaying summary display. | List and summary now start independently. Search is debounced, old list/summary requests are cancelled, and stale responses are ignored. |
| Expense Tracker | Shared feature component with Owner; no PT-only loading difference was established. | Kept on existing lazy route/component and API behavior; no unverified caching or business-logic change. |
| Enquiry Management | Shared feature component with Owner. | Kept lazy and shared; module loading participates in hover/focus preloading. |
| Global Message | Shared feature component with Owner. | Kept lazy and shared; no separate PT-only API bottleneck was established. |
| Upcoming Sessions | PT-specific session list with filters; stale search/filter results could otherwise overwrite newer results. | Existing `switchMap`-based list flow cancels obsolete requests. Session mutations invalidate the dashboard session card cache. |
| Expiring Training Plans | Dashboard card and full filtered module are different request shapes. | Dashboard-card response is cached briefly; full view continues to support server-side filters, search, and pagination rather than caching a potentially stale full result. |
| Feedback Receive | Settings and feedback list are separate requests; reloading the list need not reload settings. | Settings are fetched once per component lifetime; list requests are cancellable and stale-safe; successful list responses are cached for 5 seconds and invalidated after deletion. |
| Notes | Repeated list/search requests when returning to the module. | Paginated search results are cached for 15 seconds and invalidated on create/update/delete. Search timers and obsolete requests are cancelled; the component uses OnPush. |
| Reports & Analytics | Shared Reports feature; detail requests can be larger than overview requests. | Existing detail pagination/search and lazy PDF resources remain in place. No authenticated response-time or payload-size comparison was available. |
| Settings | Shared Settings feature with Owner. | Kept lazy and shared; no settings behavior or business logic changed. |
| Database Storage | Shared Database Storage feature with Owner. | Kept lazy and shared; no storage or database operation was changed. |

All 15 routes remain client-side Angular routes. Sidebar links retain their
router links, and same-route clicks do not initiate an unnecessary navigation.
The PT shell marks relevant OnPush updates and cleans up its subscriptions and
reminder polling when destroyed.

## 3. Implemented changes

- Reworked the shared feature preload queue to deduplicate pending tasks, run
  one import at a time, prioritize hover/focus intent over idle work, retry
  failed imports on a later request, and only mark completed imports as loaded.
- Kept idle PT preloading bounded to Members, Attendance, and Payments to avoid
  downloading every module on initial entry; all modules remain eligible for
  hover/focus preloading.
- Prevented PT shell callbacks from scheduling preloads after shell teardown,
  prevented same-route navigation, and explicitly marked OnPush shell updates.
- Added short-lived PT cache reuse for selected dashboard cards, Notes, and
  Feedback; cache keys include the authenticated session reference. Session
  teardown clears PT caches. Member plan-history cache keys are also
  session-scoped.
- Kept cache invalidation tied to relevant mutations. Payment and attendance
  paths are not given broad completed-response caches.
- Started Pending Payments list and summary requests concurrently and cancelled
  obsolete requests.
- Added stale-request cancellation and lifecycle cleanup to Notes and Feedback.
- Changed QR generation and ONNX runtime loading to dynamic imports triggered
  by their actual features.
- No API contract, payment calculation, attendance decision, route guard,
  tenant boundary, or MongoDB index was changed.

## 4. API and MongoDB review

The PT route table is protected by the existing `protectOwner` middleware and
keeps its existing PT endpoints. The client continues to send pagination and
search parameters for the paginated Notes, Feedback, Payments, Reports, dues,
and filtered plan views. The implementation avoids adding speculative indexes
or changing query semantics without explain-plan evidence.

No backend source change was justified by a measured PT-versus-Owner query
difference. There was no authenticated production connection or MongoDB
execution-statistics access for this run, so query time, documents examined,
index effectiveness, cold-start delay, and production payload sizes remain
unmeasured. This report does not imply a MongoDB optimization where none was
verified.

## 5. Bundle and performance measurements

### Production build output

Final Angular production build:

| Metric | Measurement |
|---|---:|
| Initial raw JavaScript/CSS bundle total | 508.84 kB |
| Estimated initial transfer size | 124.59 kB |
| `main` raw chunk | 271.23 kB |
| PT Dashboard lazy chunk | 71.79 kB |
| Members lazy chunk | 137.15 kB |
| ONNX runtime lazy chunk | 48.30 kB |
| PDF/HTML canvas lazy chunks | 411.89 kB / 201.15 kB |

The build confirms QR/ONNX/PDF-related code is emitted in lazy chunks; this is
bundle evidence, not proof of when a production browser downloads each chunk.
The build also warns that the initial bundle exceeds the configured 500 kB
budget by 8.84 kB and reports CommonJS optimization warnings from existing
third-party dependencies.

Historical production build records in the previous optimization work list an
original 539.59 kB initial bundle and an immediately preceding 506.57 kB build.
The current 508.84 kB build is 30.75 kB below the original recorded figure,
but 2.27 kB above the immediately preceding build. These builds are not a
controlled before/after run of the same revision and must not be interpreted
as a navigation-time comparison.

### Authenticated runtime benchmark

| Required measurement | Result |
|---|---|
| First-click/repeat-click time for Dashboard, Members, Attendance, Payments, Reports, Database Storage | Not measured: authenticated Owner/PT browser sessions were unavailable. |
| Module rendering time and API request/duplicate counts | Not measured in an authenticated session. |
| API response and Render cold-start time | Not measured; no production API timing trace was available. |
| MongoDB query execution time | Not measured; no production explain/statistics access was available. |
| Before/after owner-vs-PT comparison | Not available; no valid comparable authenticated samples. |

An unauthenticated local development login-page observation from earlier work
is intentionally excluded: dev-server/HMR timings are not dashboard or
production measurements.

## 6. Validation and regression status

- Frontend tests: **182 passed**, 0 failed (`npm test -- --watch=false`).
- Backend tests: **258 passed**, 0 failed (`npm test`).
- Backend tests ran under Node **v24.16.0**; the backend package declares
  Node 22.x, so CI/deployment should also validate with the declared runtime.
- Angular production build: **passed**, with the bundle-budget and
  third-party CommonJS warnings noted above.
- Targeted tests cover preload queue serialization/priority/deduplication,
  cache expiry/invalidation/session isolation, and parallel Pending Payments
  loading.
- No live biometric camera, QR scanner, production payment flow, or owner/PT
  browser regression run was possible in the unauthenticated local environment.

## 7. Manual authenticated verification steps

Use the same deployed build, browser, device, network, account/business, and
cache state for both roles. Record each step in DevTools Performance and
Network panels; report medians across at least five runs:

1. Sign in as Owner, open Dashboard, then Members, Attendance, Payments,
   Reports, and Database Storage. Record click-to-route/render, chunk requests,
   API count/duplicates, response duration, and request payload size.
2. Repeat each click without reloading. Separate browser cache hits from
   component/API work; note whether modules reinitialize and refetch.
3. Repeat steps 1–2 as a Personal Trainer with equivalent data and filters.
   Include first visit and return visits to Notes, Feedback, Sessions, and
   Pending Payments.
4. For MongoDB-backed API calls, correlate request IDs/timestamps with server
   logs and capture query plans/execution stats for the exact filters and
   tenant. Report Render cold-start separately from application/API and
   database duration.
5. Open biometric/camera, QR, and PDF features explicitly, then confirm their
   chunks are absent from ordinary dashboard navigation and are fetched only
   when those features are opened.
6. Exercise logout/account switch, session renewal, payment collection,
   attendance check-in/out, note/feedback mutation, and role/business
   isolation; confirm cached responses refresh or clear as appropriate.

## 8. Remaining limitations

- PT uses route component recreation, unlike the Owner persistent feature host.
  This is retained deliberately to avoid keeping inactive camera,
  biometric, timer, or subscription resources alive. Short-lived caches and
  module preloading reduce repeated work but do not preserve every module
  instance.
- Data from uncached shared modules can be fetched again when their component
  is recreated. Extending caching should be based on each endpoint's freshness
  and mutation rules, not a global stale-data cache.
- A controlled authenticated browser run and production MongoDB query
  statistics are still required before claiming that PT equals Owner for
  navigation time, API latency, or database execution time.
- The production initial bundle remains slightly above its configured budget.
