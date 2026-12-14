# Parklane Automation Test Report

**Execution date:** 2026-12-11

## Automated test suite

Command:

```powershell
npm test
```

Runner: Node's built-in `node:test`. The suite starts the server on an ephemeral localhost port, creates temporary SQLite data directories, and removes them after each run.

| Coverage | Result |
|---|---|
| App/PWA assets, inventory, and hourly slots | PASS |
| Admin login, role authorization, and logout | PASS |
| Customer registration, duplicate/invalid inputs, profile update, and admin-route restriction | PASS |
| Admin location/slot/customer validation and historical-data protection | PASS |
| Production admin configuration and secure session-cookie attributes | PASS |
| Booking, overlap prevention, payment-state update, and cancellation | PASS |
| Concurrent reservation serialization | PASS |
| Vehicle entry, ticket issuance, exit fee, and slot release | PASS |

**Result:** 8 passed, 0 failed.

## Browser checks

No Playwright/Selenium dependency or repeatable browser E2E harness is configured in the project. During this QA run, a disposable headless Chrome session was driven locally through Chrome DevTools Protocol to verify:

- Public listing load and customer registration form visibility.
- Successful registration, customer dashboard transition, and duplicate-email feedback.
- Text filtering and price sorting.
- Map-marker-to-listing navigation.

The repeat local-app smoke also opened the registration form, filtered listings by a listing name, checked ascending price sort, clicked a map marker, opened the booking modal and loaded 24 hourly chips, and measured horizontal overflow at 390, 768, and 1365 CSS pixels (none observed). The prior QA run verified customer/admin login/logout, PWA worker registration, hidden auth controls, and responsive layout in Chrome and Edge at those widths. These browser smoke checks were executed but are not committed as a repeatable UI automation suite.

Read-only checks of the live Render deployment returned HTTP 200 for `/`, but HTTP 404 for `/api/auth/me` and `/api/spots`. The deployed page is therefore not passing API-backed user workflows.

## Limitations

- Firefox was not installed and was not tested.
- Browser-level booking/cancellation, full customer dashboard, all admin tabs, report download, and camera permission workflows were not exhaustively automated.
- Payment/provider behavior is simulated or unavailable.
- The integrated browser bridge timed out; local Chrome DevTools Protocol checks were used instead.
- A local test assertion for a favorite button retained a detached DOM reference after the UI re-rendered; that assertion did not establish a product defect and the favorite behavior is not marked as passed in this report.

## Recommendation

Add a maintained Playwright suite when repeatable browser automation is required, covering the registration, booking/cancellation, dashboard CRUD/report flows, accessibility, and responsive breakpoints. Keep external integrations mocked or sandboxed and use a disposable database.
