# Parklane

Parklane is a full-stack parking-management demo. The frontend is plain HTML, CSS, and JavaScript; the backend is a Node.js HTTP server with a SQLite database (`node:sqlite`). The application includes customer and administrator sign-in, parking search, reservations, an operator dashboard, and gate-entry/exit workflows.

Parking locations and inventory are seeded sample data, not live facilities. Payment status is simulated; there is no payment processor, email service, or password-reset flow. Do not use this demo to handle real payments or sensitive customer information.

## Requirements

- Node.js 22.9.0 or newer
- npm
- A modern browser

The application has no third-party runtime dependencies. Node may print an experimental warning for its built-in SQLite module.

## Run locally

In PowerShell, from the project directory:

```powershell
if (-not (Test-Path .env)) {
  Copy-Item .env.example .env
}
npm start
```

Open [http://localhost:3000](http://localhost:3000). Set `PORT` to change the listening port. `DATA_DIR` selects the directory for `parklane.db`; its default is `./data`. The database is initialized and seeded when the server starts.

For a fresh local demo database, the seeded administrator is `admin@parklane.local` with password `Admin@1234`. This known development credential is not suitable for deployment. On first production initialization, configure a valid `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` of at least 12 characters. Those environment values seed the administrator only when the database has no users; they do not reset an existing administrator's password. There is no self-service password-reset workflow.

## Tests

Run the isolated API/database integration suite:

```powershell
npm test
```

The tests use temporary directories and do not alter the application's `data/` database.

## Features

- Customer registration, sign-in, profile updates, and logout.
- Parking-slot search by text, location, vehicle type, availability, covered parking, EV charging, and maximum price; sorting and favorites.
- Time-window availability and hourly slot selection.
- Reservation creation, overlap checks, payment-status simulation, and cancellation.
- Customer dashboard with booking history.
- Administrator dashboard and management of locations, slots, customers, pricing, bookings, transactions, and reports.
- Gate entry and exit processing, ticket history, and fee calculation. Camera/OCR scanning requires an external provider and otherwise falls back to manual entry.
- Installable PWA shell with a service worker. API requests are excluded from offline caching.

## API overview

- Authentication: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `PATCH /api/auth/profile`.
- Inventory: `GET /api/locations`, `GET /api/pricing`, `GET /api/spots`, `GET /api/spots/:id/timeslots`.
- Reservations: `GET` and `POST /api/bookings` (also exposed through the `/api/reservations` compatibility routes), `POST /api/bookings/:id/pay`, and `DELETE /api/bookings/:id`.
- Administration: `/api/admin/overview`, `/locations`, `/slots`, `/customers`, `/bookings`, `/pricing`, `/transactions`, `/reports`, `/scanner`, `/entries`, and `/exits` (administrator session required).

Authenticated routes use the session cookie or a bearer token. Admin endpoints enforce the administrator role; customer accounts cannot access them.

## Deployment to Render

Deploy this repository as a **Web Service** using the root `Dockerfile`, not as a Static Site. The frontend and API must be served from the same origin. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` before the first deployment, and attach a persistent disk for `DATA_DIR` if data must survive instance replacement. Use a unique production password; never publish it in source control or chat.

## Known limitations

- Seeded locations and availability are illustrative sample inventory.
- Payment routes update application payment state only; no real charge is made.
- Password recovery/email verification and account self-service password changes are not implemented.
- OCR/ANPR requires a configured provider and payload adapter; manual plate entry remains available.
- Reports export as CSV, not XLSX.
- Browser UI automation and Firefox coverage are not part of `npm test`; see `QA-Reports/` for the latest test scope and limitations.
