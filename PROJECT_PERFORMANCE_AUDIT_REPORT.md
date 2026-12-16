# SS Fitness Manager Pro — Read-Only Performance Audit

> Historical snapshot: Global Message and Database Storage have since been removed. See [the module-removal and member-data report](./docs/MODULE_REMOVAL_MEMBER_DATA_CLEANUP_AND_PERFORMANCE_REPORT.md) for the current state and measurements.

## Audit scope and evidence

This report audits the repository snapshot in read-only mode. No application source, configuration, dependencies, database records, or indexes were changed. The requested file `SS_Fitness_Manager_Read_Only_Performance_Audit_Template.md` was not present. The existing `docs/performance-audit.md` is a short earlier report rather than that template, so this report follows the requested section list.

Evidence comes from source inspection, existing production build artifacts, and build/test results recorded during earlier work in this workspace. No fresh build, test, browser session, authenticated production request, Atlas query-plan inspection, or deployment telemetry was run for this audit. Findings below distinguish source-confirmed behavior from runtime performance that remains unmeasured.

## 1. Executive summary

The project has real code-path contributors to perceived delay, but available evidence does not establish a single production bottleneck or a measured slowest endpoint.

The most important verified risks are:

1. **Authentication is on the critical path to the application shell.** Root `App` verifies `/api/auth/profile` before the shell is available; the Personal Trainer guard also requests the profile. `AuthService` coalesces in-flight profile calls, so this is not necessarily two network requests, but the shell has no request timeout and can remain gated while the request is pending.
2. **The Owner dashboard statistics endpoint returns a broad bundle of independently computed statistics.** Its cards wait for the full `/api/dashboard/stats` response, even though birthdays load independently. A separate membership-expiry widget is deferred until idle and issues another request even if it is never opened.
3. **The Members screen has a request fan-out.** Its initial member and plan reads are concurrent, but each returned member then triggers a separate biometric-status request (up to 10 on the default page). The backend list also performs sequential enrichment after its page/count queries.
4. **The Reports & Analytics endpoint has a large database fan-out.** `getOverview` starts 14 database work branches and waits for every branch. The MongoDB pool is configured for at most 10 connections; contention is a risk, not a measured result.
5. **Payment eligibility is not read-only for Personal Trainers.** `GET /api/payments/eligible-members?category=personal-training` loads packages and runs one upsert per package concurrently before responding. It can turn opening payment entry into an N-write operation.
6. **Some searches and aggregations are likely scan-heavy.** Member search uses unanchored case-insensitive regular expressions; birthday lookup computes date parts for each matching candidate. The relevant Member schema has no name, legacy-ID, or date-of-birth index.
7. **Backend cold start may be prolonged.** The server waits for attendance reconciliation and CPU ONNX face-model initialization before listening. This is confirmed startup ordering; actual Render cold-start time was not available.
8. **The production frontend has a sizable initial payload.** Existing local build evidence records a 533.77 kB initial bundle against a 500 kB warning budget. The browser build also emits large lazy chunks and biometric assets.

The Personal Trainer route tree is correctly code-split using `loadComponent`, and its dashboard starts its seven section requests independently. Gym Owner menu pages are deferred on selection, but remain mounted and hidden after first creation. These are positive patterns, though they do not remove API latency or first-use chunk-download time.

**No runtime latency, before/after comparison, or authenticated end-to-end result is claimed.** The strongest data-dependent risks are backend query/fan-out behavior; the strongest universal first-render risk is the root profile gate combined with initial frontend payload and hosting/network latency.

## 2. Project architecture

| Layer | Observed implementation |
|---|---|
| Frontend | Standalone Angular application; repository dependencies are Angular `^22` (not Angular 17 as stated in the task), TypeScript, RxJS, Angular Router, and SCSS. |
| Backend | Node 22, Express 5.3, Mongoose 9.11. `backend/server.js` mounts 18 route modules; source inspection counted 180 route handlers, plus root and health endpoints. |
| Database | MongoDB through one Mongoose connection. `backend/config/db.js` sets `maxPoolSize: 10`, `minPoolSize: 1`, `serverSelectionTimeoutMS: 10000`, and `socketTimeoutMS: 45000`. |
| Hosting | Frontend configuration rewrites `/api/*` through Vercel to the Render API. This introduces a server-to-server hop; its latency is unmeasured. |
| Tenant/auth | Protected Owner and Trainer APIs use authenticated tenant/business context. PT routes are guarded by `personalTrainerGuard`; Owner shell verification is performed by root `App`. |

Important entry files include `frontend/src/app/app.routes.ts`, `frontend/src/app/app.ts`, `frontend/src/app/app.html`, `backend/server.js`, `backend/config/db.js`, and the route/controller/model files referenced below.

## 3. Lazy-loading and navigation audit

### Personal Trainer routes

`frontend/src/app/app.routes.ts` defines `/trainer` as a guarded lazy shell and uses `loadComponent` for its dashboard and feature pages: members, attendance, payments, expenses, enquiries, messages, sessions, expiring plans, pending payments, feedback, notes, reports, settings, and database storage. Public feedback, login/register/reset, and kiosk routes also use `loadComponent`. There are no route resolvers and no configured preloading strategy.

