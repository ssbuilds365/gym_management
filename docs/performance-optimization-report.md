# Performance Optimization Report

## Scope

This report documents the verified implementation pass for SS Fitness Manager Pro. It preserves the existing Gym Owner and Personal Trainer APIs and business calculations unless a backward-compatible API addition or read-only cleanup was required.

## Verified findings addressed

### Authentication profile

- Added a 12-second timeout to `/api/auth/profile`.
- Reuses an in-flight profile request through `shareReplay`.
- Adds a 30-second successful profile cache.
- Clears profile and in-flight cache state on login handoff and logout.
- Preserves protected-shell behavior: no business data is rendered until profile verification succeeds.

### Member biometric status

- Added an authenticated, tenant/business-scoped batch endpoint:
  - `GET /api/biometric/credentials/status?memberIds=id1,id2`
- Bounds the request to 100 unique IDs.
- Verifies every member belongs to the authenticated tenant/business before querying credentials.
- Returns status metadata only; it does not return templates or credentials.
- The Members page now requests status once for the current page.
- Individual status remains available for enrollment/form refreshes and backward compatibility.

### PT payment eligibility write-on-read

- Removed package-level `TrainerMonthlyDue.updateOne()` writes from the shared payment eligibility controller.
- Removed monthly due synchronization from PT dashboard financial loading, PT eligible-member loading, and ordinary pending-due list loading.
- Added `POST /api/personal-trainer/dues/generate` as the explicit idempotent monthly-due synchronization workflow.
- The existing unique monthly-due index remains the duplicate protection mechanism.
- Pending data now opens and filters without synchronizing the complete ledger on every read.

### Backend startup

- API readiness no longer awaits CPU ONNX face-model initialization.
- MongoDB connection and attendance reconciliation still complete before listening.
- ONNX initialization now begins after `app.listen()` and is coalesced by the existing face-recognition service.
- Kiosk capabilities continue to check `faceRecognition.isReady()` and report face attendance unavailable until initialization succeeds.

### PDF loading

- Removed eager `jspdf` imports from Members, Payments, Attendance, Reports, Expenses, and Trainers/Staff.
- PDF code now dynamically imports `jspdf` only when a PDF action is used.
- This keeps PDF and CommonJS-related dependencies out of ordinary feature startup, while PDF chunks remain lazy.

### Pending Payments

- The PT Pending Payments page now initializes with `sync=false`.
- Search and pagination remain server-backed, and the existing list/summary request cancellation behavior is preserved.
- Read requests no longer run ledger-wide synchronization unless an explicit generation workflow is used.

## Files changed

- `frontend/src/app/services/auth.ts`
- `frontend/src/app/services/member.ts`
- `frontend/src/app/pages/members/members.ts`
- `frontend/src/app/pages/personal-trainer-pending-payments/personal-trainer-pending-payments.ts`
- `frontend/src/app/pages/personal-trainer-pending-payments/personal-trainer-pending-payments.spec.ts`
- `frontend/src/app/pages/attendance/attendance.ts`
- `frontend/src/app/pages/expenses/expense-tracker.ts`
- `frontend/src/app/pages/payments/payments.ts`
- `frontend/src/app/pages/reports/reports.ts`
- `frontend/src/app/pages/trainers-staff/trainers-staff.ts`
- `backend/controllers/biometricController.js`
- `backend/routes/biometricRoutes.js`
- `backend/controllers/paymentController.js`
- `backend/controllers/personalTrainerController.js`
- `backend/server.js`

## Cache strategy

- Profile cache TTL: 30 seconds, tenant/session-specific, cleared on logout/account transition.
- Existing PT dashboard caches remain session-keyed and mutation-invalidated.
- No Redis or persistent shared cache was added.
- No sensitive biometric templates or public-authenticated records are cached.

## Lazy loading

- PT routes already use `loadComponent()`.
- PDF generation now uses dynamic imports.
- ONNX/biometric assets remain feature/action controlled.
- Gym Owner menu views retain the existing `@defer` shell architecture.

## Remaining bottlenecks

- Initial Angular bundle remains above the 500 kB warning budget.
- Owner dashboard, report, and payment aggregations still need runtime profiling.
- Atlas explain plans were not available for this pass.
- Render cold-start timing was not available.
- No authenticated browser/network measurements were available.

