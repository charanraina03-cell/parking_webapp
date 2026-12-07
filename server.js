"use strict";

const http = require("node:http");
const { randomBytes, randomUUID, createHash } = require("node:crypto");
const { access, mkdir, readFile, rename, writeFile } = require("node:fs/promises");
const path = require("node:path");

const spots = [
  {
    id: "spot-1",
    name: "Embarcadero Center Garage",
    address: "Embarcadero · 0.2 mi away",
    price: 8,
    rating: "4.9",
    label: "MOST POPULAR",
    photo: "photo-embarcadero",
    amenities: ["Covered", "EV charging"],
    covered: true,
    ev: true
  },
  {
    id: "spot-2",
    name: "Union Square Valet",
    address: "Union Square · 0.4 mi away",
    price: 12,
    rating: "4.8",
    label: "VALET PARKING",
    photo: "photo-union",
    amenities: ["Valet", "24/7 access"],
    covered: true,
    ev: false
  },
  {
    id: "spot-3",
    name: "SOMA Secure Lot",
    address: "South Beach · 0.6 mi away",
    price: 5,
    rating: "4.7",
    label: "GREAT VALUE",
    photo: "photo-soma",
    amenities: ["Easy access", "24/7 access"],
    covered: false,
    ev: false
  },
  {
    id: "spot-4",
    name: "Ferry Building Parking",
    address: "Financial District · 0.3 mi away",
    price: 9,
    rating: "4.9",
    label: "GREAT LOCATION",
    photo: "photo-ferry",
    amenities: ["Covered", "Accessible"],
    covered: true,
    ev: false
  },
  {
    id: "spot-5",
    name: "North Beach Garage",
    address: "North Beach · 0.8 mi away",
    price: 7,
    rating: "4.6",
    label: "EV FRIENDLY",
    photo: "photo-north",
    amenities: ["EV charging", "Covered"],
    covered: true,
    ev: true
  },
  {
    id: "spot-6",
    name: "Civic Center Parking",
    address: "Civic Center · 0.7 mi away",
    price: 6,
    rating: "4.7",
    label: "EASY ACCESS",
    photo: "photo-civic",
    amenities: ["Accessible", "Easy access"],
    covered: false,
    ev: false
  },
  {
    id: "spot-7",
    name: "Bay Street Garage",
    address: "Rincon Hill · 0.5 mi away",
    price: 10,
    rating: "4.8",
    label: "EV FRIENDLY",
    photo: "photo-bay",
    amenities: ["EV charging", "Covered"],
    covered: true,
    ev: true
  },
  {
    id: "spot-8",
    name: "Rincon Center Lot",
    address: "Rincon Hill · 0.4 mi away",
    price: 6,
    rating: "4.6",
    label: "GREAT VALUE",
    photo: "photo-rincon",
    amenities: ["Easy access", "Accessible"],
    covered: false,
    ev: false
  }
];

const staticFiles = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"]
};

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(JSON.stringify(payload));
}

async function readJsonBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 16 * 1024) {
      const error = new Error("Request body is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || Array.isArray(body) || typeof body !== "object") throw new Error();
    return body;
  } catch {
    const error = new Error("Request body must be a JSON object.");
    error.status = 400;
    throw error;
  }
}

function parseWindow(arrival, departure) {
  const isoTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/;
  if (typeof arrival !== "string" || typeof departure !== "string"
    || !isoTimestamp.test(arrival) || !isoTimestamp.test(departure)) {
    return { error: "Enter arrival and departure as valid date and time values." };
  }
  const start = Date.parse(arrival);
  const end = Date.parse(departure);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return { error: "Enter a valid arrival and departure time." };
  }
  if (start < Date.now() - 60_000) {
    return { error: "Arrival must be in the future." };
  }
  if (end <= start || end - start < 30 * 60_000 || end - start > 7 * 24 * 60 * 60_000) {
    return { error: "Parking duration must be between 30 minutes and 7 days." };
  }
  return { start, end };
}