This is genuine route-level code splitting. First navigation to a page may still wait for its JS chunk to download/execute, but the page is not intentionally held behind a data resolver.

### Gym Owner routes and menu navigation

Owner pages are driven by the root `App` menu rather than separate lazy feature routes. In `frontend/src/app/app.html`, feature components use `@defer (when selectedMenu === ...)` for Members, Membership Plans, Attendance, Payments, Trainers, Staff, Expenses, Enquiries, Global Message, Reports, Settings, and Database Storage.

After creation, those components are hidden using `[hidden]`, not destroyed. Revisited pages therefore retain their component state and memory; `active` changes can trigger reload logic. The dashboard membership-expiry widget uses `@defer (on idle)`, so its component and `/api/dashboard/membership-expiry` request can start after initial idle even when the user has not opened that view.

### Guards and shell readiness

The root `App.verifySession()` calls `/api/auth/profile` and displays a verification state before application content. Its request has no explicit timeout in the inspected code. The PT guard also obtains the profile; `AuthService.getProfile()` shares an in-flight observable, which prevents a duplicate simultaneous profile network call in the common case. There is no route resolver.

### Route-by-route status

| Route/view | Loading implementation | Finding |
|---|---|---|
| `/trainer/**` | Guarded lazy shell + lazy child components | Correct code splitting; profile verification is on the navigation path. |
| Owner dashboard | Root `App` shell | Eager with shell; waits on session gate and the dashboard stats response for its stats group. |
| Owner menu pages | Menu-selected `@defer` blocks | Deferred first use, but not route-level lazy loading; created components are retained hidden. |
| `/attendance-kiosk` variants | Lazy kiosk component | Not behind Owner session guard; device session/config flow is separate. |
| Login/register/password reset/public feedback | Lazy components | No identified eager feature-page loading. Reset-token validation occurs on page initialization when a token is present. |
| Route resolvers / preloading | None configured | No resolver data wait; no preloading strategy to hide first-use chunk latency. |

## 4. Frontend performance findings

### Bundle evidence

The existing local production artifacts show:

- Previously recorded Angular build: **533.77 kB initial raw bundle**, which is **33.77 kB above** the configured 500 kB warning threshold in `frontend/angular.json`. This is prior build evidence, not a build rerun for this audit.
- Existing `dist` entry plus three explicitly preloaded JS chunks: **516,614 bytes** (about 504.5 KiB) of JavaScript. The local gzip figure is an estimate, not a browser transfer measurement.
- Largest other emitted JS chunks: **484,163 bytes** and **411,954 bytes**. Without source maps/bundle statistics, these chunk hashes cannot reliably be assigned to specific routes.
- Emitted biometric assets include an approximately **11.2 MB WASM** runtime and a **229,738-byte detector model**. They are feature assets, not evidence that they are downloaded on every initial page load.
- Earlier build output warned about CommonJS/optimization bailouts involving PDF-related dependencies including `canvg` and `jspdf`.

### Rendering, subscriptions, and HTTP behavior

- Most components use default change detection; the Personal Trainer Pending Payments component is the only inspected component using `OnPush`.
- A source scan found approximately 129 `*ngFor` bindings and four explicit `trackBy` bindings. Large or frequently updated lists can therefore incur avoidable DOM work, though this is secondary to backend waits and no frame-time measurement was available.
- Owner dashboard statistics and birthdays are requested independently. The stats UI is grouped behind the stats response; a slow branch in that endpoint delays that group. PT dashboard starts seven separate section requests without waiting for one combined dashboard response, so independent sections can render as their own requests complete.
- Owner Members initialization starts member and plan loads together. After the list returns, biometric status is requested once per member; at the default page size this can add up to 10 HTTP calls.
- Owner Reports initialization starts three requests (plans, trainers, report); a successful Owner report then triggers a details request. That detail call is sequential after the report.
- Several Owner modules remain mounted after first visit because the shell hides them rather than removing them. This can increase retained DOM/component memory and cause active-state reloads when revisited.
- Many templates contain list loops and computed bindings. No browser profiling was available to determine whether change detection or DOM work is a material bottleneck for typical data volumes.

## 5. Backend performance findings

### Dashboard endpoints

`GET /api/dashboard/stats` is implemented in `backend/controllers/dashboardController.js`. It reads business timezone/context and runs the Owner dashboard statistics work, including member/attendance/membership/payment calculations and recent/expiring data. The frontend waits for this endpoint as a group for the stats view. The separately requested birthday endpoint uses an aggregation over members.

The PT dashboard uses `GET /api/personal-trainer/dashboard/summary`, `/attendance-summary`, `/financials`, `/sessions`, `/expiring-plans`, `/birthdays`, and `/dues/pending?limit=1`. These are started independently. PT Pending Payments now has separate list and summary endpoints; its list/summary can form a sequential frontend flow depending on cache state.

### Members

