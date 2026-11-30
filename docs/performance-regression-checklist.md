# Performance Regression Checklist

## Authentication and sessions

- [ ] Owner login reaches dashboard with one successful profile resolution.
- [ ] PT login reaches `/trainer/dashboard` with one successful profile resolution.
- [ ] A profile timeout shows retry/error UI within 12 seconds.
- [ ] HTTP 401/403 ends or redirects the session correctly.
- [ ] Logout clears profile cache and session reference.
- [ ] Switching accounts cannot reuse another user's profile data.

## Members and biometrics

- [ ] Members list loads all required fields and pagination.
- [ ] The current page creates at most one batch biometric-status request.
- [ ] Unauthorized member IDs are excluded or rejected.
- [ ] No biometric templates or credentials appear in the batch response.
- [ ] Owner and PT member pages remain tenant-isolated.
- [ ] Individual face registration, replacement, and removal still refresh status.
- [ ] Batch failure falls back to individual `Unavailable` status without breaking the member list.

## Payment eligibility

- [ ] Shared PT payment eligibility GET performs no upserts or writes.
- [ ] Gym Owner membership eligibility remains unchanged.
- [ ] A due can be generated explicitly with `POST /api/personal-trainer/dues/generate`.
- [ ] Repeated due generation is idempotent under the unique monthly-due index.
- [ ] Partial and full PT payments preserve agreed fee, collected amount, and remaining balance.
- [ ] Receipts retain prior paid, current paid, total paid, balance, and status.

## Pending Payments

- [ ] Page heading and table render before records arrive.
- [ ] Ordinary list loading uses `sync=false`.
- [ ] Search, phone, member ID, month, year, status, overdue, and clear filters remain accurate.
- [ ] Outdated filter requests are canceled.
- [ ] Partial collection updates the affected due and summary.
- [ ] Fully paid entries are updated or removed according to existing behavior.
- [ ] The summary is not stale after payment or renewal.

## Renewal

- [ ] PT renewal history loads without generating dues as a read side effect.
- [ ] Original agreed fee remains preserved until renewal behavior intentionally changes it.
- [ ] Duplicate renewal request IDs are rejected.
- [ ] Renewal cannot create duplicate monthly dues.
- [ ] Payment and pending dues reconcile after renewal.
- [ ] Gym membership renewal calculations remain unchanged.

## Dashboard

- [ ] Independent PT sections render as each API completes.
- [ ] Slow or failed optional sections do not block other cards.
- [ ] Collection-period changes only refresh date-dependent financial data.
- [ ] Member and active-member counts remain date-independent.
- [ ] A mutation invalidates the relevant dashboard cache.
- [ ] Logout prevents cached data from appearing for another account.

## Kiosk, biometric startup, and attendance

- [ ] Ordinary API health responds before ONNX initialization completes.
- [ ] Kiosk reports face attendance unavailable until face models are ready.
- [ ] No kiosk scan uses uninitialized face recognition.
- [ ] ONNX initialization is coalesced and does not start twice.
- [ ] Face initialization failure does not prevent ordinary API startup.
- [ ] QR and manual attendance remain available.
- [ ] Automatic attendance checkout still runs before listening.

## PDF and lazy assets

- [ ] PDF exports download and print correctly.
- [ ] `jspdf` is not requested during ordinary dashboard or members startup.
- [ ] PDF import failure shows a usable error and never fake success.
- [ ] The kiosk only loads browser ONNX assets when its feature is opened.

## Tenant isolation

- [ ] Batch member status never crosses tenant or business IDs.
- [ ] PT eligible members never include Owner or another trainer's clients.
- [ ] Pending dues remain scoped by tenant and business.
- [ ] Dashboard, reports, members, and payments remain separate across trainers and businesses.

## Build and tests

- [ ] Angular production build succeeds.
- [ ] Initial bundle remains under monitoring threshold or the warning is explicitly accepted.
- [ ] Lazy chunks load by route/action.
- [ ] All frontend unit/component tests pass.
- [ ] All backend tests pass.
- [ ] No production database records or indexes were changed during testing.
