# Parklane QA Test Plan

**Execution date:** 2026-12-11
**Application:** Parklane parking-management web application
**Environment:** Local Node.js 24.13.0, built-in SQLite, automated tests using isolated temporary databases, live local app on `localhost:3000`, read-only check of the Render deployment

## Objective

Verify the existing application end to end where the local environment permits, correct defects found during testing, and record any feature or environment gaps without treating untested behavior as passing.

## Architecture reviewed

- Frontend: static HTML, CSS, and browser JavaScript served by `server.js`.
- Backend: Node.js HTTP server with same-origin JSON routes.
- Persistence: SQLite through Node's built-in `node:sqlite`; the server seeds sample parking inventory.
- Tests: Node's built-in `node:test` integration tests in `tests/server.test.js`.
- PWA: web manifest, service worker, and SVG icon.

## Scope and strategy

| Area | Test approach |
|---|---|
| Startup and static assets | HTTP smoke checks for app shell, scripts, styles, manifest, worker, and icon |
| Authentication | API integration tests for registration, login, role enforcement, session/logout, production setup; Chrome UI checks for customer registration and duplicate-email feedback |
| Parking inventory | API tests for availability/time slots; Chrome UI checks for listing count, text search, sorting, and map-marker navigation |
| Reservations and gate operations | Isolated SQLite API tests for booking, overlap prevention, payment-state update, cancellation, entry ticket, exit, and slot release |
| Administration | API tests for protected overview and location/slot/customer operations; browser dashboard details are not fully covered |
| UI/responsiveness | Chrome and Edge smoke checks at 390, 768, and 1365 CSS pixels; repeat Chrome pass also opened registration and booking forms and checked listing interactions |
| Security | Safe, scoped checks of role authorization, production cookie/config behavior, validation, and source-level output escaping; no destructive or external testing |
| Performance | 35 sequential local requests each to `/`, `/api/spots`, and `/api/pricing`; not a load or concurrency benchmark |

## Test environment and safety

- All API integration tests create and remove temporary SQLite databases. No production or user database was used.
- The repeat browser UI smoke test used the running local app and a disposable Chrome profile; it performed read-only interactions and did not submit a booking or change account data.
- The current Render page was checked with GET requests only. Its API routes returned 404.
- The application was not connected to a live payment provider, email provider, or ANPR service.
- Chrome and Edge were available. Firefox was not installed.

## Entry and exit criteria

Entry: local application starts, isolated database is available, and test tools are installed.
Exit: focused regression suite passes; fixes are retested; known gaps and unverified areas are listed in the final report.

## Results summary

- `npm test`: 8 passed, 0 failed.
- JavaScript syntax checks: passed for `app.js`, `server.js`, `db.js`, and `service-worker.js`.
- Static HTTP smoke checks and local Chrome checks: passed for tested scenarios.
- Render public page returned 200, while `/api/auth/me` and `/api/spots` returned 404; this is a confirmed deployment blocker.
- Cross-browser: Chrome and Edge smoke-tested; Firefox unavailable.
- Release acceptance is conditional: payment processing, password recovery, production integrations, and some browser/admin UI workflows remain unimplemented or unverified.

Detailed scenarios are in [Test-Cases.xlsx](./Test-Cases.xlsx); observed issues are in [Bug-Report.md](./Bug-Report.md).
