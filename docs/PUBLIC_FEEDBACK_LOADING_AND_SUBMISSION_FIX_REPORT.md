# Public Feedback Loading and Submission Fix Report

## Summary

The public form was receiving its API response, but its view could remain on
"Loading feedback form..." because the component updated state inside manual
RxJS subscriptions without notifying Angular change detection. A local Chromium
reproduction confirmed this: the feedback GET returned HTTP 200 while the
loading state remained visible.

The Gym Owner flow was also missing from the application: there was no
Gym-owner Feedback Receive navigation entry, the management handlers required a
Personal Trainer business, and public link resolution only accepted Personal
Trainer businesses. This prevented Gym Owners from generating and receiving
feedback through the same flow.

## Root Cause and Submission Analysis

- `PublicFeedback` handled GET/POST results in subscriptions but did not call
  `ChangeDetectorRef.markForCheck()`. The ready, success, and error states were
  therefore not reliably rendered after asynchronous responses.
- The GET and POST requests had no timeout. A stalled request could leave the
  user waiting indefinitely.
- Before this fix, the Gym Owner application had no Feedback Receive module,
  and feedback management/public lookup were restricted to Personal Trainer
  businesses.
- The existing public Express GET/POST routes were not behind owner
  authentication, and the feedback submission handler already persisted
  accepted submissions through `Feedback.create()`. The code inspection did
  not identify a Personal-Trainer-specific authentication or MongoDB save
  defect. The UI also treated every HTTP `next` response as success without
  checking `response.success`; that is now checked.
- CORS and deployment routing were inspected. The frontend Vercel config
  rewrites `/api/*` to the backend; neither configuration required a change.

## Files Modified

- `backend/controllers/personalTrainerController.js`
- `backend/routes/feedbackRoutes.js`
- `backend/tests/personalTrainerFeedback.test.js`
- `frontend/src/app/app.html`
- `frontend/src/app/app.spec.ts`
- `frontend/src/app/app.ts`
- `frontend/src/app/lazy-owner-feature.ts`
- `frontend/src/app/pages/personal-trainer-feedback/personal-trainer-feedback.spec.ts`
- `frontend/src/app/pages/personal-trainer-feedback/personal-trainer-feedback.ts`
- `frontend/src/app/pages/public-feedback/public-feedback.html`
- `frontend/src/app/pages/public-feedback/public-feedback.spec.ts`
- `frontend/src/app/pages/public-feedback/public-feedback.ts`
- `docs/PUBLIC_FEEDBACK_LOADING_AND_SUBMISSION_FIX_REPORT.md`

## Changes

### Frontend

- `frontend/src/app/pages/public-feedback/public-feedback.ts`
  - Notifies Angular after asynchronous load and submission state changes.
  - Applies a 30-second timeout to public GET/POST calls.
  - Prevents duplicate submits and reports success only when the API confirms
    `success: true`.
  - Handles invalid, expired, used, validation, and network/server failures.
- `frontend/src/app/pages/public-feedback/public-feedback.html`
  - Adds a retry for recoverable load failures and an explicit submitting
    status message.
  - Keeps the existing form styling and fields.
- `frontend/src/app/app.ts`, `frontend/src/app/app.html`, and
  `frontend/src/app/lazy-owner-feature.ts`
  - Adds Feedback Receive to Gym Owner navigation and loads the existing shared
    feedback component.
- `frontend/src/app/pages/personal-trainer-feedback/personal-trainer-feedback.ts`
  - Uses role-appropriate wording for Gym Owner WhatsApp requests while
    retaining the Personal Trainer flow.
- Frontend tests cover Angular view notification, timeout/retry, invalid and
  expired states, backend-confirmed success, duplicate submission prevention,
  Gym Owner navigation, and role-specific link messaging.

### Backend/API

- `backend/controllers/personalTrainerController.js`
  - Allows authenticated owners to manage feedback for their own business,
    while keeping tenant/business/member filters in place.
  - Generates Gym links under `/public/feedback/:token` and keeps existing
    Personal Trainer URLs under `/public/trainer-feedback/:token`.
  - Resolves public tokens for either business type using the token's stored
    tenant and business association.
  - Returns distinct invalid, expired, and used-link status codes/messages.
- Public routes remain unauthenticated. Feedback management remains behind
  `protectOwner`; no new API endpoints or database schema changes were added.
- Public form lookups are rate-limited to 120 requests per IP per 15 minutes;
  submissions remain rate-limited to 30. Member-bound links remain one-use.

## MongoDB