`GET /api/members` is paginated (default 10, maximum 100). The backend performs the page and count work concurrently, then does sequential business, membership, and payment enrichment. The query has no explicit narrow projection for the initial Member read. On the frontend, biometric status calls are made per returned member. This is a confirmed avoidable request fan-out and a potential sequential backend wait.

### Payments

`GET /api/payments` is paginated, but the response also awaits payment summary and outstanding-membership aggregation work. The payment list and summary calculations can be started concurrently, but the complete response waits for the slowest database branch.

For Personal Trainer payment entry, `GET /api/payments/eligible-members?category=personal-training` performs a read of PT packages and then calls `TrainerMonthlyDue.updateOne(..., {upsert:true})` once per package inside `Promise.all` before returning eligible members. Thus a GET has an N-write side effect and unbounded per-request concurrency proportional to package count. This is triggered when opening the PT payment form, not on initial payment-list load.

### Reports & Analytics

`backend/controllers/reportController.js:getOverview()` starts **14 database work branches** in one `Promise.all`, including payment facets, attendance summaries, memberships, staff/trainers, expiry, and leaderboard-style data. It waits for all branches before returning. With a pool capped at 10 connections, concurrent report requests can queue/compete for connections. The report page also has its own sequential Owner detail request after the overview response.

### Startup

`backend/server.js` awaits, in order, MongoDB connection, `startAttendanceAutoCheckout()`, and `initializeFaceRecognition()` before calling `app.listen()`. Face recognition initializes CPU ONNX inference sessions; the SFace model file is about 38.7 MB. Attendance reconciliation processes open attendance work before startup completes and then runs periodically. This can extend cold start, especially on a cold/limited host, but no Render startup timing or host plan was available.

### Request timing and compression

No production request-duration instrumentation was found in the inspected server path; request timing is enabled only outside production. Express response compression middleware was not found. The Vercel rewrite forwards API requests to Render; actual proxy overhead, CORS/preflight behavior, response sizes, and network timing were not measured.

## 6. MongoDB performance audit

### Existing index evidence

Source inspection found **93 schema index declarations across 30 model files**. Existing indexes generally include tenant keys and common list/status/date fields, including indexes for Members, Payments, MemberMemberships, TrainerMonthlyDue, TrainerPTPackage, TrainerPTPayment, Attendance, and OwnerSession. This is evidence of existing indexing, not proof that Atlas currently has every declared index or that a query uses it.

The audit did not connect to Atlas, run `explain("executionStats")`, inspect profiler data, or enumerate production indexes. Accordingly, no index is labeled definitively missing, unused, or redundant, and no index change is prescribed without query-plan validation.

### Query-shape concerns

1. **Member search:** `memberController` constructs unanchored, case-insensitive regex filters for name, phone, and legacy ID and uses the filter for both page results and count. Ordinary B-tree indexes are not an effective fit for arbitrary unanchored case-insensitive regex search. Existing Member indexes do not include name, legacy ID, or DOB.
2. **Birthday lookup:** `getTodaysBirthdays` matches tenant/business/deleted rows, computes `$dateToParts` for DOB, then filters on computed month/day. This prevents a straightforward DOB range index from directly satisfying the computed month/day filter and returns all matching birthdays without a limit.
3. **Session auth query:** `OwnerSession.tokenHash` is unique-indexed, while `previousTokenHash` has no declared index. The auth lookup uses an `$or` that includes the prior-token branch and its expiry. MongoDB may need a collection scan if the OR plan cannot use indexes for every branch. This is a **high-priority query-plan hypothesis**, not a confirmed Atlas scan; verify with `explain` before deciding on a partial index.
4. **Dashboard/report aggregations:** payment facets and correlated lookups can scan significant tenant history, depending on collection size and selectivity. No production query plan or cardinality evidence is available.
5. **Payment eligibility writes:** one upsert per PT package adds MongoDB write load on what appears to be a read endpoint.

## 7. Module-by-module performance matrix

Initialization counts below are source call sites/network request patterns, not timings. Cache hits, active tabs, user settings, and conditional branches can change actual network counts.

### Gym Owner and shared Owner/Trainer modules

