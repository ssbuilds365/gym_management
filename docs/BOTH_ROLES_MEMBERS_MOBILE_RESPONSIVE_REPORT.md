# Gym Owner and Personal Trainer Members — Mobile Responsiveness

## Summary

Both dashboard routes use the same lazy-loaded `Members` component, template, and component stylesheet. The component now exposes one shared `.responsive-members` scope, so the approved mobile card layout applies to Gym Owner and Personal Trainer without duplicating member UI or data logic.

The Gym Owner Members route remains in the owner shell. Personal Trainer Members remains at `/trainer/members`, behind the existing `personalTrainerGuard` and PT shell. No route, authorization, service, backend, or database changes were made.

## Existing implementation inspected

- Gym Owner loads `Members` through its lazy owner feature host and passes its current business type.
- PT loads the same `Members` component lazily as the guarded `/trainer/members` child route. `PersonalTrainerShell` sets the component business type to `Personal Trainer`.
- Both roles use the existing `MemberService`; the existing authenticated request path and server-side role scoping are unchanged. The component retains its PT-specific `isPersonalTrainerModule()` and business-type branches.
- Owner and PT have separate dashboard shells and headers. Owner’s existing Members-only mobile header styling remains owner-scoped. The PT shell now applies a Members-only mobile header grid while retaining its current profile, avatar, reminder indicator, hamburger, and logout controls.
- The Gym Owner-specific search width remains limited to the owner shell; shared mobile search sizing applies to both roles.
- The member rows were already part of a shared table. No separate PT Members component or duplicate cache was found.

## Shared mobile implementation

- At widths up to 768px, table rows reflow into member cards; desktop retains the original table-row presentation.
- Cards keep all existing row data, labels, selection, avatar, and member actions. Names wrap safely and IDs remain labeled/readable.
- Both roles now get the `tel:` phone action on the shared row; the desktop text styling remains neutral.
- The three-dot control collapses row actions on mobile; selecting it exposes the existing role-specific action buttons. Owner financial details remain owner-only; PT renewal remains PT-only.
- The shared action menu is available on desktop and mobile, uses a fixed-position overlay clamped to the viewport, and repositions on window resize. It switches directly between member rows and closes on document clicks outside the menu/trigger or on window scrolling. Menu actions still run their existing handlers; Delete Permanently still prompts for confirmation.
- Utility actions use a two-column grid; Add New Member spans the row below.
- Search, filters, member summary, selected-count/export heading, and pagination remain within the content width. The existing page-size selector continues to use the server-side list request and resets to page one.
- Import-history/import-preview tables keep their existing separate layout rules.

## Role-specific behavior and data isolation

| Area | Gym Owner | Personal Trainer |
| --- | --- | --- |
| Route and shell | Existing owner Members route and owner shell | Guarded `/trainer/members` route and PT shell |
| Responsive member layout | Shared `.responsive-members` component styles | Same shared `.responsive-members` component styles |
| Row actions | Existing membership history, financial details, edit/delete, QR, and biometric actions | Existing history, renewal, edit/delete, QR, and biometric actions |
| Data and authorization | Existing owner-authenticated member service request | Existing PT-authenticated member service request and PT-specific component branches |

No member data cache was introduced or shared across roles. The component continues to issue its existing requests, and the server-side authentication and role checks remain authoritative. No `trainerId`, `tenantId`, or `businessId` handling was changed.

## Responsive validation

The integrated browser previously measured the shared Members component at these viewport widths using a long member name. The owner route had no document-level horizontal overflow, the member row used grid layout through 768px, and the table row presentation returned at 1440px. The browser rounded a requested 375px viewport to 374px.

| Measured viewport | Member row presentation | Document horizontal overflow |
| ---: | --- | --- |
| 320px | Card/grid | None |
| 360px | Card/grid | None |
| 374px (375px target) | Card/grid | None |
| 390px | Card/grid | None |
| 412px | Card/grid | None |
| 430px | Card/grid | None |
| 768px | Card/grid | None |
| 1440px | Existing table row | None |

The responsive selectors now apply to both routes through the shared component class. The PT role switch is covered by the Members component test, including its shared responsive scope, `tel:` action, and PT renewal-versus-owner financial action distinction. **A separate authenticated PT browser viewport run was not available**: navigating to the guarded route redirected to login because the local auth-profile API was unavailable/CORS-blocked. The table above is a measurement of the shared component on the Owner route, not a claim of live PT-route measurements.

## Screenshots

- [Before: 390px overflowing Members table](./members-before-390.png)
- Reliable after screenshots for both roles could not be saved in the integrated browser. Its screenshot exporter returned clipped/blank images and altered the effective capture viewport. Invalid captures were discarded rather than included as proof. Capture after screenshots in a normal authenticated Gym Owner and PT browser session.
- The prior [Owner-only implementation report](./MEMBERS_MODULE_MOBILE_RESPONSIVE_REPORT.md) is retained as historical documentation and now points to this report.

## Functional and regression tests

- Frontend tests: **186 passed** across **33 test files** using `npm test -- --watch=false`. Shared Members tests cover both role inputs, responsive scope, telephone link, role-specific financial/renewal actions, action-menu toggle/switch, outside-click and scroll dismissal, menu action execution, delete confirmation, viewport bounds, and listener cleanup on destruction.
- Production build: **passed** with `npm run build`.
- Existing Members handlers for add/edit/delete, import, import history, template download, face-ID audit, export, search, filters, selection/bulk operations, pagination, and profile navigation were preserved.
- No authenticated live backend was available for independent PT API/data-isolation checks or end-to-end import/export and mutation testing. No backend tests were run because no backend changes were made.
- The dropdown behavior was verified with Angular component tests for both role inputs, not with authenticated live desktop/touch browser sessions. A live visual/menu interaction pass remains outstanding because the PT route redirects to login when the local auth-profile API is unavailable.

The production build continues to report the existing initial-bundle and CommonJS warnings. The component-style budget is set to 22 kB warning / 23 kB error to accommodate the responsive Members styles.

## Remaining verification

1. Capture clean after screenshots at 360px, 390px, 430px, and desktop for both authenticated roles.
2. Verify PT filtering, pagination, imports/exports, and member mutations against a live authenticated PT account.
3. Recheck the requested 375px viewport in a browser that can set and capture that exact CSS viewport; the integrated browser rounded it to 374px.
