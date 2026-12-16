# SS Fitness Manager - Speed and Navigation Optimization Report

> Historical snapshot: Global Message and Database Storage have since been removed. See [the module-removal and member-data report](./MODULE_REMOVAL_MEMBER_DATA_CLEANUP_AND_PERFORMANCE_REPORT.md) for the current state and measurements.

**Date:** 2026-12-08
**Scope:** Angular routing, sidebar navigation, smart feature preloading, and production bundle measurements
**Environment:** Windows, Node.js 22, Angular 22, local production build

## 1. Before/after initial bundle sizes

| Measurement | Initial baseline | Previous lazy-feature pass | Current pass |
|---|---:|---:|---:|
| Initial total raw | 539.59 kB | 504.14 kB | 505.73 kB |
| Main JavaScript chunk | 294.10 kB | 266.54 kB | 268.12 kB |
| Initial CSS | 17.16 kB | 17.16 kB | 17.16 kB |
| 500 kB budget warning | Exceeded by 39.59 kB | Exceeded by 4.14 kB | Exceeded by 5.73 kB |

The 505.73 kB result is 33.86 kB smaller than the original 539.59 kB baseline (-6.3%).

These are local build measurements. Transfer size, TTFB, FCP, LCP, TBT, and authenticated browser navigation timings were not available in the local environment.

## 2. Initial network request counts

No authenticated browser or deployed production session was available. Initial network request count and downloaded-resource totals were not measured and are not claimed.

The build output confirms heavy feature chunks remain separate from the initial bundle. The source preloading rules do not import ONNX, QR, PDF, Excel, face recognition, or scanner modules.

## 3. Lazy-loaded route list

Personal Trainer route modules already use `loadComponent()` for dashboard, members, attendance, payments, expenses, enquiries, messages, sessions, expiring plans, pending payments, feedback, notes, reports, settings, and database storage.

Gym Owner feature components now use a lazy component host for:

- Members
- Membership Plans
- Attendance
- Payments and Fees
- Trainers
- Staff
- Expense Tracker
- Enquiry Management
- Global Message
- Reports and Analytics
- Settings
- Database Storage
- Membership Expiry dashboard panel

Authentication routes, kiosk routes, public feedback routes, and reset/register routes retain existing route-level lazy loading.

## 4. Smart preloading implementation

Added a bounded preloading queue that:

- Starts preload work in browser idle time.
- Preloads modules when a sidebar item is hovered or focused.
- Processes at most one task through each role queue at a time.
- Uses Angular/browser module caching for subsequent navigation.
- Keeps dashboard pages and existing route loading behavior unchanged.
- Does not preload heavy ONNX, face recognition, QR, PDF, or Excel resources.

Gym Owner priorities:

- High: Members, Attendance, Payments and Fees
- Medium: Expense Tracker, Enquiry Management
- Low: Reports, Database Storage, Settings

Personal Trainer priorities:

- High: Members, Attendance, Payments
- Medium: Pending Payments, Expense Tracker, Enquiry Management, Upcoming Sessions
- Low: Reports, Database Storage, Settings

## 5. Gym Owner dashboard API timings

No live authenticated Gym Owner account was available, so endpoint timings are not reported.

The existing Gym Owner dashboard still loads its summary and birthdays independently. No fake timing values were introduced.

## 6. Personal Trainer dashboard API timings

No live authenticated Personal Trainer account was available, so individual card or total dashboard timings are not reported.

Existing PT dashboard refresh and API isolation behavior was preserved.

## 7. Module navigation timings

First navigation, preloaded navigation, and subsequent navigation were not measured in an authenticated browser. No navigation values are invented.

The implementation is designed to reduce first-module load latency because hover/focus and idle time begin module chunk loading before the click.

## 8. First-click versus preloaded navigation comparison

No browser-based comparison was available.

## 9. MongoDB query improvements

No MongoDB source, index, schema, or production data was changed in this pass. No `explain("executionStats")` data was available.

## 10. Largest remaining bottlenecks

- Initial bundle remains 5.73 kB above the configured 500 kB warning budget.
- Authenticated browser timing and network waterfall measurements are unavailable.
- Dashboard endpoint latency is not measured against a live tenant.
- MongoDB query plans require controlled staging or production-readonly execution statistics.
- No Lighthouse data was available.
- Heavy PDF/JSPDF, WASM, and report dependencies remain large lazy resources.

## 11. Files changed

- `frontend/src/app/services/feature-preloader.ts`
- `frontend/src/app/lazy-owner-feature.ts`
- `frontend/src/app/app.ts`
- `frontend/src/app/app.html`
- `frontend/src/app/pages/personal-trainer-shell/personal-trainer-shell.ts`
- `frontend/src/app/pages/personal-trainer-shell/personal-trainer-shell.html`
- `docs/SS_FITNESS_MANAGER_SPEED_AND_NAVIGATION_REPORT.md`

## 12. Frontend test results

- Test files: 32 passed
- Tests: 176 passed
- Failed: 0
- Production build: passed
- Initial bundle warning: 505.73 kB, 5.73 kB above budget

## 13. Backend test results

- Tests: 258 passed
- Failed: 0
- Skipped: 0
- Duration: 7.55 seconds

## 14. Production build result

The production build completed successfully. Feature chunks are emitted separately, and sidebar preloading calls dynamic imports without changing route authentication or role guards.

## 15. Gym Owner regression results

The existing frontend suite passed. The owner root shell retains session verification, menu state, dashboard loading, and cross-module output handling.

Manual browser verification of all owner workflows was not available.

## 16. Personal Trainer regression results

The existing frontend suite passed. Personal Trainer routes remain unchanged and role guards remain in place.

Manual browser verification of PT hover preloading and all PT modules was not available.

## 17. Recommended next steps

1. Run authenticated Playwright or Chrome DevTools navigation measurements for both roles.
2. Record first navigation and hover-preloaded navigation for every sidebar module.
3. Measure dashboard endpoints in at least five consistent runs.
4. Run MongoDB `explain("executionStats")` for member, attendance, QR, payment, dashboard, and expiring-plan queries.
5. Remove another 5.73 kB or more only after identifying real initial-only code in the browser bundle.