| Module | Component / route or menu | Service → API/controller/models | Initialization pattern and specific risk |
|---|---|---|---|
| Dashboard | Root `App`, `/dashboard` | `DashboardService` → `/api/dashboard/stats`, `/api/dashboard/todays-birthdays`; `dashboardController`; `Member`, `Attendance`, `MemberMembership`, `Payment`, `Business`, PT models | After profile, two GETs are launched independently. Stats cards wait for the broad stats response. An idle-deferred Membership Expiry widget adds a third request later. |
| Members | `pages/members/members.ts`; Owner `/members`, PT `/trainer/members` | `MemberService` + `MembershipPlanService` → `/api/members`, `/api/membership-plans`; `memberController`, `membershipPlanController`; `Member`, Membership/Payment/PT models, `MembershipPlan` | Two concurrent initial GETs, then one biometric-status GET per returned member (up to 10 at default page size). Backend adds sequential enrichment after page/count work. |
| Membership Plans | `pages/membership-plans/membership-plans.ts`; Owner `/memberships` | `MembershipPlanService` → `/api/membership-plans`; `membershipPlanController`; `MembershipPlan` | One GET; service caches the plan observable with `shareReplay`, so network count can be lower on repeat use. |
| Membership Renewal | Member/payment flows, not a separate feature route | `MembershipPlanService` → `/api/member-memberships/member/:memberId` and POST `/api/member-memberships/assign`; `memberMembershipController`; `MemberMembership`, `Member`, `MembershipPlan`, `Payment` | User-triggered. Renewal requires current membership/plan context and then assignment; it is not a dashboard initialization request. |
| Attendance | `pages/attendance/attendance.ts`; Owner `/attendance`, PT `/trainer/attendance` | `AttendanceService` + `MemberService` → `/api/attendance/daily`, `/api/members?page=1&limit=100`; `attendanceController`; `Attendance`, `Member`, `TrainerStaff`, `Business` | Two concurrent GETs. Member selector loads up to 100 members, even when the attendance list is much smaller. |
| Payments & Fees | `pages/payments/payments.ts`; Owner `/payments`, PT `/trainer/payments` | Owner `PaymentService` → `/api/payments`; `paymentController`; `Payment`, `Member`, `MemberMembership`. PT `PersonalTrainerService` → `/api/personal-trainer/payments/overview`; `personalTrainerController`; PT payment/package/member models | One list/overview GET on init. Owner response also waits for summary/outstanding aggregations. PT eligible-member/GST requests occur when opening payment entry. |
| Pending Payments | Owner: Pending filter within Payments & Fees. PT: `pages/personal-trainer-pending-payments/personal-trainer-pending-payments.ts`, `/trainer/pending-payments` | PT `PersonalTrainerService` → `/api/personal-trainer/dues/pending`, `/dues/pending/summary`; `personalTrainerController`; `TrainerMonthlyDue`, PT packages | Owner has no separate component/endpoint. PT list then summary can be 1–2 sequential GETs depending on cache state. Production timing not measured. |
| Expense Tracker | `pages/expenses/expense-tracker.ts`; Owner `/expenses`, PT `/trainer/expenses` | `ExpenseService` → `/api/expenses/categories`, `/retention`, `/`; expense controller; `Expense`, `ExpenseCategory`, `ExpenseAudit` | Three independent GETs at initialization. Receipt upload is a separate sequential signature → asset upload → attach flow. |
| Enquiry Management | `pages/enquiries/enquiries.ts`; Owner `/enquiries`, PT `/trainer/enquiries` | `EnquiryService`, `MembershipPlanService`, `ManagementService` → `/api/enquiries`, `/dashboard`, `/membership-plans`, `/trainers-staff`; enquiry controller; `Enquiry`, `Member`, `MembershipPlan`, `TrainerStaff`, `Business` | Four GETs: list/dashboard plus plan/staff lookups; lookup requests are started together. |
| Global Message | `pages/global-message/global-message.ts`; Owner `/messages`, PT `/trainer/messages` | `GlobalMessageService` → `/api/global-messages/summary`, `/members`, `/campaigns`, optional `/campaigns/:id`; global-message controller; `GlobalMessageCampaign`, `Member`, membership/payment models | Summary first, then two parallel calls and optional active-campaign detail: approximately 3–4 calls. |
| Trainers | `pages/trainers-staff/trainers-staff.ts`; Owner `/trainers` | `ManagementService` → `/api/trainers-staff`, `/financial-performance`, `/expiring-pt-clients`, `/reports`; trainer/staff, finance, expiry, and report controllers; `TrainerStaff`, `TrainerAssignment`, PT package/payment models | Four independent GETs for Trainer view. Higher fan-out than Staff view. |
| Staff | `pages/trainers-staff/trainers-staff.ts`; Owner `/staff` | Same service/controller family as Trainers | Two GETs for Staff view (directory and report). Additional assignment/detail calls are user-triggered. |
| Reports & Analytics | `pages/reports/reports.ts`; Owner `/reports`, PT `/trainer/reports` | `ManagementService` / `PersonalTrainerService` → `/api/reports` or `/api/personal-trainer/reports`; report/PT controllers; `Payment`, `Attendance`, `Member`, membership, and PT models | Three parallel initial calls (plans, trainers, report). Owner success triggers a sequential detail call; Owner report backend fans out to 14 DB branches. |
| Settings | `pages/settings/settings.ts`; Owner `/settings`, PT `/trainer/settings` | `ManagementService` + `AuthService` → `/api/business/settings`, `/api/biometric/kiosk-credentials`, `/api/auth/sessions`; business, biometric, and auth controllers; `Business`, `KioskCredential`, `OwnerSession` | Three independent GETs. |
| Database Storage | `pages/database-storage/database-storage.ts`; Owner `/database-storage`, PT `/trainer/database-storage` | `DatabaseManagementService` → `/api/system/database-status`, `/database-storage`, `/collections`, `/data-management/history`; `systemController`; Mongo metadata and audit/managed models | Four independent GETs. Collection/detail/record queries are user-triggered; storage metadata can be expensive on a large database, but no timing was available. |
| Biometric Attendance | Shared Members and kiosk flows | Member/Management services → `/api/biometric/credentials/status/:id`, `/api/biometric/credentials/member/:id/face`, `/api/kiosk/face/identify`; biometric/kiosk controllers; `BiometricCredential`, enrollment/member/staff models | Member list causes per-row status calls. Enrollment and identification happen only on interaction/scanning. Browser WASM/model assets are biometric-feature assets. |
| QR Attendance | Shared `pages/attendance/attendance.ts` and lazy kiosk page | `AttendanceService` / kiosk client → `/api/attendance/qr-check-in`, `/api/kiosk/qr/check-in`; attendance/kiosk controllers; `Attendance`, `KioskCredential`, `KioskSession`, Member models | Scan/check-in is user-triggered. Kiosk attempts stored-session renewal, then fetches kiosk config sequentially if a stored session is valid. |