function tokenHash(token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token)) return null;
  return createHash("sha256").update(token.toLowerCase()).digest("hex");
}

function overlaps(firstStart, firstEnd, secondStart, secondEnd) {
  return Date.parse(firstStart) < Date.parse(secondEnd)
    && Date.parse(secondStart) < Date.parse(firstEnd);
}

function createServer(options = {}) {
  const dataDirectory = path.resolve(options.dataDir || process.env.DATA_DIR || path.join(__dirname, "data"));
  const reservationsFile = path.join(dataDirectory, "reservations.json");
  let reservationQueue = Promise.resolve();

  function withReservationLock(operation) {
    const result = reservationQueue.then(operation, operation);
    reservationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  async function loadReservations() {
    const content = await readFile(reservationsFile, "utf8");
    const reservations = JSON.parse(content);
    if (!Array.isArray(reservations)) throw new Error("Reservation store must contain an array.");
    return reservations;
  }

  async function saveReservations(reservations) {
    const temporaryFile = `${reservationsFile}.${randomUUID()}.tmp`;
    await writeFile(temporaryFile, `${JSON.stringify(reservations, null, 2)}\n`, { flag: "wx" });
    await rename(temporaryFile, reservationsFile);
  }

  const ready = (async () => {
    await mkdir(dataDirectory, { recursive: true });
    try {
      await access(reservationsFile);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await writeFile(reservationsFile, "[]\n", { flag: "wx" });
    }
  })();

  async function handleApi(request, response, url) {
    if (url.pathname === "/api/spots" && request.method === "GET") {
      const arrival = url.searchParams.get("arrival");
      const departure = url.searchParams.get("departure");
      let window;
      if (arrival || departure) {
        if (!arrival || !departure) return sendJson(response, 400, { error: "Arrival and departure are both required." });
        window = parseWindow(arrival, departure);
        if (window.error) return sendJson(response, 400, { error: window.error });
      }
      const reservations = await withReservationLock(loadReservations);
      const inventory = spots.map((spot) => ({
        ...spot,
        available: !window || !reservations.some((reservation) =>
          reservation.status === "active"
          && reservation.spotId === spot.id
          && overlaps(arrival, departure, reservation.arrival, reservation.departure))
      }));
      return sendJson(response, 200, { spots: inventory });
    }

    if (url.pathname === "/api/reservations" && request.method === "GET") {
      const accessToken = url.searchParams.get("accessToken");
      const hash = tokenHash(accessToken);
      if (!hash) return sendJson(response, 400, { error: "A valid booking access token is required." });
      const reservations = await withReservationLock(loadReservations);
      return sendJson(response, 200, {
        reservations: reservations
          .filter((reservation) => reservation.accessTokenHash === hash && reservation.status === "active")
          .map(({ accessTokenHash, normalizedVehicleNumber, ...reservation }) => reservation)
      });
    }

    if (url.pathname === "/api/reservations" && request.method === "POST") {
      const body = await readJsonBody(request);
      const hash = tokenHash(body.accessToken);
      if (!hash) return sendJson(response, 400, { error: "A valid booking access token is required." });
      const spot = spots.find((item) => item.id === body.spotId);
      if (!spot) return sendJson(response, 400, { error: "Choose a valid parking spot." });

      const customerName = typeof body.customerName === "string" ? body.customerName.trim() : "";
      const vehicleNumber = typeof body.vehicleNumber === "string" ? body.vehicleNumber.trim().toUpperCase() : "";
      const normalizedVehicleNumber = vehicleNumber.replace(/[\s-]/g, "");
      if (customerName.length < 2 || customerName.length > 80 || /[\u0000-\u001f\u007f]/.test(customerName)) {
        return sendJson(response, 400, { error: "Name must be between 2 and 80 characters." });
      }
      if (!/^[A-Z0-9 -]{2,20}$/.test(vehicleNumber) || normalizedVehicleNumber.length < 2) {
        return sendJson(response, 400, { error: "Enter a valid vehicle plate." });
      }

      const window = parseWindow(body.arrival, body.departure);
      if (window.error) return sendJson(response, 400, { error: window.error });

      return withReservationLock(async () => {
        const reservations = await loadReservations();
        const conflict = reservations.some((reservation) =>
          reservation.status === "active"
          && overlaps(body.arrival, body.departure, reservation.arrival, reservation.departure)
          && (reservation.spotId === spot.id || reservation.normalizedVehicleNumber === normalizedVehicleNumber));
        if (conflict) return sendJson(response, 409, { error: "This spot or vehicle already has an overlapping reservation. Refresh availability and choose another time or spot." });

        const hours = Math.max(1, Math.ceil((window.end - window.start) / (60 * 60_000)));
        const reservation = {
          id: randomUUID(),
          bookingCode: randomBytes(4).toString("hex").toUpperCase(),
          spotId: spot.id,
          spotName: spot.name,
          customerName,
          vehicleNumber,
          normalizedVehicleNumber,
          arrival: new Date(window.start).toISOString(),
          departure: new Date(window.end).toISOString(),
          hourlyRate: spot.price,
          totalAmount: hours * spot.price,
          status: "active",
          accessTokenHash: hash,
          createdAt: new Date().toISOString()
        };
        await saveReservations([...reservations, reservation]);
        const { accessTokenHash, normalizedVehicleNumber: _normalizedVehicleNumber, ...publicReservation } = reservation;
        return sendJson(response, 201, { reservation: publicReservation });
      });
    }

    const reservationMatch = url.pathname.match(/^\/api\/reservations\/([0-9a-f-]{36})$/i);
    if (reservationMatch && request.method === "DELETE") {
      const body = await readJsonBody(request);
      const hash = tokenHash(body.accessToken);
      if (!hash) return sendJson(response, 400, { error: "A valid booking access token is required." });
      return withReservationLock(async () => {
        const reservations = await loadReservations();
        const reservation = reservations.find((item) => item.id === reservationMatch[1]);
        if (!reservation || reservation.accessTokenHash !== hash) {
          return sendJson(response, 404, { error: "Booking not found." });
        }
        if (reservation.status === "cancelled") {
          return sendJson(response, 409, { error: "This booking has already been cancelled." });
        }
        reservation.status = "cancelled";
        reservation.cancelledAt = new Date().toISOString();
        await saveReservations(reservations);
        return sendJson(response, 200, { reservation: { id: reservation.id, status: reservation.status } });
      });
    }

    return sendJson(response, 404, { error: "API endpoint not found." });
  }

  return http.createServer(async (request, response) => {
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("referrer-policy", "same-origin");
    try {
      await ready;
      const url = new URL(request.url, "http://localhost");
      if (url.pathname.startsWith("/api/")) {
        await handleApi(request, response, url);
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return sendJson(response, 405, { error: "Method not allowed." });
      }
      const file = staticFiles[url.pathname];
      if (!file) return sendJson(response, 404, { error: "Page not found." });
      const content = await readFile(path.join(__dirname, file[0]));
      response.writeHead(200, {
        "content-type": file[1],
        "cache-control": "no-cache",
        "content-length": content.length
      });
      response.end(request.method === "HEAD" ? undefined : content);
    } catch (error) {
      if (error.status) {
        sendJson(response, error.status, { error: error.message });
      } else {
        console.error("Request failed:", error.message);
        sendJson(response, 500, { error: "The request could not be completed." });
      }
    }
  });
}

if (require.main === module) {
  const server = createServer();
  const port = Number(process.env.PORT || 3000);
  server.listen(port, "127.0.0.1", () => {
    console.log(`Parklane demo is available at http://localhost:${port}`);
  });
  server.on("error", (error) => {
    console.error("Unable to start Parklane:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { createServer };
