# Performance Audit

## Findings addressed

- Gym dashboard requests now have a 12-second timeout and retain section-level error handling.
- Gym sidebar navigation now updates the Angular URL instead of only changing local component state.
- Gym direct URLs update the selected shell menu consistently.
- Personal Trainer dashboard financial, summary, session, and birthday requests use shared in-memory observables to deduplicate repeated subscriptions.
- Obsolete dashboard subscriptions are canceled on component teardown or a subsequent request.
- Personal Trainer expiring-plan renewal no longer mutates `window.location.hash`.
- MongoDB now uses bounded connection pooling and server/socket timeout settings.
- Existing tenant filters, dashboard calculations, and lazy Personal Trainer routes remain unchanged.

## Remaining optimization opportunities

- Convert gym feature components to `loadComponent()` routes inside a dedicated gym shell instead of the current shell/template split.
- Add route-level data preloading and a shared invalidation service for mutation-driven dashboard cache refreshes.
- Add measured Lighthouse and Chrome DevTools baselines for login, navigation, and API timings.
- Audit remaining large-table mobile rendering and reduce eager third-party imports.