### Personal Trainer-specific views

| Module | Component / route | Service → API/controller/models | Initialization pattern and specific risk |
|---|---|---|---|
| Dashboard | `pages/personal-trainer-dashboard/personal-trainer-dashboard.ts`; `/trainer/dashboard` | `PersonalTrainerService` → summary, attendance-summary, financials, sessions, expiring-plans, birthdays, and `/dues/pending?limit=1`; PT controller; `TrainerSession`, `TrainerPTPackage`, `TrainerMonthlyDue`, `Attendance`, `Member`, related models | Seven independent calls are launched in `load()`. Cards/sections are independently loaded; the pending endpoint remains a summary/list concern. |
| Members | Shared `pages/members/members.ts`; `/trainer/members` | Same Member/Plan service and endpoints as above | Same two initial calls and per-member biometric status fan-out. |
| Attendance | Shared `pages/attendance/attendance.ts`; `/trainer/attendance` | Same Attendance/Member services and endpoints as above | Two concurrent initial calls. PT member-specific report search/report are user-triggered dashboard/report operations. |
| Payments & Fees | Shared `pages/payments/payments.ts`; `/trainer/payments` | `PersonalTrainerService` → `/api/personal-trainer/payments/overview`; PT controller; `TrainerPTPayment`, PT packages, `Member` | One overview GET on init. Eligible member loading is triggered on entering payment-entry flow; backend GET eligibility has per-package writes. |
| Pending Payments | `pages/personal-trainer-pending-payments/personal-trainer-pending-payments.ts`; `/trainer/pending-payments` | `PersonalTrainerService` → `/api/personal-trainer/dues/pending`, then summary endpoint; PT controller; `TrainerMonthlyDue`, PT package/member models | List first; summary follows when not cached (1–2 sequential calls). Filter and latency behavior were not measured in a browser. |
| Expense Tracker | Shared `pages/expenses/expense-tracker.ts`; `/trainer/expenses` | Expense service/controller; `Expense`, `ExpenseCategory`, `ExpenseAudit` | Same three independent initial calls as Owner. |
| Enquiry Management | Shared `pages/enquiries/enquiries.ts`; `/trainer/enquiries` | Enquiry/plan/management services and controllers; Enquiry and lookup models | Same four initial calls as Owner. |
| Global Message | Shared `pages/global-message/global-message.ts`; `/trainer/messages` | Global message service/controller; campaigns and Member-related models | Summary followed by parallel campaign/member work; optional campaign detail. |
| Upcoming Sessions | `pages/personal-trainer-sessions/personal-trainer-sessions.ts`; `/trainer/sessions` | `PersonalTrainerService` + `MemberService` → `/api/personal-trainer/sessions`, `/api/members?limit=100`; PT controller; `TrainerSession`, `TrainerSessionSchedule`, `Member` | Two parallel GETs; member selector requests up to 100 records. |
| Expiring Training Plans | `pages/personal-trainer-expiring-plans/personal-trainer-expiring-plans.ts`; `/trainer/expiring-plans` | `PersonalTrainerService` → `/api/personal-trainer/dashboard/expiring-plans`; PT controller; `TrainerPTPackage`, `Member`, `TrainerStaff` | One paginated GET (default limit 10). |
| Feedback Receive | `pages/personal-trainer-feedback/personal-trainer-feedback.ts`; `/trainer/feedback` | `PersonalTrainerService` → `/api/personal-trainer/feedback/settings`, `/feedback`; PT controller; `FeedbackSettings`, `Feedback` | Two parallel GETs; member list is loaded only when opening the send dialog. |
| Notes | `pages/personal-trainer-notes/personal-trainer-notes.ts`; `/trainer/notes` | `PersonalTrainerService` → `/api/personal-trainer/notes`; PT controller; `PersonalNote` | One GET. |
| Reports & Analytics | Shared `pages/reports/reports.ts`; `/trainer/reports` | `PersonalTrainerService` → `/api/personal-trainer/reports`; PT controller and PT/member/payment/attendance models | Report, plan, and trainer/reference requests start concurrently; report query complexity should be measured independently from Owner reports. |
| Member Attendance Report | PT dashboard/report workflow; not a separate route | `PersonalTrainerService` → `/api/personal-trainer/attendance/search`, then `/attendance/report`; PT controller; Attendance, Member, TrainerAssignment models | Search is user-triggered; report request follows member selection. Not part of initial PT dashboard request count. |
| Birthday Wishes | PT dashboard section; not a separate route | `PersonalTrainerService` → `/api/personal-trainer/dashboard/birthdays`; PT controller; Member | One of the seven independent PT dashboard calls. |
| Personal Training Renewal | Member renewal action; no separate route | `PersonalTrainerService` → GET `/api/personal-trainer/members/:memberId/history`, POST `/renew`; PT controller; `TrainerPTPackage`, `TrainerPTPayment`, `TrainerMonthlyDue`, Member | History is requested when opening renewal (cached per member); renewal write is user-triggered. |
| Receipt Generation | Payment receipt action; no separate route | Owner `PaymentService` → `/api/payments/:paymentId/receipt`; PT service → `/api/personal-trainer/payments/:paymentId/receipt`; payment controllers and payment/member/package models | One receipt GET per request; PDF generation is client-side. Expense receipt upload is a separate multi-step flow. |