No schema or migration changes were made. Feedback continues to use the
existing `Feedback`, `FeedbackSettings`, and `TrainerFeedbackLink` models.
Controller tests verify the saved payload and business/tenant association with
mocked model operations; a live MongoDB write was not available for this run.

## Verification Results

| Area | Result |
| --- | --- |
| Gym Owner | Controller tests verified URL generation, anonymous form lookup, submission payload scoping, and owner-specific feedback listing filters. |
| Personal Trainer | Existing token generation, public form, one-use submission, validation, and duplicate-submission tests pass. |
| Frontend | `npm test -- --watch=false`: 193 tests passed. |
| Backend | `npm test`: 262 tests passed. |
| Production build | `npm run build`: passed. Existing bundle-budget and CommonJS dependency warnings remain. |
| Public form UI | Local Chromium test with mocked public API verified unauthenticated route load, form submission, and success state. |
| Responsive viewport | No horizontal overflow observed at CSS widths 320, 360, 376 (375 nominal), 390, 412, 431 (430 nominal), 768, 1024, and 1440 px. |

The browser check used a mocked API and a 360 px mobile viewport screenshot was
reviewed during testing. The browser harness rounded the nominal 375 px and
430 px viewport requests to 376 px and 431 px respectively.

## Remaining Verification Limits

- Android Chrome and iPhone Safari were not available; mobile validation used
  Chromium viewport emulation, not physical devices.
- Production incognito tests with generated owner/trainer links and live
  MongoDB persistence could not be run in this environment. The backend tests
  exercise controller persistence payloads with mocked model operations.

## Follow-up: Permanent Account Feedback Links

### Source-level root cause

The earlier loading-state defect described above had already been addressed by
the timeout and Angular change-detection handling. The remaining unreliable
sharing workflow was separate: Feedback Receive still offered per-member links
that expired after 30 days and were consumed after one submission, as well as a
regenerate action that invalidated an existing shared link. Feedback settings
were also unique only by business, so multiple Personal Trainer accounts in a
shared business could not have isolated permanent links. No current production
request logs or valid account link were available to attribute a live network
failure to CORS or MongoDB.

### Implementation

- Feedback Receive now reads and reuses a single business-scoped Gym Owner link
  or trainer-account-scoped Personal Trainer link. Its URL can be copied,
  shared through WhatsApp, and rendered as a QR code.
- The authorized account can pause or resume collection without rotating its
  token. Public lookup and submission report disabled links explicitly.
- Member-specific link creation and regeneration have been removed from the
  dashboard and protected API. Existing member-link records and public
  submissions remain supported for compatibility; they are not generated by
  the new workflow.
- Permanent-link submissions accept optional mobile number, service and
  trainer ratings, and suggestions. The backend validates the payload,
  ignores caller-supplied tenant/member IDs, stores Gym feedback at business
  scope and trainer feedback at trainer scope, and records only a hash of the
  request IP. Public endpoints remain unauthenticated and rate-limited; a
  honeypot rejects basic automated submissions.
- The dashboard includes overall and per-rating counts, average rating,
  search, rating filtering, sorting, pagination, and a full-feedback view. It
  refreshes periodically while open.
- `FeedbackSettings` now has a unique tenant/business/account-scope index.
  Before deploying the backend, run
  `npm run migrate:feedback-settings-scopes` from `backend/`. The migration
  assigns existing settings to their original Gym business or PT creator,
  preserves their tokens and active state, and replaces the old business-only
  unique index.

Tokens remain cryptographically random and are hashed for public lookup. The
recoverable token field remains excluded from normal Mongoose reads and is
returned only by the authenticated settings endpoint so the account can copy
the same URL after logging in again.

### Follow-up verification

| Area | Result |
| --- | --- |
| Feedback backend tests | 12 focused tests pass; full backend suite: 248 passed. |
| Feedback frontend tests | 10 focused tests pass; full frontend suite: 228 passed. |
| Production build | Passed; existing bundle-budget and CommonJS warnings remain. |
| Local public form | Angular dev server started. A browser test using mocked GET/POST responses reached the thank-you state at 360 px with no horizontal overflow. |
| Deployed reachability | Frontend and backend health endpoints returned HTTP 200. A deployed public route with an intentionally invalid token displayed the expected unavailable state. |
| Live submission and MongoDB | Not verified. The new backend/migration are not deployed here, and no authenticated Gym Owner/PT account or valid permanent token was available. |

The production reachability check did not exercise these un-deployed changes,
create feedback records, verify live MongoDB persistence, or test authenticated
dashboard isolation. Android/iPhone physical-device checks were also not
available.
