# Attendance and Payments — Both Roles Mobile Responsiveness

## Summary

Gym Owner and Personal Trainer use the same lazy-loaded Attendance and Payments components. Their existing role-specific services, request paths, permissions, payment calculations, and action handlers remain unchanged. The shared templates now present attendance and payment history rows as labeled cards at mobile widths while retaining table layouts on desktop.

The existing colors, borders, typography, and action styles were preserved. No backend, API, route, or database changes were made.

## Files changed

- `frontend/src/app/pages/attendance/attendance.html` — labeled attendance cells, mobile-only member metadata, and PT biometric table labels.
- `frontend/src/app/pages/attendance/attendance.scss` — responsive summary grids, controls, attendance cards, PT biometric cards, and touch targets.
- `frontend/src/app/pages/attendance/attendance.spec.ts` — owner attendance card/check-out wiring and PT biometric table regression coverage.
- `frontend/src/app/pages/payments/payments.html` — labeled payment cells, mobile-only member ID, and explicit history table classes.
- `frontend/src/app/pages/payments/payments.scss` — responsive payment summary, table cards, receipt actions, PT search, and pagination.
- `frontend/src/app/pages/payments/payments.spec.ts` — Gym/PT payment card fields and receipt action wiring coverage.

## Changes by role and module

| Module | Gym Owner | Personal Trainer |
| --- | --- | --- |
| Attendance | Shared daily attendance rows become labeled cards on mobile; date selector, manual check-in/out, QR, export, refresh, and existing summaries remain in place. | Same card layout; the biometric management summary, search/status controls, and biometric records table also reflow into cards. Existing face/QR flows and PT service calls are unchanged. |
| Payments & Fees | Shared payment history becomes labeled cards with readable amounts, status, receipt reference, member ID, and receipt actions. Existing owner payment service and pagination are unchanged. | Same card layout, retaining PT agreed fee, current payment, paid total, remaining balance, PT search, and PT receipt/service path. |

### Existing controls and behavior

- Attendance has a selected-date filter and member selection for manual check-in. It does not currently have attendance-list search, date-range/status filters, or pagination; none were added.
- PT biometric management already has member search and status filters; these controls now fit the viewport.
- Payments has server-side history pagination for both roles and server-side history search for PT. The owner history view does not currently expose search, date-range, status, or method filters. Collection-form member/category/package/method fields remain unchanged.
- No three-dot menus exist in these two modules. Attendance uses a native Export `<details>` control; Payments exposes View, Generate Receipt, and Print buttons. No new menu behavior or actions were introduced.

## Responsive layout

- Attendance summary metrics use a two-column grid at mobile widths and one column at 360px and below. Payment summaries use two columns on mobile and one column at 360px and below.
- Attendance and PT biometric tables become labeled record cards at widths up to 768px. The card fields wrap safely, and attendance member IDs, date, avatar initial, check-in/out, status, type, and check-out action remain visible.
- Payment history becomes labeled cards at widths up to 768px. PT-only fee fields remain conditional on the existing `businessType`; amounts and statuses are emphasized, and long receipt references wrap.
- Payment receipt controls and pagination buttons receive touch-friendly sizing. Existing payment form controls stack at narrow widths.
- Desktop table markup and behavior remain in place above 768px.

## Viewport checks and screenshots

The CSS breakpoints target the requested sizes as follows. These are implementation targets, not claims of measured browser results:

| Viewport | Intended presentation |
| ---: | --- |
| 320px | One-column summaries and card fields |
| 360px | One-column summaries and card fields |
| 375px, 390px, 412px, 430px | Mobile record cards; two-column summary and card-field grids |
| 768px | Mobile record cards |
| 1024px and desktop | Existing table presentation |

The shared browser page was unauthenticated and displayed the login screen. Therefore, authenticated module screenshots, live viewport overflow measurements, and browser interaction checks could not be captured. No screenshots are included rather than presenting login screenshots as module evidence.

## Regression results

- Targeted Attendance and Payments tests: **15 passed** across both component spec files.
- Full frontend suite: **188 passed** across **33 test files** using `npm test -- --watch=false`.
- Production frontend build: **passed** using `npm run build`.
- `git diff --check`: passed.
- Tests cover labeled owner attendance records and check-out handler wiring, PT biometric record fields, owner/PT payment-specific fields, and receipt button handler wiring. Existing QR gallery attendance, payment amount/GST, and PT payment service tests continue to pass.
- The component/service code that enforces role-specific APIs and ownership was not changed. Live role-isolation, camera/biometric hardware, export files, and backend receipt responses were not independently exercised without an authenticated browser/backend session.

The build continues to report the existing initial bundle budget warning and CommonJS dependency warnings.

## Remaining verification

1. Sign in as a Gym Owner and Personal Trainer and inspect both modules at 320, 360, 375, 390, 412, 430, 768, 1024, and desktop widths.
2. Capture authenticated screenshots at 360px, 390px, 430px, and desktop.
3. Exercise live owner/PT search, pagination, exports, QR/face camera operations, and receipt view/download/print against authenticated services.