## 8. Root-cause register

Severity describes likely user impact if the source behavior is exercised; it does not imply a measured latency.

| ID | Severity | Affected module / file and function | Exact source evidence and impact | Recommendation | Regression risk |
|---|---|---|---|---|---|
| AUTH-01 | High | All protected views; `frontend/src/app/app.ts:verifySession`, `frontend/src/app/guards/personal-trainer.guard.ts`, `frontend/src/app/services/auth.ts` | Shell waits on `/api/auth/profile`; no timeout is applied in root verification. PT guard also requests profile, though the service coalesces in-flight requests. Slow/unavailable API delays all app entry. | Preserve authorization, but measure profile p50/p95 and define a bounded, explicit failure/retry UX; do not reveal protected content before verified identity. | High: relaxing the gate could expose data or break role isolation. |
| AUTH-02 | Medium–High, unverified | Auth DB lookup; `backend/models/OwnerSession.js`, auth middleware/controller | `tokenHash` is unique-indexed; `previousTokenHash` is not. Lookup ORs current and previous-token branches. An unindexed `$or` branch can make protected-request auth scan sessions. | Capture production-safe query plans/metrics; test an appropriately filtered index only if explain confirms scan. | Medium: index storage/write overhead and session-rotation behavior. |
| DASH-01 | High | Owner dashboard; `backend/controllers/dashboardController.js:getDashboardStats`, `frontend/src/app/app.ts:loadDashboardData` | Multiple dashboard statistics are bundled into one response; cards in that group wait for the whole endpoint. Birthday GET is parallel, not a blocker to the stats endpoint itself. | Split independently renderable summaries or use parallel bounded queries and return only fields needed by the dashboard; preserve existing calculations/timezone. | High: financial/member counts and date-boundary correctness. |
| DASH-02 | Medium | Owner dashboard expiry widget; `frontend/src/app/app.html`, `pages/membership-expiry/membership-expiry.ts` | `@defer(on idle)` creates the widget after initial idle; `ngOnInit` immediately requests membership expiry, whether or not user opens the view. | Defer data request until visible/selected, or load a compact required dashboard summary only. | Low–Medium: dashboard widget may appear later or show incomplete counts if sequencing changes. |
| MEMBER-01 | High | Owner/PT Members; `frontend/src/app/pages/members/members.ts`, `backend/controllers/memberController.js:getAllMembers` | Two initial calls, then one biometric status request per returned member (default page 10). Backend has sequential business, membership, and payment enrichment after concurrent page/count reads. | Batch biometric statuses; return a list-appropriate projection and combine/parallelize only truly independent enrichment after profiling. | Medium: preserve list row fields, permission checks, memberships/payment balances. |
| PAY-01 | High | PT payment entry; `backend/controllers/paymentController.js:getEligiblePaymentMembers`, `backend/routes/paymentRoutes.js` | GET reads all relevant package summaries, then awaits one `TrainerMonthlyDue.updateOne` upsert per package through an unbounded `Promise.all`. Opening entry can scale to N concurrent writes. | Remove write-on-read by moving due generation to an explicit idempotent write/workflow or bounded scheduled process; preserve due semantics and test concurrency. | High: duplicate/missing billing records and renewal/payment consistency. |
| PAY-02 | Medium–High | Owner Payments; `backend/controllers/paymentController.js:getAllPayments` | Paginated list response waits for summary and outstanding-membership aggregation(s); list UI cannot receive rows before the slowest calculation. | Separate list from summary, measure both, and preserve the existing financial definitions. | High: risk of changing membership fee and outstanding calculations. |
| REPORT-01 | High | Owner Reports; `backend/controllers/reportController.js:getOverview`, `frontend/src/app/pages/reports/reports.ts` | 14 database branches run concurrently and response waits for all; pool max is 10. UI then asks for Owner report details sequentially. | Measure each branch; reduce duplicate work and load details on demand or independently; bound report concurrency. | High: aggregate correctness, period/timezone handling, and report completeness. |
| DB-01 | Medium–High, unverified | Member search/birthdays; `backend/controllers/memberController.js`, `backend/controllers/dashboardController.js:getTodaysBirthdays`, `backend/models/Member.js` | Unanchored case-insensitive regex search; birthday uses computed date parts after tenant filtering. Existing Member indexes do not cover name, legacy ID, or DOB. | Use measured query plans; consider normalized search fields/prefix or text-search strategy and month/day data strategy only after preserving matching semantics. | Medium–High: search behavior and birthday timezone/date semantics. |
| START-01 | High for cold start, unmeasured | API startup; `backend/server.js`, `backend/services/attendanceAutoCheckout.js`, `backend/services/faceRecognition.js` | Server does not listen until DB connect, attendance reconciliation, and CPU ONNX model initialization complete. | Record cold/warm startup phases; defer nonessential model initialization only if kiosk readiness and resource lifecycle remain correct. | High: kiosk/biometric features could be unavailable or initialize incorrectly. |
| FE-01 | Medium | Initial load; `frontend/angular.json`, existing `frontend/dist` | Prior build shows 533.77 kB initial raw against 500 kB warning budget; large lazy chunks and CommonJS optimizer warnings also exist. First-load transfer/parse can delay shell readiness. | Inspect source-map bundle stats; reduce shared initial dependencies and verify route chunk boundaries; dynamically import optional PDF/biometric work where safe. | Medium: chunking can affect route startup, PDF generation, and kiosk flows. |
| FE-02 | Low–Medium | Owner navigation/list views; `frontend/src/app/app.html` and component templates | Owner feature components stay mounted hidden; source scan found ~129 `*ngFor` bindings and four explicit `trackBy` bindings. Risk rises with large lists/visited modules. | Destroy inactive views where safe; add stable tracking and profile change detection on actual large lists. | Medium: losing unsaved form state or breaking refresh-on-reactivation. |
| NET-01 | Medium, unmeasured | All APIs; `frontend/vercel.json`, `backend/server.js` | Vercel proxies API requests to Render; no production request-duration logging or Express compression was found. Proxy/cold-start/payload overhead cannot be isolated from DB latency. | Add privacy-safe request timing and response-size metrics; measure Vercel-to-Render and API timings before changing hosting or compression. | Low–Medium: instrumentation overhead and cache/compression compatibility. |

