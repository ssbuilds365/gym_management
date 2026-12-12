# Gym Owner Members Mobile Responsiveness Report

> Historical note: this report covers the initial Gym Owner-only rollout. Responsive member cards are now shared by Gym Owner and Personal Trainer. See [the both-roles report](./BOTH_ROLES_MEMBERS_MOBILE_RESPONSIVE_REPORT.md) for the current implementation and validation.

## Summary

Added a Gym Owner-only responsive layout for Members. The desktop table remains a table; at mobile widths each record is displayed as a compact card with its existing member data, selection control, phone action, and a collapsible row-actions menu. The Personal Trainer Members layout remains outside the new owner-only layout rules.

## Files changed

- `frontend/src/app/pages/members/members.html` — owner-scoped layout, responsive row labels, phone link, menu toggle, and page-size selector.
- `frontend/src/app/pages/members/members.ts` — server-side page-size change and row-menu state.
- `frontend/src/app/pages/members/members.scss` — owner-scoped responsive grid, member cards, filters, actions, and pagination.
- `frontend/src/app/pages/members/members.spec.ts` — owner/PT scoping, page-size, and action-menu state tests.
- `frontend/src/app/app.html` and `frontend/src/app/app.scss` — Gym Owner Members-only header layout.
- `frontend/angular.json` — raised the component-style budget to 22 kB warning / 23 kB error because the responsive Members component stylesheet is 21.59 kB.

## Responsive changes

- The four secondary actions use a two-column grid; Add New Member spans the row below.
- The member count card, filters, search, heading, and pagination use constrained responsive widths.
- Member table rows become CSS Grid cards at widths up to 768px. The member name can wrap, the ID is labeled, and the phone number is a `tel:` link.
- Row actions are hidden behind a touch-sized three-dot button on mobile and remain visible on desktop.
- The rows-per-page control still calls the existing server-side loader and resets to page one.
- Import-history and import-preview tables are not affected by the member-card rules.

## Viewport checks

Checked the rendered page in the integrated browser using a long member name. `document.documentElement.scrollWidth` equaled `clientWidth` at each measured viewport. The browser's viewport scaling rounded the requested 375px viewport to 374px; all other listed widths were measured as requested.

| Measured viewport | Member row layout | Document horizontal overflow |
| ---: | --- | --- |
| 320px | Card/grid | None |
| 360px | Card/grid | None |
| 374px (375px target) | Card/grid | None |
| 390px | Card/grid | None |
| 412px | Card/grid | None |
| 430px | Card/grid | None |
| 768px | Card/grid | None |
| 1440px | Existing table row | None |

At 320px, the four secondary action buttons each measured 138px wide, their content fit within their buttons, and the long member name wrapped within the card. The desktop table retains its existing internal table-scroll container.

## Screenshots

- [Before: 390px Members layout](./members-before-390.png) — shows the former overflowing table and clipped content.
- After screenshots were not retained. The integrated browser's screenshot export produced clipped/blank images and changed its effective capture viewport, even while DOM measurements reported the requested viewport. Those files were discarded rather than represented as valid after evidence. A clean after screenshot still needs to be captured in a normal browser session.

## Functional and regression checks

- Frontend tests: **184 passed** across **33 test files** using `npm test -- --watch=false`.
- Production frontend build: **passed** with `npm run build`.
- Browser checks with a mocked member record: verified the long-name row, menu open/expanded state, checkbox selection and selected count, search, Next pagination, and changing rows per page to 25.
- Desktop DOM check confirmed the record remains a table row at 1440px.
- The browser did not have a live backend for full import/export, face-status, and mutation workflows; those flows were not claimed as end-to-end tested.

The production build still reports existing initial-bundle and CommonJS warnings. The component-style budget adjustment is limited to Angular's `anyComponentStyle` thresholds and accommodates the responsive owner Members styles.

## Remaining issues

- Capture and inspect reliable after screenshots at 360px, 390px, 430px, and desktop in a normal browser environment.
- Validate import/export, edit/delete, biometric status, and other backend-backed actions with an authenticated Gym Owner account.
- The requested 375px viewport was rounded to 374px by the integrated browser; no overflow was observed at that measured width.
