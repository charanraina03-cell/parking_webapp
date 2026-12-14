# Parklane API Test Report

**Execution date:** 2026-12-11
**Environment:** Node.js 24.13.0, local server, isolated SQLite databases
**Runner:** `npm test` (`node --test`)

## Executed integration coverage

| API area | Checks performed | Result |
|---|---|---|
| Static app/PWA | `GET /`, manifest, service worker, SVG icon; content types and key payload fields | PASS |
| Inventory | `GET /api/spots` and time-window availability; expected seeded inventory and slot details | PASS |
| Timeslots | `GET /api/spots/:id/timeslots`; verifies hourly slots are returned | PASS |
| Authentication | Invalid and valid admin login, customer registration, duplicate/invalid registration, profile update, logout, role-specific portal enforcement | PASS |
| Authorization | Customer access to admin overview rejected with 403; unauthenticated/invalid sessions rejected | PASS |
| Production configuration | Missing admin password prevents production initialization; configured admin receives `HttpOnly` and `Secure` cookie; demo customer is not seeded | PASS |
| Reservations | Creation, fee calculation, booking code, duplicate overlapping slot/vehicle rejection, payment-state transition, cancellation | PASS |
| Concurrency | Two concurrent reservations for the same slot yield one creation and one conflict | PASS |
| Administration | Locations and slots create/update/delete; duplicate slot conflict; invalid/missing customer and slot/location IDs; historical booking data retained | PASS |
| Gate operations | Scanner fallback status, manual entry, duplicate active vehicle rejection, ticket issuance, exit calculation, slot release | PASS |

**Suite result:** 8 tests passed, 0 failed, 0 skipped.

## HTTP smoke checks

The local server returned successful responses for `/`, `/app.js`, `/styles.css`, `/manifest.webmanifest`, `/service-worker.js`, `/icons/icon.svg`, and `/api/spots`. An unauthenticated `GET /api/auth/me` returned 401 as expected.

## Live Render endpoint check

Read-only GET requests to the current deployment returned:

| URL path | Result |
|---|---|
| `/` | HTTP 200, HTML |
| `/api/auth/me` | HTTP 404 |
| `/api/spots` | HTTP 404 |

This confirms the deployed frontend is not currently backed by the application's API. Authenticated workflows cannot pass on this Render deployment until its service type/configuration is corrected and redeployed.

## Not covered or not verified

- This was not an exhaustive method-by-method fuzz test of every route or every invalid payload.
- Browser UI automation does not cover every API action; see [Automation-Test-Report.md](./Automation-Test-Report.md).
- No live payment, email, or OCR/ANPR service was available. Render was reachable, but its API routes were missing as described above.
- SQL-injection resistance was not established by adversarial payload testing; source uses SQLite prepared statements for data operations, but this report is not a full security audit.
- XSS was not subjected to an active exploit campaign. Relevant user-controlled content is escaped in the inspected UI templates; broader sink coverage remains outside this run.

## Performance sample

Thirty-five sequential requests were measured per endpoint on localhost; response bodies were consumed. Results:

| Endpoint | Median | P95 | Maximum |
|---|---:|---:|---:|
| `/` | 4.09 ms | 11.31 ms | 137.98 ms |
| `/api/spots` | 3.92 ms | 6.55 ms | 6.63 ms |
| `/api/pricing` | 1.71 ms | 3.23 ms | 4.72 ms |

These are a small local smoke sample, not a concurrency, production, or end-to-end page performance benchmark.