## 9. Performance measurements

| Measurement requested | Result |
|---|---|
| Initial app first paint / login-to-dashboard render | **NOT MEASURED** — no browser session or authenticated account was available in this read-only audit. |
| Dashboard API response time | **NOT MEASURED** — no live request or production timing telemetry. |
| Members page and biometric status response times | **NOT MEASURED**. |
| Payments / Pending Payments response times | **NOT MEASURED**. |
| Membership Renewal response time | **NOT MEASURED**. |
| Attendance report response time | **NOT MEASURED**. |
| Reports & Analytics response time | **NOT MEASURED**. |
| Filter and payment-collection refresh response time | **NOT MEASURED**. |
| MongoDB query execution time / index usage | **NOT MEASURED** — no Atlas explain plans or profiler access. |
| Vercel/Render latency, cold start, CORS/preflight, payload transfer | **NOT MEASURED**. |
| Existing local frontend build output | Prior recorded production build: initial raw **533.77 kB**, above 500 kB warning budget. Not rebuilt during this audit. |
| Existing lazy chunk/assets | Existing dist: largest non-entry JS chunks **484,163** and **411,954 bytes**; biometric WASM about **11.2 MB**. These are file sizes, not route timing or proof of initial download. |
| Earlier test evidence | Earlier task/session recorded 141 frontend tests and 188 backend tests passing. **Not rerun for this audit** and not evidence of production performance. |

## 10. Hosting and network considerations

### Confirmed from repository

- `frontend/vercel.json` forwards `/api/*` to a Render API origin and retains SPA fallback routing.
- Backend startup waits for DB connection, attendance reconciliation, and face-model initialization before listening.
- Production request-duration logging was not found in the inspected server path; non-production timing output exists.
- No Express compression middleware was found.

### Not confirmed

- Render plan, sleep policy, cold-start occurrence, startup duration, and instance resource constraints.
- Vercel edge/proxy latency, Render response time, and whether browser or server hops dominate.
- Live CORS/preflight count, HTTP compression behavior at the platform edge, CDN caching, response bytes, and cache hit rates.
- Whether MongoDB Atlas workload, region placement, or current cluster tier is saturated.

Hosting cold starts and the proxy hop are plausible contributors but must not be presented as confirmed causes without production measurements.

## 11. Prioritized action plan (future implementation only)

No changes are made in this audit.

### P0 — Critical path / establish measurements

1. Instrument `/api/auth/profile`, dashboard, members, payments, and report endpoints with privacy-safe duration/status/response-size metrics; correlate frontend navigation and API timings. Likely files: `backend/server.js` or request middleware, `frontend/src/app/app.ts`, key Angular services.
2. Measure the profile-gate experience and define a timeout/retry path without weakening authentication. Files: `frontend/src/app/app.ts`, `frontend/src/app/services/auth.ts`, PT guard.
3. Measure startup phase timings (DB, attendance reconciliation, ONNX) before changing readiness behavior. Files: `backend/server.js`, `backend/services/attendanceAutoCheckout.js`, `backend/services/faceRecognition.js`.

