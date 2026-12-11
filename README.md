# Parklane

Parklane is a local parking-search and reservation demo built with the project's existing plain HTML, CSS, and JavaScript frontend and a small Node.js HTTP server. The server serves the page and provides a same-origin API for sample parking listings and saved reservations.

> **Demo limitations:** The San Francisco listings are sample inventory, not live parking facilities. Reservations are saved to a local JSON file; there is no production database, account system, payment processing, or operator check-in. Do not enter sensitive personal information or use this as a public booking service.

## Requirements

- Node.js 22.9.0 or newer
- npm
- A modern browser

There are no third-party runtime or build dependencies.

## Run locally

From the project directory in PowerShell:

```powershell
Copy-Item .env.example .env
npm start
```

Open [http://localhost:3000](http://localhost:3000). Change `PORT` in `.env` if the default port is busy. `DATA_DIR` controls where the server stores `reservations.json`; the default is `./data`. The server creates this directory and the empty reservation file on first start. The `data/` directory is ignored by Git.

## Deploy to Render

Deploy this repository as a **Web Service** using the root `Dockerfile`, not as a Static Site. The frontend and authentication API must share the same origin. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in the Render environment before the first start; these values create the initial administrator when the database is empty. Configure `DATA_DIR` on a persistent disk if administrator accounts and application data must survive service restarts.

Run the backend/API tests with:

```powershell
npm test
```

## What works

- Search the sample parking inventory by text, covered parking, EV charging, and maximum hourly price.
- Filter availability for a selected arrival and departure time.
- Sort the visible listings by price.
- Save favorite listings in the current browser.
- Create reservations through the server API, with server-side validation, hourly fee calculation, and checks for overlapping bookings on the same spot or for the same vehicle.
- View and cancel reservations from the same browser using a random browser-held access token. The server stores only a hash of this token.
- Persist active and cancelled reservation records to a local JSON file.
- Use the responsive search, listing, map-preview, booking, and reservation views on smaller screens.

## API

- `GET /api/spots` — return the sample inventory.
- `GET /api/spots?arrival=<ISO timestamp>&departure=<ISO timestamp>` — return time-window availability.
- `POST /api/reservations` — create a reservation. The JSON body includes `spotId`, `customerName`, `vehicleNumber`, ISO `arrival` and `departure` timestamps, and a 64-character hexadecimal `accessToken`.
- `GET /api/reservations?accessToken=<token>` — list active reservations associated with the browser-held token.
- `DELETE /api/reservations/:id` — cancel a reservation when the JSON body contains its matching `accessToken`.

The API is intentionally same-origin and the development server binds to loopback. The token is a local-demo ownership mechanism, not a replacement for production authentication or authorization.

## Configuration and production gaps

`.env.example` documents the supported `PORT` and `DATA_DIR` settings. There are no external service credentials to configure.

Before any public or production deployment, replace the sample inventory with operator-managed data and move reservations to a transactional database. Add secure account authentication, authorization, privacy/retention policies, operational monitoring and backups, rate limiting, payment-provider integration if required, and deployment-specific HTTPS and network configuration. The current local JSON store and browser-held token are for development and demonstration only.
