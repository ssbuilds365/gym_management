# Performance Before and After

## Validation environment

- Frontend: Angular build and Vitest tests run locally.
- Backend: Node test runner run locally.
- Production authentication and Atlas access: **not available**.
- Live Vercel/Render latency: **not measured**.
- MongoDB Atlas query plans: **not measured**.

## Baseline from existing repository evidence

| Metric | Baseline |
|---|---|
| Initial Angular bundle | 533.77 kB raw / 129.46 kB estimated transfer |
| Member list initialization | Member + plan requests, then up to 10 biometric requests for a 10-row page |
| PT payment eligibility | GET endpoint with one package-level upsert per package |
| Pending/PT dashboard read | Could synchronize the complete monthly ledger during ordinary reads |
| Backend readiness | Waited for MongoDB, attendance reconciliation, and ONNX initialization |
| PDF imports | Static imports in several feature components |
| Frontend tests | 141 existing tests passing in prior evidence |
| Backend tests | 188 existing tests passing in prior evidence |

## Final local verification

| Check | Result |
|---|---|
| Angular production build | Passed |
| Initial chunk | 534.19 kB raw; 129.56 kB estimated transfer |
| Initial-bundle warning | Still exceeded by 34.19 kB |
| Largest lazy `jspdf` chunk | 411.89 kB raw and now loaded dynamically |
| Frontend tests | 24 files, 141 tests passed |
| Targeted auth/Pending/Members tests | 3 files, 16 tests passed |
| Backend tests | 188 tests passed |
| Backend syntax checks | Payment, biometric, PT controller, and server passed |

## Request improvement

| Path | Before | After |
|---|---|---|
| Members current page | One member call plus one biometric call per member | One member call plus one bounded batch biometric call |
| PT shared payment eligibility GET | Read plus package-level writes | Read-only |
| PT dashboard financial read | Could synchronize monthly dues | Read-only |
| PT pending read | Could synchronize monthly dues | Read-only with `sync=false` default for ordinary UI loads |
| Profile navigation | In-flight reuse plus repeated refetches | In-flight reuse plus 30-second success cache and 12-second timeout |
| API availability | Waits for ONNX before listen | API listens first; ONNX initializes afterward |
| PDF actions | Optional library present in feature startup | Dynamically imported on PDF use |

## Measurements not claimed

No claim is made for:

- Login-to-dashboard p50/p95
- API p50/p95
- MongoDB execution time
- Render cold/warm start duration
- Vercel proxy latency
- Authenticated business regression timing
- Real production transfer size

These require authenticated browser, production endpoint, Atlas explain/profiler, and hosting telemetry access.

