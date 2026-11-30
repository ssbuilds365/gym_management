# Personal Trainer Complete Fixes

## Root Causes

- Personal Trainer attendance search was scoped to the business but did not verify a real member package or active assignment.
- Public feedback links used `/feedback/:token`; the application needed a dedicated public route that bypasses session shell behavior.
- Expiring-plan renewal changed `window.location.hash` instead of using Angular navigation.
- No independent monthly due ledger existed, so permanent outstanding dues could not be tracked separately from selected-period financial performance.

## Modified Areas

- Personal Trainer attendance search/report ownership checks.
- Personal Trainer expiring-plan renewal navigation.
- Public feedback routing and feedback URL generation.
- Personal Trainer shell routes for Pending Payments.
- Personal Trainer dashboard pending-payments card and independent due loading.
- Personal Trainer pending dues page with search, filters, pagination, WhatsApp reminders and confirmation workflow.

## APIs

- `POST /api/personal-trainer/dues/generate`
- `GET /api/personal-trainer/dues/pending`
- `POST /api/personal-trainer/dues/collect`
- Existing public feedback APIs remain at `/api/feedback/:token`.

## Database

- Added `TrainerMonthlyDue` with a unique trainer/member/package/billing-period index.
- Added explicit payment allocations to `TrainerPTPayment`.
- No collection or existing record is deleted or overwritten.
- Dues generation is idempotent and uses package start/end dates, monthly frequency and package fee.

## Allocation Rule

Every collection requires an explicit due ID and amount. The transaction updates only the selected due, preserves cumulative paid and remaining balances, and stores immutable allocation details on the payment.

## Validation

- Angular production build passed.
- Backend `npm test` passed.
- Backend started successfully against MongoDB on port 5000 and returned a healthy root response.
- No Gym Owner controller or calculation was modified.
