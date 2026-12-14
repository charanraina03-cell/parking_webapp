# Parklane Bug Report

**Execution date:** 2026-12-11
Only observed defects are listed as fixed bugs. Missing integrations and untested behavior are listed separately as limitations.

## Fixed defects

| ID | Severity | Module | Reproduction / root cause | Fix | Retest |
|---|---|---|---|---|---|
| QA-01 | High | Production startup/authentication | Start in production without `ADMIN_PASSWORD`, or rely on seeded demo users. Production accepted missing/weak admin configuration and seeded a known demo customer. | Require valid admin email and a 12+ character password in production; stop seeding the demo customer in production; set production session cookies `Secure`. | Automated production configuration test passed; seeded admin login/cookie attributes checked; demo customer login returns 401. |
| QA-02 | Medium | Sign-in UI | Sign in/out controls could both render because a CSS `display:flex` rule overrode the native `hidden` attribute. | Add a hidden-state rule for the auth action group. | Chrome and Edge login/logout smoke checks passed in the prior QA run. |
| QA-03 | Medium | Responsive header | The header actions overflowed narrow viewports after the auth controls were displayed. | Added compact mobile header rules and corrected the hidden controls in QA-02. | Chrome and Edge checked at 390, 768, and 1365 CSS pixels; no horizontal overflow reported in the prior run. |
| QA-04 | Medium | Progressive web app | The manifest, service worker, and icon assets were zero-byte files, preventing reliable install/offline setup. | Added valid manifest metadata, an SVG icon, and a service worker that does not cache API responses. | Static asset HTTP smoke checks and browser worker registration passed in the prior Chrome/Edge run. |
| QA-05 | Medium | Customer registration | The server supported `POST /api/auth/register`, but the UI exposed no way to register. | Added a customer registration form and wired it to the existing endpoint, including success, login transition, and error display. | Chrome created an account, opened the customer dashboard, and displayed the duplicate-email error on a second attempt. API validation tests passed. |
| QA-06 | Medium | Admin slot management | Updating a slot to an already-used slot number could create a conflict; deleting a slot risked removing booking/ticket history. Missing records were not consistently reported. | Reject duplicate slot numbers; return 404 for missing records; protect historical booking/ticket records from destructive slot deletion. | Admin CRUD/history regression test passed, including duplicate slot (409), missing ID (404), and historical data protection. |
| QA-07 | Low | Listing map | Map markers advertised “click to jump” behavior but had no click handler. | Wire markers to scroll to their corresponding visible listing. | Chrome UI check intercepted `scrollIntoView` and confirmed the selected marker triggered navigation. |

## Confirmed unresolved deployment defect

| ID | Severity | Module | Reproduction / result | Required action |
|---|---|---|---|---|
| QA-08 | High | Render deployment | `https://parking-webapp-1.onrender.com/` returns 200, but `/api/auth/me` and `/api/spots` both return 404. The deployed page is not connected to this repository's backend API, so login and live inventory cannot work on Render. | Configure the Render service as a Node Web Service using the repository's root `Dockerfile`, set production environment variables, attach persistent storage as needed, and redeploy. This requires access to the Render service configuration; it cannot be corrected by a local code change alone. |

## Open gaps / release limitations

| ID | Priority | Area | Status and impact |
|---|---|---|---|
| GAP-01 | High for production | Payments | Payment state is simulated; no payment processor or real charge/refund flow is configured. Do not deploy as a real paid service without integration and provider testing. |
| GAP-02 | Medium | Account recovery | Forgot/reset-password and email verification are not implemented. No email delivery provider exists; no insecure reset shortcut was introduced. |
| GAP-03 | Medium for production | Parking inventory | Locations and slots are seeded sample data. They are not live operator inventory. |
| GAP-04 | Medium | ANPR/OCR | External provider is not configured; manual entry fallback is expected. Provider payload mapping is not verified. |
| GAP-05 | Low | Reports | Export is CSV, not XLSX. |
| GAP-06 | Medium | Browser coverage | Firefox was unavailable; complete admin dashboard and customer reservation UI workflows were not exhaustively exercised in a real browser. |
| GAP-07 | Medium | Deployment persistence | Render disk persistence, production environment variables, and redeployment after changing service type were not verified. |

No unresolved Critical defect was observed in the tested local paths. QA-08 is a High-severity deployment blocker; the live Render deployment is not functional for API-backed workflows. The open production limitations also prevent treating the application as ready for real customer payments or live parking operations.
