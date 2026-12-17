# Member Card Action Menu Reorganization Report

## Implementation

The shared Members component now keeps **Renew Plan** visible outside the three-dot menu for both account types. The existing Personal Trainer renewal handler and API flow remain in use. Gym Owner requests are handed to the existing Dashboard Membership Expiry renewal dialog, which continues to use the current membership-plan assignment workflow.

Face biometric status and its registration actions are now in the member action menu. Registration and update still use the existing enrollment flow; retry-status and remove-face actions remain available there as well. The standalone biometric table column was removed, so biometric status is not rendered directly on the mobile card. Owner-only Financial Details remains available in the menu.

## Files changed

- `frontend/src/app/pages/members/members.html`
- `frontend/src/app/pages/members/members.scss`
- `frontend/src/app/pages/members/members.ts`
- `frontend/src/app/pages/members/members.spec.ts`
- `frontend/src/app/pages/members/members-biometric.spec.ts`
- `frontend/src/app/pages/membership-expiry/membership-expiry.ts`
- `frontend/src/app/pages/membership-expiry/membership-expiry.spec.ts`
- `frontend/src/app/lazy-owner-feature.ts`
- `frontend/src/app/app.html`
- `frontend/src/app/app.ts`
- `frontend/src/app/app.spec.ts`

No backend or biometric APIs were changed.

## Verification

- Focused frontend tests: **48 passed across 4 test files**. Coverage includes Owner/PT renewal placement and handlers, menu-contained biometric status/actions, the Owner renewal request handoff, and the existing membership renewal workflow.
- Production Angular build: **passed**. The build reports an initial bundle of 505.18 kB, 5.18 kB over the configured 500 kB budget, plus existing CommonJS dependency warnings.
- `git diff --check`: **passed**.
- Member deletion, payment, and backend behavior were not changed.

## Responsive screenshots and desktop validation

No viewport screenshots were captured. The local development app could not render for visual testing: Angular Router stops at startup with `NG04014` because the existing `trainer/dashboard` child route in `frontend/src/app/app.routes.ts` has no component, redirect, or child configuration. This also prevented authenticated Owner/PT browser testing.

The requested 320, 360, 375, 390, 412, and 430 px layouts and desktop visual regression are therefore **not confirmed in a browser**. Component tests verify the shared markup and both role-specific actions, but they do not replace viewport screenshot validation.
