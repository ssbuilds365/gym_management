# Email Magic-Link Password Reset Report

## Summary

The repository already had an email-link reset flow; no active OTP generation, entry, or verification screen was found. The earlier failure documented in `docs/forgot-password-fix-report.md` was that mail setup or delivery failures were returned as HTTP 200 with a success-shaped response. The UI could therefore report a reset request as successful even when no email was accepted.

This change hardens the frontend to require explicit API confirmation and changes the forgot-password response to a privacy-preserving neutral status. It does not claim that an email was delivered.

## Existing reset flow and safeguards

- Gym Owner and Personal Trainer accounts resolve through the shared `Owner` model and are scoped by `ownerId` and `tenantId`.
- Tokens are generated from 32 cryptographically secure random bytes. Only the SHA-256 token hash is stored; the raw token is placed in the email URL.
- Tokens expire after 15 minutes, are single-use, and are invalidated with other outstanding tokens after reset.
- Reset updates use the existing bcrypt hashing implementation and revoke the account's active sessions in the same transaction.
- Rate limits are applied to reset requests and token validation/reset endpoints.
- Password reset email failures are logged with safe error categories and request IDs. Passwords, tokens, SMTP credentials, and email addresses are not logged.
- No MongoDB schema or API contract changes beyond the reset-request response shape were made.

## Changes made

- `backend/controllers/authController.js`
  - Forgot-password requests with valid email syntax now receive the same HTTP 202 response and neutral message whether the address is unknown, mail is accepted, or a request fails operationally. Delivery errors remain logged server-side.
  - Reset errors now include stable codes distinguishing invalid tokens from retryable password validation/confirmation failures. This lets users correct an input error without losing a still-valid link.
- `backend/services/passwordReset.js`
  - Updated the generic request message to make clear that delivery is conditional and not confirmed.
- `frontend/src/app/pages/auth/forgot-password/forgot-password.ts`
  - Requires `requestAccepted: true`; shows the response as neutral information rather than a success confirmation. Unconfirmed responses and network errors remain errors.
- `frontend/src/app/pages/auth/forgot-password/forgot-password.html`
  - Renders the neutral status separately from success and error states.
- `frontend/src/app/pages/auth/login/login.scss`
  - Added neutral informational styling consistent with the existing theme.
- `frontend/src/app/pages/auth/reset-password/reset-password.ts`
  - Requires confirmed token validation and confirmed reset success before displaying the form or redirecting.
  - Keeps the form available after retryable password errors and disables it only when the backend identifies an invalid/expired/used token.
- `backend/tests/passwordReset.test.js`
- `frontend/src/app/pages/auth/forgot-password/forgot-password.spec.ts`
- `frontend/src/app/pages/auth/reset-password/reset-password.spec.ts`
  - Added coverage for neutral request status, unconfirmed responses, token validation, retryable password errors, and invalid-token behavior.

## Test results

- Frontend full suite: **198 passed, 0 failed**.
- Backend full suite: **263 passed, 0 failed**.
- Angular production build: **passed**. Existing warnings remain: the initial bundle is 511.31 kB against a 500 kB budget, and third-party CommonJS dependencies are reported.
- Tests cover Owner and Personal Trainer account resolution through the shared model, token expiration/reuse, password update, session revocation, and SMTP failure handling using test doubles.
- No live account password was changed.

## Email delivery and remaining verification

No real reset email was sent during this task. SMTP unit tests verify recipient acceptance/rejection behavior with test doubles; they do not prove live SMTP connectivity or inbox delivery. A prior local SMTP connectivity/authentication diagnostic is documented in `docs/forgot-password-fix-report.md`, but that diagnostic did not send a message and does not verify production configuration or mailbox receipt.

The Gym Owner and Personal Trainer paths share authentication code and are covered independently in service tests, but live incognito/mobile end-to-end testing against deployed accounts and production SMTP remains outstanding. The public response intentionally does not confirm whether a reset email was sent, to prevent account enumeration. Check server logs by request ID for delivery diagnostics and test with a designated account after deployment.