### P1 — High-impact frontend/backend work

1. Remove per-member biometric-status HTTP fan-out with a trainer/tenant-scoped batch endpoint or inclusion in the list response. Files: `frontend/src/app/pages/members/members.ts`, `frontend/src/app/services/member.ts`, `backend/routes/biometricRoutes.js`, biometric controller.
2. Stop performing one monthly-due upsert per package in payment eligibility GET; replace with an explicit idempotent generation path and bounded work. Files: `backend/controllers/paymentController.js`, PT due controller/service, tests.
3. Split Owners’ payment rows from the awaited summary/outstanding calculations, while retaining exact financial results. Files: `backend/controllers/paymentController.js`, `frontend/src/app/pages/payments/payments.ts`, payment service.
4. Make report details demand-driven and profile the 14 report branches; eliminate redundant work before raising pool size. Files: `backend/controllers/reportController.js`, `frontend/src/app/pages/reports/reports.ts`.
5. Prevent the idle Membership Expiry widget from doing hidden, unnecessary work unless it is required in the dashboard. Files: `frontend/src/app/app.html`, `frontend/src/app/pages/membership-expiry/membership-expiry.ts`.

### P2 — Database/API optimization

1. Capture `explain("executionStats")` for Member search, birthday lookup, session auth, dashboard/report aggregates, and pending dues. Verify indexes already present in Atlas before adding any. Relevant files: `backend/models/OwnerSession.js`, `backend/models/Member.js`, relevant controllers.
2. Improve search only after defining matching semantics and validating execution plans; avoid adding indexes based solely on schema inspection.
3. Review dashboard/report pipelines for redundant tenant/timezone lookups and repeated financial aggregation; preserve Asia/Kolkata/local business period boundaries and existing calculations.
4. Revisit response compression and pool settings only after payload/queue evidence. Files: `backend/server.js`, `backend/config/db.js`, deployment config.

### P3 — UI rendering and minor improvements

1. Inspect source-map bundle stats and trim true initial dependencies; retain lazy PDF/biometric behavior and verify chunk loads. Files: `frontend/angular.json`, feature imports, package dependencies only if justified.
2. Add stable row tracking and profile expensive template expressions on large lists; use `OnPush` where state update patterns support it. Files: list templates and corresponding components.
3. Consider destroying inactive Owner menu views only after validating unsaved form and refresh semantics. File: `frontend/src/app/app.html`.

## 12. Regression risks and safety boundaries

- Dashboard/payment/report changes can silently alter date boundaries, refunded/failed payment handling, partial payments, membership outstanding balances, or currency rounding. Any implementation needs fixture-backed financial comparisons.
- PT/Owner feature code shares components and backend APIs in Members, Attendance, Payments, Expenses, Enquiries, Global Message, Reports, Settings, and Database Storage. A safe change must gate by authenticated business type or use a shared behavior-preserving optimization; it must not alter Owner calculations to optimize PT.
- Changing auth gating risks tenant isolation and role-based access. Do not render protected data before identity/business context is established.
- Index changes have storage/write costs and should follow Atlas query plans; do not drop or duplicate indexes based on code alone.
- Deferring ONNX or changing server startup can affect biometric and QR kiosk readiness.
- Unmounting hidden components can discard unsaved state or break reactivation refresh behavior.

## 13. Audit limitations

- The named template was absent; this file follows the requested section structure.
- No authenticated PT or Owner browser session was available for end-to-end checks; no mobile viewport was tested.
- No live production requests, Vercel/Render telemetry, network waterfall, database profiler, Atlas index catalog, query plan, or cluster health data were available.
- No build/test/benchmark was run during this strictly read-only audit. Existing dist artifacts and earlier build/test results are reported with that qualification.
- The source supports identifying request sequencing, call fan-out, aggregation shapes, and startup ordering, but not claiming actual p50/p95 latency or ranking production endpoints by elapsed time.

## 14. Final verdict

The application has a sound lazy-loading foundation for Personal Trainer feature routes, but user-perceived speed is exposed to a blocking session-profile request, a sizable initial frontend payload, and backend endpoints that wait for broad aggregations. The strongest code-backed candidates for slow modules are **Reports & Analytics**, **Members**, **Owner Dashboard**, and **Payments & Fees/payment eligibility**. PT dashboard issues more independent requests, but its sections are started concurrently; call count alone does not establish that it is the slowest.

MongoDB is a plausible contributor: source shows broad report/dashboard aggregation, regex searches, computed birthday matching, and an auth `$or` with one undeclared index. Existing schema indexes are substantial, so Atlas query plans are required before asserting a missing/unused index or changing the database.

The highest-confidence next step is to measure the session gate, endpoint timings, Mongo execution stats, and backend startup phases. Then prioritize the Members biometric request fan-out, PT payment eligibility write-on-read, Owner payment/report response coupling, and unnecessary idle expiry request. These are feature-scoped and can be implemented without changing Gym Owner financial rules, provided shared APIs retain behavior and role-specific tests validate both business types.
