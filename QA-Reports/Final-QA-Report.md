# Parklane Final QA Report

**Execution date:** 2026-12-11
**Overall result:** Core local API workflows pass; several defects were fixed and retested. **Conditional for demo use; not cleared for production parking/payment operations.**

## Application overview

Parklane is a single-origin parking-management web application with a plain JavaScript frontend, Node.js HTTP API, and SQLite persistence. It includes customer registration/sign-in, parking search, reservations, customer/admin dashboards, slot/location/customer management, entry/exit ticketing, and a PWA shell. Inventory is sample data.

## Work performed

- Reviewed frontend/backend structure, API routes, SQLite schema/seed behavior, and existing tests.
- Fixed production admin configuration and demo-customer seeding behavior; hardened production session cookies.
- Added the missing customer registration UI using the existing server endpoint.
- Fixed hidden authentication controls and responsive header behavior, repaired zero-byte PWA assets, guarded slot/history management, and wired map markers to their listings.
- Rewrote stale setup and feature documentation in the project README.
- Added QA plan, bug/API/automation/final reports, and a test-case workbook.

## Verification results

| Verification | Result |
|---|---|
| `npm test` | PASS — 8/8 |
| `node --check` for server, database, app, and service worker | PASS |
| Local static app/PWA/API GET smoke checks | PASS — expected assets and inventory/pricing routes returned 200; unauthenticated auth check returned 401 |
| Live local Chrome UI smoke | PASS — registration form visibility, listing search/sort, map navigation, booking modal and 24 hourly slots |
| Chrome responsive widths 390/768/1365 px | PASS — no horizontal overflow |
| Isolated customer registration and duplicate-email workflow | PASS — from the earlier isolated browser run |
| Chrome/Edge auth, PWA, and responsive smoke checks (prior QA run) | PASS |
| Local 35-request response-time sample | Recorded; not a load test |
| Firefox | NOT RUN — not installed |
| Current Render deployment | FAIL — homepage returned 200, `/api/auth/me` and `/api/spots` returned 404 |

## Release assessment

The core local API flows for authentication, inventory, bookings, admin validation, and gate tickets passed in isolated test databases. Local browser smoke checks also passed. However, the current Render deployment serves the frontend without the required API; customer login and live inventory therefore fail there. This is a High-severity deployment blocker, documented as QA-08. Do not interpret local success as a full security certification or complete end-to-end release sign-off.

Before Render can work, configure it as a Node Web Service using the root `Dockerfile`, set production environment variables, configure persistent storage as needed, and redeploy. Before real-world parking/payment operations, replace sample inventory with operator-managed data, integrate and test a payment provider if charging users, and establish recovery/email, privacy, monitoring, and backup processes. ANPR requires a configured provider. Account recovery is not available.

## Remaining test gaps

- No full cross-browser matrix: Firefox unavailable.
- No exhaustive UI automation for customer booking/cancellation, all admin tabs, report downloads, or camera permissions.
- No provider-backed payment, email, or ANPR tests; Render API failure was observed but no service configuration changes were made.
- Security checks were scoped and non-destructive; not a penetration test.
- Performance results are local sequential samples only.

## Deliverables

- [Test Plan](./Test-Plan.md)
- [Test Cases](./Test-Cases.xlsx)
- [Bug Report](./Bug-Report.md)
- [API Test Report](./API-Test-Report.md)
- [Automation Test Report](./Automation-Test-Report.md)
