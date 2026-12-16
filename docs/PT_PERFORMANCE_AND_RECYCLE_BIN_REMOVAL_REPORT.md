# PT Performance and Recycle Bin Removal Report

## Summary

The Personal Trainer shell used lazy child routes with a `router-outlet`.
Navigating away destroyed a feature component, and returning recreated it,
re-running initialization and any uncached requests. The Gym Owner shell
instead keeps lazily loaded feature hosts mounted and hides inactive hosts.
The PT shell now follows that persistent-host pattern while retaining the
existing guarded URLs and sidebar navigation.

The Recycle Bin UI and its dedicated API have been removed. Shared trash
storage and helpers remain because other feature deletion/archive flows use
them. Member deletion no longer creates or looks up a Recycle Bin record.

## Root causes and fixes

| Finding | Change |
|---|---|
| PT routed feature components were destroyed and recreated during navigation. | PT routes now select stable lazy feature hosts. Each module is imported and mounted on demand, remains mounted while hidden, and reuses its component state when revisited. |
| Recreated components could repeat initialization requests; Enquiries also explicitly reloaded its list and dashboard on every activation. | Enquiries reuses successful list/dashboard results for 60 seconds on re-entry. Explicit mutations and filter actions still refresh the data. Other PT modules now retain their existing component state and service caches across navigation. |
| A rejected lazy import remained cached, preventing an effective retry. | The shared lazy-feature loader evicts rejected import promises and exposes a retry state to the PT shell. |
| Idle preloading did not account for mobile or constrained networks. | Idle preloading is skipped on mobile/coarse-pointer devices, data-saver mode, 2G/slow-2G, and links below 1 Mbps. Sidebar hover/focus intent preloading remains available. |
| Camera and scanner cleanup previously relied on component destruction. | PT feature deactivation now stops the Members camera and Attendance camera/QR scanner before hiding those features. |

The PT dashboard still starts its independent dashboard-card requests without
waiting for unrelated cards. Existing short-lived PT service caches remain in
use. No backend query changes were made: there was no authenticated production
trace or MongoDB explain-plan evidence demonstrating a PT-specific query
bottleneck.

## Changes

### Frontend

- Updated `PersonalTrainerShell` to keep lazy module hosts mounted while
  preserving `/trainer/...` URLs, guards, sidebar navigation, and feature
  interactions.
- Added PT dashboard, sessions, expiring plans, pending payments, and notes to
  the shared lazy feature loader.
- Preserved role-specific inputs and event flows for Members, Enquiries,
  Payments, Feedback, Reports, and the PT dashboard.
- Added a 60-second re-entry reuse window for successful Enquiries list and
  dashboard reads.
- Added a network/device guard for idle preloading and a focused regression
  test.
- Removed Recycle Bin navigation, routes, host, component, service, and service
  tests. Removed the import-history action that moved eligible imported
  members to the Recycle Bin.

### Backend

- Removed the `/api/system` Recycle Bin mount, dedicated routes/controller, and
  their controller tests.
- Removed the Recycle Bin-only imported-member preview/delete endpoints.
- Kept Expense deletion as its existing audited archive operation, but removed
  its Recycle Bin-only TrashItem creation path.
- Removed `TrashItem` creation/lookups from regular member deletion. Tenant and
  business scoping, owner authorization, staged operational cleanup, financial
  retention, biometric/QR cleanup, anonymization, and `MemberDeletionAudit`
  persistence remain.
- Kept `TrashItem`, `trashService`, and `DatabaseManagementAudit` code/data
  intact where they are shared or audit-related. No database collection,
  index, or existing record was deleted or migrated.

### Files changed

Frontend:

- `frontend/src/app/app.ts`
- `frontend/src/app/app.html`
- `frontend/src/app/app.routes.ts`
- `frontend/src/app/app.spec.ts`
- `frontend/src/app/lazy-owner-feature.ts`
- `frontend/src/app/pages/attendance/attendance.ts`
- `frontend/src/app/pages/enquiries/enquiries.ts`
- `frontend/src/app/pages/enquiries/enquiries.spec.ts`
- `frontend/src/app/pages/members/members.ts`
- `frontend/src/app/pages/members/members.html`
- `frontend/src/app/pages/members/members.spec.ts`
- `frontend/src/app/pages/personal-trainer-shell/personal-trainer-shell.ts`
- `frontend/src/app/pages/personal-trainer-shell/personal-trainer-shell.html`
- `frontend/src/app/services/feature-preloader.ts`
- `frontend/src/app/services/feature-preloader.spec.ts`
- `frontend/src/app/services/member.ts`
- Removed `frontend/src/app/pages/recycle-bin/` and
  `frontend/src/app/services/recycle-bin.ts` plus its test.

