# Forgot Password Investigation and Fix

## Findings

The confirmed application defect was in `POST /api/auth/forgot-password`: its error handler returned HTTP 200 with `success: true` even when SMTP setup, reset URL validation, or email delivery failed. The Angular form therefore displayed its normal generic success message while no reset email had been accepted. The SMTP error was reduced to a generic server log code, without a request correlation ID or transport-stage diagnostics.

The local configuration loader reads `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, and `FRONTEND_URL`. Presence was checked without printing values. Local SMTP is configured for Gmail on port 587, and the safe SMTP verification command successfully authenticated. This verifies local connectivity/authentication only; it does not prove a message reached an inbox or establish the status of Render's environment.

Gym Owner and Personal Trainer accounts share the `Owner` authentication model. Its email field is unique; both account types therefore resolve through the same collection. The reset lookup also fails closed if legacy data contains more than one active match. Reset tokens bind to both `ownerId` and `tenantId`, so a token cannot reset another account. No separate trainer account model is used by this authentication flow.

## Changes made

- Forgot-password errors now return HTTP 503 with `success: false`, a safe message, and a generated request ID. Unknown addresses retain the same generic 200 response used to reduce account enumeration.
- Added structured, correlated diagnostics for account lookup, token generation, SMTP transport setup, send attempt, acceptance, and message ID. SMTP error logs include only a classified category, safe error name/code, and SMTP response code—not server response text, account email, credentials, or reset tokens.
- Ambiguous active email matches are rejected without sending mail or creating a reset token.
- SMTP success now requires Nodemailer to report the requested recipient as accepted. Failed delivery invalidates the generated reset token; cleanup failures are logged without exposing details.
- SMTP port 587 uses `secure: false` and `requireTLS: true`; port 465 uses `secure: true`.
- Added `npm run diagnose:forgot-password-smtp`, which checks connection/authentication without sending an email and reports only safe diagnostic details.
- Added tests for separate Owner-model lookups representing both account types, SMTP recipient acceptance/rejection, diagnostics, and frontend behavior on delivery failure.

## Existing reset protections and routes verified

- Reset requests, token validation, and password reset use `/api/auth/forgot-password`, `/api/auth/validate-reset-token`, and `/api/auth/reset-password`.
- Tokens are cryptographically random, stored as SHA-256 hashes, expire after 15 minutes, are consumed once, and are invalidated after reset. Reset also revokes the owner's active sessions.
- Email content includes HTML and plain-text versions.
- The reset URL is constructed from `FRONTEND_URL`; production requires HTTPS. The Angular `/reset-password` route exists, the Vercel rewrite serves the SPA route, and the local configured frontend origin matches the production frontend configuration.
- No SMTP credentials or reset tokens were added to source control or logs.

## Validation

- Backend full suite: **233 passed, 0 failed**; focused password-reset suite: **12 passed, 0 failed**.
- Frontend full suite: **174 passed**.
- Local safe Gmail SMTP connection/authentication diagnostic: **passed**.
- Backend syntax checks and `git diff --check`: **passed**.

The tests use mocks for delivery and account/reset data; no real recipient email was sent, and no live account password was changed.

## Render checklist

Verify these variable **names** are set in the backend service environment. Do not copy secret values into logs, source control, or support requests:

- `MONGODB_URI`
- `NODE_ENV`
- `FRONTEND_URL`
- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_USER`
- `SMTP_PASS`
- `EMAIL_FROM`

`FRONTEND_URL` is required in production and must use HTTPS. The implementation uses port 587 with STARTTLS (`secure: false`) or port 465 with implicit TLS (`secure: true`).

## Remaining verification

Render's environment and runtime logs were not accessible from this workspace, so their variable presence and SMTP behavior are **not verified**. No real reset email was sent, so inbox/spam delivery and the complete production reset flow remain unverified. After deployment, run `npm run diagnose:forgot-password-smtp` in the backend runtime, then test a reset using a designated test account and verify the corresponding request ID in Render logs. A successful SMTP diagnostic confirms connection/authentication, not final mailbox delivery.