Backend:

- `backend/server.js`
- `backend/controllers/memberController.js`
- `backend/controllers/memberImportController.js`
- `backend/controllers/expenseController.js`
- `backend/routes/memberRoutes.js`
- `backend/tests/memberDeletionBiometric.test.js`
- Removed `backend/routes/trashRoutes.js`,
  `backend/controllers/trashController.js`, and
  `backend/tests/trashController.test.js`.

## Performance measurements

Baseline values below are from the production build captured before these
changes; final values are from `npm run build` after the changes. Sizes are
Angular build output (kB).

| Bundle | Before | After | Difference |
|---|---:|---:|---:|
| Initial total, raw | 505.42 | 504.73 | -0.69 |
| Initial estimated transfer | 123.76 | 123.84 | +0.08 |
| Initial CSS, raw | 17.16 | 17.16 | 0.00 |
| Main JS, raw | 272.58 | 271.90 | -0.68 |
| PT Dashboard lazy chunk, raw | 71.80 | 71.80 | 0.00 |
| Members lazy chunk, raw | 153.47 | 151.90 | -1.57 |
| Attendance lazy chunk, raw | 55.11 | 55.23 | +0.12 |
| Payments lazy chunk, raw | 64.23 | 64.23 | 0.00 |
| Settings lazy chunk, raw | 48.11 | 48.11 | 0.00 |

The initial bundle remains 4.73 kB above the configured 500 kB budget. The
build also reports existing third-party CommonJS warnings. The small initial
bundle change is not evidence of faster navigation. The production build
confirms QR, camera/biometric runtime, PDF, and spreadsheet dependencies remain
in lazy/feature-triggered chunks; they are not part of the initial bundle.

| Runtime measurement | Result |
|---|---|
| Owner/PT first navigation and repeat navigation time | Not measured; authenticated browser sessions were unavailable. |
| Frontend render time, chunk download time, and duplicate request count | Not measured in a live authenticated browser. |
| API response and Render cold-start time | Not measured; no production timing trace was available. |
| MongoDB execution time/query plans | Not measured; no production database access or explain plans were available. |
| Android Chrome, iPhone Safari, desktop Chrome | Not run. The idle-preload guard is unit-tested, but that is not a device/browser test. |

The PT navigation architecture now reuses loaded component instances similarly
to the Owner shell, but these results do **not** establish equal dashboard
load or navigation speed. Cold feature downloads, API latency, and database
execution still require a controlled authenticated benchmark.

## Verification

- Angular tests: **197 passed**, 0 failed (`npm test -- --watch=false`).
- Backend tests: **244 passed**, 0 failed (`npm test`).
- Angular production build: **passed**. It retains the 4.73 kB initial bundle
  budget warning and third-party CommonJS warnings described above.
- Member-deletion regression coverage passed for Gym Owner and Personal Trainer
  staged-retry paths, including tenant/business scoping, operational cleanup,
  financial retention, biometric cleanup, audit persistence, and absence of a
  `trashItemId` response dependency.
- No authenticated manual member deletion or live MongoDB persistence test was
  possible in this environment.

## Recycle Bin records and remaining considerations

No live Recycle Bin record count or presence check was possible. No existing
records were deleted. Before any cleanup, use a separately approved,
read-only, tenant-scoped inventory after a verified backup, then review
retention/legal requirements and dependencies before proposing a deletion
migration.

Some unrelated feature deletion/archive flows still use the shared
`trashService`/`TrashItem` implementation. Those shared paths were preserved
rather than risking changes to their business behavior; they are no longer
accessible through the removed Recycle Bin UI/API. This should be considered
before changing those flows or cleaning up their stored records.

For actual speed comparison, repeat Owner and PT first-click and return-click
measurements on the same production build, browser, device, network, account
data, and cache state. Record client render time, chunk transfers, API
durations/request counts, server cold-start, and MongoDB execution statistics
separately.
