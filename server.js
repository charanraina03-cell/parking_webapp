"use strict";

const http = require("node:http");
const { randomBytes, randomUUID } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const {
  initDatabase,
  hashPassword,
  verifyPassword,
  hashToken,
  normalizePlate,
  runInTransaction
} = require("./db");

const staticFiles = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json; charset=utf-8"],
  "/service-worker.js": ["service-worker.js", "text/javascript; charset=utf-8"],
  "/icons/icon.svg": ["icons/icon.svg", "image/svg+xml"]
};

const VALID_VEHICLE_TYPES = new Set(["car", "suv", "ev", "bike"]);
const VALID_SLOT_VEHICLE_TYPES = new Set(["any", "car", "suv", "ev", "bike"]);
const VALID_SLOT_STATUSES = new Set(["available", "occupied", "reserved", "maintenance"]);
const VALID_SCAN_METHODS = new Set(["camera_anpr", "manual", "hardware_scanner"]);
const VALID_PAYMENT_METHODS = new Set(["online", "upi", "card", "cash"]);

function sendJson(response, status, payload, extraHeaders = {}) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...extraHeaders
  });
  response.end(JSON.stringify(payload));
}

async function readJsonBody(request, maxBytes = 64 * 1024) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maxBytes) {
      const error = new Error("Request body is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    const body = JSON.parse(raw);
    if (!body || Array.isArray(body) || typeof body !== "object") throw new Error();
    return body;
  } catch {
    const error = new Error("Request body must be a JSON object.");
    error.status = 400;
    throw error;
  }
}

function parseWindow(arrival, departure, { allowPastStart = false } = {}) {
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
  if (!allowPastStart && start < Date.now() - 60_000) {
    return { error: "Arrival must be in the future." };
  }
  if (end <= start || end - start < 30 * 60_000 || end - start > 7 * 24 * 60 * 60_000) {
    return { error: "Parking duration must be between 30 minutes and 7 days." };
  }
  return { start, end };
}

function accessTokenHash(token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token)) return null;
  return hashToken(token.toLowerCase());
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (typeof cookieHeader !== "string") return cookies;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function extractSessionToken(request) {
  const auth = request.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(request.headers.cookie);
  return cookies.parklane_session || null;
}

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone || "",
    role: row.role,
    vehicleNumber: row.vehicle_number || "",
    vehicleType: row.vehicle_type || "car",
    status: row.status,
    createdAt: row.created_at
  };
}

function sanitizeBooking(row) {
  return {
    id: row.id,
    bookingCode: row.booking_code,
    userId: row.user_id,
    slotId: row.slot_id,
    locationId: row.location_id,
    spotName: row.spot_name,
    slotNumber: row.slot_number,
    customerName: row.customer_name,
    vehicleNumber: row.vehicle_number,
    vehicleType: row.vehicle_type,
    arrival: row.arrival,
    departure: row.departure,
    hourlyRate: row.hourly_rate,
    totalAmount: row.total_amount,
    paymentStatus: row.payment_status,
    status: row.status,
    createdAt: row.created_at,
    cancelledAt: row.cancelled_at || null
  };
}

function sanitizeTicket(row) {
  return {
    id: row.id,
    ticketCode: row.ticket_code,
    bookingId: row.booking_id,
    slotId: row.slot_id,
    slotNumber: row.slot_number,
    spotName: row.spot_name,
    vehicleNumber: row.vehicle_number,
    vehicleType: row.vehicle_type,
    scanMethod: row.scan_method,
    entryTime: row.entry_time,
    exitTime: row.exit_time,
    durationMinutes: row.duration_minutes,
    feeAmount: row.fee_amount,
    paymentStatus: row.payment_status,
    status: row.status,
    createdAt: row.created_at
  };
}

function validPlate(plate) {
  const normalized = normalizePlate(plate);
  return /^[A-Z0-9 -]{2,20}$/.test(String(plate || "").trim().toUpperCase()) && normalized.length >= 2;
}

function validEmail(email) {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function createServer(options = {}) {
  if (process.env.NODE_ENV === "production") {
    const adminEmail = (process.env.ADMIN_EMAIL || "admin@parklane.local").trim();
    if (typeof process.env.ADMIN_PASSWORD !== "string" || process.env.ADMIN_PASSWORD.length < 12) {
      throw new Error("Set ADMIN_PASSWORD to a unique password with at least 12 characters in production.");
    }
    if (!validEmail(adminEmail)) {
      throw new Error("Set ADMIN_EMAIL to a valid address in production.");
    }
  }

  const dataDirectory = path.resolve(options.dataDir || process.env.DATA_DIR || path.join(__dirname, "data"));
  const db = initDatabase(dataDirectory);

  function getAuthenticatedUser(request) {
    const token = extractSessionToken(request);
    if (!token) return null;
    const hashed = hashToken(token);
    const nowIso = new Date().toISOString();
    const session = db.prepare(`
      SELECT s.token_hash, s.expires_at, u.*
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'
    `).get(hashed, nowIso);
    if (!session) return null;
    return { user: sanitizeUser(session), tokenHash: hashed };
  }

  function requireAuth(request, response) {
    const auth = getAuthenticatedUser(request);
    if (!auth) {
      sendJson(response, 401, { error: "Authentication required. Please log in." });
      return null;
    }
    return auth;
  }

  function requireAdmin(request, response) {
    const auth = requireAuth(request, response);
    if (!auth) return null;
    if (auth.user.role !== "admin") {
      sendJson(response, 403, { error: "Administrator access required." });
      return null;
    }
    return auth;
  }

  function createSession(user) {
    const token = randomBytes(32).toString("hex");
    const hashed = hashToken(token);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60_000).toISOString();
    db.prepare(
      "INSERT INTO sessions (token_hash, user_id, role, expires_at, created_at) VALUES (?, ?, ?, ?, ?)"
    ).run(hashed, user.id, user.role, expiresAt, now.toISOString());
    const secureCookie = process.env.NODE_ENV === "production" ? "; Secure" : "";
    return {
      token,
      cookie: `parklane_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 24 * 3600}${secureCookie}`
    };
  }

  function computeSlotView(slot, arrivalIso, departureIso) {
    let amenities = [];
    try {
      amenities = JSON.parse(slot.amenities_json || "[]");
    } catch {
      amenities = [];
    }

    const activeTicket = db.prepare(
      "SELECT id, vehicle_number, entry_time FROM vehicle_tickets WHERE slot_id = ? AND status = 'active' LIMIT 1"
    ).get(slot.id);

    let overlappingBooking = null;
    if (arrivalIso && departureIso) {
      overlappingBooking = db.prepare(`
        SELECT id, status FROM bookings
        WHERE slot_id = ? AND status IN ('active', 'checked_in')
          AND arrival < ? AND departure > ?
        LIMIT 1
      `).get(slot.id, departureIso, arrivalIso);
    } else {
      const nowIso = new Date().toISOString();
      overlappingBooking = db.prepare(`
        SELECT id, status FROM bookings
        WHERE slot_id = ? AND status IN ('active', 'checked_in')
          AND arrival <= ? AND departure >= ?
        LIMIT 1
      `).get(slot.id, nowIso, nowIso);
    }

    let effectiveStatus = slot.status;
    if (slot.status === "maintenance") {
      effectiveStatus = "maintenance";
    } else if (activeTicket || slot.status === "occupied") {
      effectiveStatus = "occupied";
    } else if (overlappingBooking || slot.status === "reserved") {
      effectiveStatus = "reserved";
    } else {
      effectiveStatus = "available";
    }

    // For future windows, an occupied slot right now is still available if the window is in the future (> 30 mins away) and has no overlapping booking
    let availableForWindow = effectiveStatus === "available";
    if (arrivalIso && departureIso && slot.status !== "maintenance") {
      const arrivalMs = Date.parse(arrivalIso);
      const isImmediate = arrivalMs <= Date.now() + 30 * 60_000;
      if (!overlappingBooking && (!activeTicket || !isImmediate) && slot.status !== "occupied") {
        availableForWindow = true;
      } else if (overlappingBooking || (activeTicket && isImmediate) || (slot.status === "occupied" && isImmediate)) {
        availableForWindow = false;
      }
    }

    return {
      id: slot.id,
      locationId: slot.location_id,
      locationName: slot.location_name || "",
      slotNumber: slot.slot_number,
      name: slot.name,
      address: slot.address,
      price: slot.price,
      vehicleType: slot.vehicle_type,
      covered: Boolean(slot.covered),
      ev: Boolean(slot.ev),
      rating: slot.rating,
      label: slot.label,
      photo: slot.photo,
      amenities,
      status: effectiveStatus,
      baseStatus: slot.status,
      available: availableForWindow
    };
  }

  function createBookingTransaction(body, user) {
    const spotId = body.spotId || body.slotId;
    const customerName = typeof body.customerName === "string" ? body.customerName.trim() : (user ? user.name : "");
    const vehicleNumber = typeof body.vehicleNumber === "string" ? body.vehicleNumber.trim().toUpperCase() : "";
    const normalizedVehicleNumber = normalizePlate(vehicleNumber);
    const vehicleType = VALID_VEHICLE_TYPES.has(body.vehicleType) ? body.vehicleType : "car";

    if (customerName.length < 2 || customerName.length > 80 || /[\u0000-\u001f\u007f]/.test(customerName)) {
      return { status: 400, error: "Name must be between 2 and 80 characters." };
    }
    if (!validPlate(vehicleNumber)) {
      return { status: 400, error: "Enter a valid vehicle plate." };
    }

    const window = parseWindow(body.arrival, body.departure);
    if (window.error) {
      return { status: 400, error: window.error };
    }

    const arrivalIso = new Date(window.start).toISOString();
    const departureIso = new Date(window.end).toISOString();
    const accessHash = body.accessToken ? accessTokenHash(body.accessToken) : null;
    if (body.accessToken && !accessHash && !user) {
      return { status: 400, error: "A valid booking access token is required." };
    }

    return runInTransaction(db, () => {
      const slot = db.prepare("SELECT * FROM parking_slots WHERE id = ?").get(spotId);
      if (!slot) {
        return { status: 400, error: "Choose a valid parking spot." };
      }
      if (slot.status === "maintenance") {
        return { status: 409, error: "This parking slot is currently under maintenance." };
      }

      const activeTicket = db.prepare(
        "SELECT id FROM vehicle_tickets WHERE slot_id = ? AND status = 'active' LIMIT 1"
      ).get(slot.id);
      if ((activeTicket || slot.status === "occupied") && window.start <= Date.now() + 30 * 60_000) {
        return { status: 409, error: "This slot is currently occupied. Choose another slot or a later arrival time." };
      }

      const conflict = db.prepare(`
        SELECT id FROM bookings
        WHERE status IN ('active', 'checked_in')
          AND arrival < ? AND departure > ?
          AND (slot_id = ? OR normalized_vehicle_number = ?)
        LIMIT 1
      `).get(departureIso, arrivalIso, slot.id, normalizedVehicleNumber);

      if (conflict) {
        return {
          status: 409,
          error: "This spot or vehicle already has an overlapping reservation. Refresh availability and choose another time or spot."
        };
      }

      const pricing = db.prepare("SELECT multiplier, base_fee FROM pricing_rules WHERE vehicle_type = ?").get(vehicleType)
        || { multiplier: 1.0, base_fee: 0 };
      const hours = Math.max(1, Math.ceil((window.end - window.start) / (60 * 60_000)));
      const totalAmount = Math.round((hours * slot.price * pricing.multiplier + pricing.base_fee) * 100) / 100;

      const id = randomUUID();
      const bookingCode = `PL-${randomBytes(3).toString("hex").toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const paymentMethod = VALID_PAYMENT_METHODS.has(body.paymentMethod) ? body.paymentMethod : "online";
      const paymentStatus = body.payNow ? "paid" : "pending";

      db.prepare(`
        INSERT INTO bookings (
          id, booking_code, user_id, slot_id, location_id, spot_name, slot_number,
          customer_name, vehicle_number, normalized_vehicle_number, vehicle_type,
          arrival, departure, hourly_rate, total_amount, payment_status, status,
          access_token_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
      `).run(
        id,
        bookingCode,
        user ? user.id : null,
        slot.id,
        slot.location_id,
        slot.name,
        slot.slot_number,
        customerName,
        vehicleNumber,
        normalizedVehicleNumber,
        vehicleType,
        arrivalIso,
        departureIso,
        slot.price,
        totalAmount,
        paymentStatus,
        accessHash,
        nowIso
      );

      if (paymentStatus === "paid") {
        db.prepare(`
          INSERT INTO transactions (id, booking_id, user_id, amount, method, status, description, created_at)
          VALUES (?, ?, ?, ?, ?, 'paid', ?, ?)
        `).run(
          randomUUID(),
          id,
          user ? user.id : null,
          totalAmount,
          paymentMethod,
          `Online booking ${bookingCode} (${slot.slot_number})`,
          nowIso
        );
      }

      const created = db.prepare("SELECT * FROM bookings WHERE id = ?").get(id);
      return { status: 201, booking: sanitizeBooking(created) };
    });
  }

  async function handleApi(request, response, url) {
    // ── AUTH ENDPOINTS ──────────────────────────────────────────────────────
    if (url.pathname === "/api/auth/register" && request.method === "POST") {
      const body = await readJsonBody(request);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      const phone = typeof body.phone === "string" ? body.phone.trim() : "";
      const vehicleNumber = typeof body.vehicleNumber === "string" ? body.vehicleNumber.trim().toUpperCase() : "";
      const vehicleType = VALID_VEHICLE_TYPES.has(body.vehicleType) ? body.vehicleType : "car";

      if (name.length < 2 || name.length > 80) {
        return sendJson(response, 400, { error: "Full name must be between 2 and 80 characters." });
      }
      if (!validEmail(email)) {
        return sendJson(response, 400, { error: "Enter a valid email address." });
      }
      if (password.length < 6 || password.length > 128) {
        return sendJson(response, 400, { error: "Password must be at least 6 characters." });
      }
      if (vehicleNumber && !validPlate(vehicleNumber)) {
        return sendJson(response, 400, { error: "Enter a valid vehicle registration number." });
      }

      const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
      if (existing) {
        return sendJson(response, 409, { error: "An account with this email already exists." });
      }

      const id = randomUUID();
      const nowIso = new Date().toISOString();
      db.prepare(`
        INSERT INTO users (id, name, email, phone, password_hash, role, vehicle_number, vehicle_type, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'customer', ?, ?, 'active', ?)
      `).run(id, name, email, phone, hashPassword(password), vehicleNumber, vehicleType, nowIso);

      const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
      const user = sanitizeUser(userRow);
      const session = createSession(user);
      return sendJson(response, 201, { user, token: session.token }, { "set-cookie": session.cookie });
    }

    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      const body = await readJsonBody(request);
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      const expectedRole = body.expectedRole;

      if (!validEmail(email) || !password) {
        return sendJson(response, 400, { error: "Email and password are required." });
      }

      const userRow = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
      if (!userRow || !verifyPassword(password, userRow.password_hash)) {
        return sendJson(response, 401, { error: "Invalid email or password." });
      }
      if (userRow.status !== "active") {
        return sendJson(response, 403, { error: "This account is currently disabled. Contact an administrator." });
      }
      if (expectedRole === "admin" && userRow.role !== "admin") {
        return sendJson(response, 403, { error: "Administrator privileges are required for this portal." });
      }
      if (expectedRole === "customer" && userRow.role !== "customer") {
        return sendJson(response, 403, { error: "Administrator accounts must sign in through the Admin Login portal." });
      }

      const user = sanitizeUser(userRow);
      const session = createSession(user);
      return sendJson(response, 200, { user, token: session.token }, { "set-cookie": session.cookie });
    }

    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      const auth = getAuthenticatedUser(request);
      if (auth) {
        db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(auth.tokenHash);
      }
      return sendJson(
        response,
        200,
        { ok: true },
        { "set-cookie": "parklane_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" }
      );
    }

    if (url.pathname === "/api/auth/me" && request.method === "GET") {
      const auth = requireAuth(request, response);
      if (!auth) return;
      return sendJson(response, 200, { user: auth.user });
    }

    if (url.pathname === "/api/auth/profile" && request.method === "PATCH") {
      const auth = requireAuth(request, response);
      if (!auth) return;
      const body = await readJsonBody(request);
      const name = typeof body.name === "string" ? body.name.trim() : auth.user.name;
      const phone = typeof body.phone === "string" ? body.phone.trim() : auth.user.phone;
      const vehicleNumber = typeof body.vehicleNumber === "string"
        ? body.vehicleNumber.trim().toUpperCase()
        : auth.user.vehicleNumber;
      const vehicleType = VALID_VEHICLE_TYPES.has(body.vehicleType) ? body.vehicleType : auth.user.vehicleType;

      if (name.length < 2 || name.length > 80) {
        return sendJson(response, 400, { error: "Name must be between 2 and 80 characters." });
      }
      if (vehicleNumber && !validPlate(vehicleNumber)) {
        return sendJson(response, 400, { error: "Enter a valid vehicle plate." });
      }

      db.prepare(
        "UPDATE users SET name = ?, phone = ?, vehicle_number = ?, vehicle_type = ? WHERE id = ?"
      ).run(name, phone, vehicleNumber, vehicleType, auth.user.id);

      const updated = sanitizeUser(db.prepare("SELECT * FROM users WHERE id = ?").get(auth.user.id));
      return sendJson(response, 200, { user: updated });
    }

    // ── PUBLIC / CUSTOMER DISCOVERY ─────────────────────────────────────────
    if (url.pathname === "/api/locations" && request.method === "GET") {
      const locations = db.prepare("SELECT * FROM locations WHERE status = 'active' ORDER BY name ASC").all();
      return sendJson(response, 200, { locations });
    }

    if (url.pathname === "/api/pricing" && request.method === "GET") {
      const rules = db.prepare("SELECT * FROM pricing_rules ORDER BY vehicle_type ASC").all();
      return sendJson(response, 200, { pricing: rules });
    }

    if (url.pathname === "/api/spots" && request.method === "GET") {
      const arrival = url.searchParams.get("arrival");
      const departure = url.searchParams.get("departure");
      const locationId = url.searchParams.get("locationId");
      const vehicleType = url.searchParams.get("vehicleType");

      if (arrival || departure) {
        if (!arrival || !departure) {
          return sendJson(response, 400, { error: "Arrival and departure are both required." });
        }
        const window = parseWindow(arrival, departure);
        if (window.error) return sendJson(response, 400, { error: window.error });
      }

      let sql = `
        SELECT s.*, l.name AS location_name
        FROM parking_slots s
        JOIN locations l ON l.id = s.location_id
        WHERE l.status = 'active'
      `;
      const params = [];
      if (locationId && locationId !== "all") {
        sql += " AND s.location_id = ?";
        params.push(locationId);
      }
      if (vehicleType && VALID_VEHICLE_TYPES.has(vehicleType)) {
        sql += " AND (s.vehicle_type = 'any' OR s.vehicle_type = ?)";
        params.push(vehicleType);
      }
      sql += " ORDER BY s.slot_number ASC";

      const rows = db.prepare(sql).all(...params);
      const inventory = rows.map((row) => computeSlotView(row, arrival, departure));
      return sendJson(response, 200, { spots: inventory });
    }

    const timeslotMatch = url.pathname.match(/^\/api\/spots\/([a-zA-Z0-9_-]+)\/timeslots$/);
    if (timeslotMatch && request.method === "GET") {
      const slotId = timeslotMatch[1];
      const slot = db.prepare("SELECT * FROM parking_slots WHERE id = ?").get(slotId);
      if (!slot) return sendJson(response, 404, { error: "Parking slot not found." });

      const dateParam = url.searchParams.get("date");
      const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(dateParam || "")
        ? dateParam
        : new Date().toISOString().slice(0, 10);

      const dayStart = new Date(`${dateStr}T00:00:00.000Z`);
      const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60_000);
      const bookings = db.prepare(`
        SELECT arrival, departure, status FROM bookings
        WHERE slot_id = ? AND status IN ('active', 'checked_in')
          AND arrival < ? AND departure > ?
      `).all(slotId, dayEnd.toISOString(), dayStart.toISOString());

      const activeTicket = db.prepare(
        "SELECT entry_time FROM vehicle_tickets WHERE slot_id = ? AND status = 'active' LIMIT 1"
      ).get(slotId);

      const nowMs = Date.now();
      const timeSlots = [];
      for (let hour = 0; hour < 24; hour++) {
        const start = new Date(dayStart.getTime() + hour * 3600_000);
        const end = new Date(start.getTime() + 3600_000);
        const startIso = start.toISOString();
        const endIso = end.toISOString();
        const label = `${String(hour).padStart(2, "0")}:00`;

        let status = "available";
        if (slot.status === "maintenance") {
          status = "maintenance";
        } else if (end.getTime() <= nowMs) {
          status = "past";
        } else if (activeTicket && start.getTime() <= nowMs + 3600_000 && end.getTime() >= nowMs) {
          status = "occupied";
        } else if (bookings.some((b) => b.arrival < endIso && b.departure > startIso)) {
          status = "reserved";
        }
        timeSlots.push({ hour, label, startIso, endIso, status });
      }

      return sendJson(response, 200, { slotId, slotNumber: slot.slot_number, date: dateStr, timeSlots });
    }

    // ── BOOKINGS & RESERVATIONS ─────────────────────────────────────────────
    if ((url.pathname === "/api/bookings" || url.pathname === "/api/reservations") && request.method === "GET") {
      const auth = getAuthenticatedUser(request);
      const accessToken = url.searchParams.get("accessToken");
      const hash = accessToken ? accessTokenHash(accessToken) : null;

      if (auth) {
        const rows = db.prepare(
          "SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC"
        ).all(auth.user.id);
        const bookings = rows.map(sanitizeBooking);
        return sendJson(response, 200, {
          bookings,
          reservations: bookings.filter((b) => b.status === "active" || b.status === "checked_in")
        });
      }

      if (!hash) {
        return sendJson(response, 400, { error: "A valid booking access token or login session is required." });
      }
      const rows = db.prepare(
        "SELECT * FROM bookings WHERE access_token_hash = ? AND status = 'active' ORDER BY created_at DESC"
      ).all(hash);
      const bookings = rows.map(sanitizeBooking);
      return sendJson(response, 200, { bookings, reservations: bookings });
    }

    if ((url.pathname === "/api/bookings" || url.pathname === "/api/reservations") && request.method === "POST") {
      const auth = getAuthenticatedUser(request);
      const body = await readJsonBody(request);
      const result = createBookingTransaction(body, auth ? auth.user : null);
      if (result.error) return sendJson(response, result.status, { error: result.error });
      return sendJson(response, 201, { booking: result.booking, reservation: result.booking });
    }

    const payMatch = url.pathname.match(/^\/api\/bookings\/([0-9a-f-]{36})\/pay$/i);
    if (payMatch && request.method === "POST") {
      const auth = requireAuth(request, response);
      if (!auth) return;
      const body = await readJsonBody(request);
      const method = VALID_PAYMENT_METHODS.has(body.method) ? body.method : "online";

      const result = runInTransaction(db, () => {
        const booking = db.prepare("SELECT * FROM bookings WHERE id = ?").get(payMatch[1]);
        if (!booking || (booking.user_id !== auth.user.id && auth.user.role !== "admin")) {
          return { status: 404, error: "Booking not found." };
        }
        if (booking.status === "cancelled") {
          return { status: 409, error: "Cannot pay for a cancelled booking." };
        }
        if (booking.payment_status === "paid") {
          return { status: 409, error: "Booking is already paid." };
        }
        const nowIso = new Date().toISOString();
        db.prepare("UPDATE bookings SET payment_status = 'paid' WHERE id = ?").run(booking.id);
        db.prepare(`
          INSERT INTO transactions (id, booking_id, user_id, amount, method, status, description, created_at)
          VALUES (?, ?, ?, ?, ?, 'paid', ?, ?)
        `).run(
          randomUUID(),
          booking.id,
          booking.user_id,
          booking.total_amount,
          method,
          `Payment for booking ${booking.booking_code}`,
          nowIso
        );
        const updated = db.prepare("SELECT * FROM bookings WHERE id = ?").get(booking.id);
        return { status: 200, booking: sanitizeBooking(updated) };
      });

      if (result.error) return sendJson(response, result.status, { error: result.error });
      return sendJson(response, 200, { booking: result.booking });
    }

    const bookingCancelMatch = url.pathname.match(/^\/api\/(?:bookings|reservations)\/([0-9a-f-]{36})$/i);
    if (bookingCancelMatch && request.method === "DELETE") {
      const auth = getAuthenticatedUser(request);
      const body = await readJsonBody(request);
      const hash = body.accessToken ? accessTokenHash(body.accessToken) : null;

      if (!auth && !hash) {
        return sendJson(response, 400, { error: "A valid booking access token or login session is required." });
      }

      const result = runInTransaction(db, () => {
        const booking = db.prepare("SELECT * FROM bookings WHERE id = ?").get(bookingCancelMatch[1]);
        if (!booking) return { status: 404, error: "Booking not found." };

        const authorizedByUser = auth && (auth.user.role === "admin" || booking.user_id === auth.user.id);
        const authorizedByToken = hash && booking.access_token_hash === hash;
        if (!authorizedByUser && !authorizedByToken) {
          return { status: 404, error: "Booking not found." };
        }
        if (booking.status === "cancelled") {
          return { status: 409, error: "This booking has already been cancelled." };
        }
        if (booking.status === "completed") {
          return { status: 409, error: "Completed bookings cannot be cancelled." };
        }

        const nowIso = new Date().toISOString();
        const nextPayStatus = booking.payment_status === "paid" ? "refunded" : booking.payment_status;
        db.prepare(
          "UPDATE bookings SET status = 'cancelled', cancelled_at = ?, payment_status = ? WHERE id = ?"
        ).run(nowIso, nextPayStatus, booking.id);

        if (booking.payment_status === "paid") {
          db.prepare(`
            INSERT INTO transactions (id, booking_id, user_id, amount, method, status, description, created_at)
            VALUES (?, ?, ?, ?, 'online', 'refunded', ?, ?)
          `).run(randomUUID(), booking.id, booking.user_id, booking.total_amount, `Refund for cancelled booking ${booking.booking_code}`, nowIso);
        }

        return { status: 200, reservation: { id: booking.id, status: "cancelled" } };
      });

      if (result.error) return sendJson(response, result.status, { error: result.error });
      return sendJson(response, 200, { reservation: result.reservation });
    }

    // ── ADMIN ENDPOINTS ─────────────────────────────────────────────────────
    if (url.pathname.startsWith("/api/admin/")) {
      const auth = requireAdmin(request, response);
      if (!auth) return;

      if (url.pathname === "/api/admin/overview" && request.method === "GET") {
        const allSlots = db.prepare(`
          SELECT s.*, l.name AS location_name FROM parking_slots s JOIN locations l ON l.id = s.location_id
        `).all();
        const slotViews = allSlots.map((s) => computeSlotView(s, null, null));

        const totalSlots = slotViews.length;
        const availableSlots = slotViews.filter((s) => s.status === "available").length;
        const occupiedSlots = slotViews.filter((s) => s.status === "occupied").length;
        const reservedSlots = slotViews.filter((s) => s.status === "reserved").length;
        const maintenanceSlots = slotViews.filter((s) => s.status === "maintenance").length;

        const totalCustomers = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'customer'").get().count;
        const activeBookings = db.prepare("SELECT COUNT(*) AS count FROM bookings WHERE status IN ('active', 'checked_in')").get().count;

        const todayPrefix = new Date().toISOString().slice(0, 10);
        const todayEntries = db.prepare("SELECT COUNT(*) AS count FROM vehicle_tickets WHERE entry_time LIKE ?").get(`${todayPrefix}%`).count;
        const todayExits = db.prepare("SELECT COUNT(*) AS count FROM vehicle_tickets WHERE exit_time LIKE ?").get(`${todayPrefix}%`).count;
        const todayRevenue = db.prepare(
          "SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE status = 'paid' AND created_at LIKE ?"
        ).get(`${todayPrefix}%`).total;
        const totalRevenue = db.prepare(
          "SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE status = 'paid'"
        ).get().total;

        return sendJson(response, 200, {
          overview: {
            totalSlots,
            availableSlots,
            occupiedSlots,
            reservedSlots,
            maintenanceSlots,
            totalCustomers,
            activeBookings,
            todayEntries,
            todayExits,
            todayRevenue: Math.round(todayRevenue * 100) / 100,
            totalRevenue: Math.round(totalRevenue * 100) / 100
          }
        });
      }

      // Locations CRUD
      if (url.pathname === "/api/admin/locations" && request.method === "GET") {
        const locations = db.prepare("SELECT * FROM locations ORDER BY name ASC").all();
        return sendJson(response, 200, { locations });
      }
      if (url.pathname === "/api/admin/locations" && request.method === "POST") {
        const body = await readJsonBody(request);
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const address = typeof body.address === "string" ? body.address.trim() : "";
        const city = typeof body.city === "string" ? body.city.trim() : "San Francisco";
        if (name.length < 2 || address.length < 2) {
          return sendJson(response, 400, { error: "Location name and address are required." });
        }
        const id = `loc-${randomBytes(4).toString("hex")}`;
        db.prepare(
          "INSERT INTO locations (id, name, address, city, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)"
        ).run(id, name, address, city, new Date().toISOString());
        const location = db.prepare("SELECT * FROM locations WHERE id = ?").get(id);
        return sendJson(response, 201, { location });
      }
      const adminLocMatch = url.pathname.match(/^\/api\/admin\/locations\/([a-zA-Z0-9_-]+)$/);
      if (adminLocMatch && request.method === "PATCH") {
        const body = await readJsonBody(request);
        const existing = db.prepare("SELECT * FROM locations WHERE id = ?").get(adminLocMatch[1]);
        if (!existing) return sendJson(response, 404, { error: "Location not found." });
        const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : existing.name;
        const address = typeof body.address === "string" && body.address.trim() ? body.address.trim() : existing.address;
        const status = body.status === "inactive" ? "inactive" : "active";
        db.prepare("UPDATE locations SET name = ?, address = ?, status = ? WHERE id = ?").run(name, address, status, existing.id);
        return sendJson(response, 200, { location: db.prepare("SELECT * FROM locations WHERE id = ?").get(existing.id) });
      }
      if (adminLocMatch && request.method === "DELETE") {
        const location = db.prepare("SELECT id FROM locations WHERE id = ?").get(adminLocMatch[1]);
        if (!location) return sendJson(response, 404, { error: "Location not found." });
        const slotCount = db.prepare("SELECT COUNT(*) AS count FROM parking_slots WHERE location_id = ?").get(adminLocMatch[1]).count;
        if (slotCount > 0) {
          return sendJson(response, 409, { error: "Remove or reassign slots in this location before deleting it." });
        }
        db.prepare("DELETE FROM locations WHERE id = ?").run(adminLocMatch[1]);
        return sendJson(response, 200, { ok: true });
      }

      // Slots CRUD
      if (url.pathname === "/api/admin/slots" && request.method === "GET") {
        const rows = db.prepare(`
          SELECT s.*, l.name AS location_name
          FROM parking_slots s
          JOIN locations l ON l.id = s.location_id
          ORDER BY s.slot_number ASC
        `).all();
        return sendJson(response, 200, { slots: rows.map((r) => computeSlotView(r, null, null)) });
      }

      if (url.pathname === "/api/admin/slots" && request.method === "POST") {
        const body = await readJsonBody(request);
        const locationId = typeof body.locationId === "string" ? body.locationId.trim() : "";
        const slotNumber = typeof body.slotNumber === "string" ? body.slotNumber.trim().toUpperCase() : "";
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const address = typeof body.address === "string" ? body.address.trim() : "";
        const price = Number(body.price);
        const vehicleType = VALID_SLOT_VEHICLE_TYPES.has(body.vehicleType) ? body.vehicleType : "any";
        const covered = body.covered ? 1 : 0;
        const ev = body.ev ? 1 : 0;

        const location = db.prepare("SELECT * FROM locations WHERE id = ?").get(locationId);
        if (!location) return sendJson(response, 400, { error: "Select a valid parking location." });
        if (!slotNumber || !name || !Number.isFinite(price) || price <= 0) {
          return sendJson(response, 400, { error: "Slot number, name, and positive hourly price are required." });
        }

        const dup = db.prepare("SELECT id FROM parking_slots WHERE location_id = ? AND slot_number = ?").get(locationId, slotNumber);
        if (dup) return sendJson(response, 409, { error: "Slot number already exists in this location." });

        const id = `spot-${randomBytes(4).toString("hex")}`;
        const amenities = [];
        if (covered) amenities.push("Covered");
        if (ev) amenities.push("EV charging");
        if (!amenities.length) amenities.push("Easy access");

        db.prepare(`
          INSERT INTO parking_slots (
            id, location_id, slot_number, name, address, price, vehicle_type,
            covered, ev, rating, label, photo, amenities_json, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '4.8', 'NEW SPOT', 'photo-embarcadero', ?, 'available', ?)
        `).run(id, locationId, slotNumber, name, address || location.address, price, vehicleType, covered, ev, JSON.stringify(amenities), new Date().toISOString());

        const row = db.prepare("SELECT s.*, l.name AS location_name FROM parking_slots s JOIN locations l ON l.id = s.location_id WHERE s.id = ?").get(id);
        return sendJson(response, 201, { slot: computeSlotView(row, null, null) });
      }

      const adminSlotMatch = url.pathname.match(/^\/api\/admin\/slots\/([a-zA-Z0-9_-]+)$/);
      if (adminSlotMatch && request.method === "PATCH") {
        const body = await readJsonBody(request);
        const existing = db.prepare("SELECT * FROM parking_slots WHERE id = ?").get(adminSlotMatch[1]);
        if (!existing) return sendJson(response, 404, { error: "Parking slot not found." });

        const slotNumber = typeof body.slotNumber === "string" && body.slotNumber.trim() ? body.slotNumber.trim().toUpperCase() : existing.slot_number;
        const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : existing.name;
        const price = body.price !== undefined ? Number(body.price) : existing.price;
        const vehicleType = VALID_SLOT_VEHICLE_TYPES.has(body.vehicleType) ? body.vehicleType : existing.vehicle_type;
        const status = VALID_SLOT_STATUSES.has(body.status) ? body.status : existing.status;
        const covered = body.covered !== undefined ? (body.covered ? 1 : 0) : existing.covered;
        const ev = body.ev !== undefined ? (body.ev ? 1 : 0) : existing.ev;

        if (!Number.isFinite(price) || price <= 0) {
          return sendJson(response, 400, { error: "Price must be a positive number." });
        }
        const duplicate = db.prepare(
          "SELECT id FROM parking_slots WHERE location_id = ? AND slot_number = ? AND id != ?"
        ).get(existing.location_id, slotNumber, existing.id);
        if (duplicate) {
          return sendJson(response, 409, { error: "Slot number already exists in this location." });
        }

        db.prepare(`
          UPDATE parking_slots
          SET slot_number = ?, name = ?, price = ?, vehicle_type = ?, status = ?, covered = ?, ev = ?
          WHERE id = ?
        `).run(slotNumber, name, price, vehicleType, status, covered, ev, existing.id);

        const row = db.prepare("SELECT s.*, l.name AS location_name FROM parking_slots s JOIN locations l ON l.id = s.location_id WHERE s.id = ?").get(existing.id);
        return sendJson(response, 200, { slot: computeSlotView(row, null, null) });
      }

      if (adminSlotMatch && request.method === "DELETE") {
        const slot = db.prepare("SELECT id FROM parking_slots WHERE id = ?").get(adminSlotMatch[1]);
        if (!slot) return sendJson(response, 404, { error: "Parking slot not found." });
        const bookingHistory = db.prepare(
          "SELECT id FROM bookings WHERE slot_id = ? LIMIT 1"
        ).get(adminSlotMatch[1]);
        const ticketHistory = db.prepare(
          "SELECT id FROM vehicle_tickets WHERE slot_id = ? LIMIT 1"
        ).get(adminSlotMatch[1]);
        if (bookingHistory || ticketHistory) {
          return sendJson(response, 409, { error: "Cannot delete a slot with booking or parking history. Mark it as maintenance instead." });
        }
        db.prepare("DELETE FROM parking_slots WHERE id = ?").run(adminSlotMatch[1]);
        return sendJson(response, 200, { ok: true });
      }

      // Customers management
      if (url.pathname === "/api/admin/customers" && request.method === "GET") {
        const customers = db.prepare(`
          SELECT u.id, u.name, u.email, u.phone, u.vehicle_number, u.vehicle_type, u.status, u.created_at,
                 COUNT(b.id) AS booking_count
          FROM users u
          LEFT JOIN bookings b ON b.user_id = u.id
          WHERE u.role = 'customer'
          GROUP BY u.id
          ORDER BY u.created_at DESC
        `).all();
        return sendJson(response, 200, { customers });
      }

      const adminCustMatch = url.pathname.match(/^\/api\/admin\/customers\/([0-9a-f-]{36})$/i);
      if (adminCustMatch && request.method === "PATCH") {
        const body = await readJsonBody(request);
        if (body.status !== "disabled" && body.status !== "active") {
          return sendJson(response, 400, { error: "Customer status must be active or disabled." });
        }
        const result = db.prepare("UPDATE users SET status = ? WHERE id = ? AND role = 'customer'").run(body.status, adminCustMatch[1]);
        if (result.changes === 0) return sendJson(response, 404, { error: "Customer not found." });
        return sendJson(response, 200, { ok: true });
      }

      // Admin Bookings
      if (url.pathname === "/api/admin/bookings" && request.method === "GET") {
        const rows = db.prepare("SELECT * FROM bookings ORDER BY created_at DESC LIMIT 200").all();
        return sendJson(response, 200, { bookings: rows.map(sanitizeBooking) });
      }

      const adminBookMatch = url.pathname.match(/^\/api\/admin\/bookings\/([0-9a-f-]{36})$/i);
      if (adminBookMatch && request.method === "PATCH") {
        const body = await readJsonBody(request);
        const booking = db.prepare("SELECT * FROM bookings WHERE id = ?").get(adminBookMatch[1]);
        if (!booking) return sendJson(response, 404, { error: "Booking not found." });
        const allowed = new Set(["active", "checked_in", "completed", "cancelled"]);
        if (!allowed.has(body.status)) return sendJson(response, 400, { error: "Invalid booking status." });
        db.prepare("UPDATE bookings SET status = ? WHERE id = ?").run(body.status, booking.id);
        return sendJson(response, 200, { booking: sanitizeBooking(db.prepare("SELECT * FROM bookings WHERE id = ?").get(booking.id)) });
      }

      // Pricing Rules
      if (url.pathname === "/api/admin/pricing" && request.method === "GET") {
        const pricing = db.prepare("SELECT * FROM pricing_rules ORDER BY vehicle_type ASC").all();
        return sendJson(response, 200, { pricing });
      }
      if (url.pathname === "/api/admin/pricing" && request.method === "PATCH") {
        const body = await readJsonBody(request);
        if (!VALID_VEHICLE_TYPES.has(body.vehicleType)) {
          return sendJson(response, 400, { error: "Valid vehicle type is required." });
        }
        const multiplier = Number(body.multiplier);
        const baseFee = Number(body.baseFee ?? 0);
        const graceMinutes = Number(body.graceMinutes ?? 10);
        if (!Number.isFinite(multiplier) || multiplier <= 0 || !Number.isFinite(baseFee) || baseFee < 0 || !Number.isFinite(graceMinutes) || graceMinutes < 0) {
          return sendJson(response, 400, { error: "Provide valid positive pricing numbers." });
        }
        db.prepare(
          "UPDATE pricing_rules SET multiplier = ?, base_fee = ?, grace_minutes = ?, updated_at = ? WHERE vehicle_type = ?"
        ).run(multiplier, baseFee, Math.round(graceMinutes), new Date().toISOString(), body.vehicleType);
        return sendJson(response, 200, { pricing: db.prepare("SELECT * FROM pricing_rules ORDER BY vehicle_type ASC").all() });
      }

      // Transactions & Reports
      if (url.pathname === "/api/admin/transactions" && request.method === "GET") {
        const transactions = db.prepare("SELECT * FROM transactions ORDER BY created_at DESC LIMIT 200").all();
        return sendJson(response, 200, { transactions });
      }

      if (url.pathname === "/api/admin/reports" && request.method === "GET") {
        const summary = db.prepare(`
          SELECT
            COUNT(*) AS totalTransactions,
            COALESCE(SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END), 0) AS totalRevenue,
            COALESCE(SUM(CASE WHEN status = 'refunded' THEN amount ELSE 0 END), 0) AS totalRefunds
          FROM transactions
        `).get();
        const bookingsSummary = db.prepare(`
          SELECT
            COUNT(*) AS totalBookings,
            SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS activeBookings,
            SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completedBookings,
            SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelledBookings
          FROM bookings
        `).get();
        const ticketsSummary = db.prepare(`
          SELECT
            COUNT(*) AS totalEntries,
            SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS currentlyParked,
            SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completedExits,
            COALESCE(AVG(duration_minutes), 0) AS avgDurationMinutes
          FROM vehicle_tickets
        `).get();
        return sendJson(response, 200, { report: { ...summary, ...bookingsSummary, ...ticketsSummary } });
      }

      // Scanner Status & Honest ANPR Fallback
      if (url.pathname === "/api/admin/scanner/status" && request.method === "GET") {
        const configured = Boolean(process.env.ANPR_API_URL);
        return sendJson(response, 200, {
          externalAnprConfigured: configured,
          provider: configured ? process.env.ANPR_PROVIDER || "custom_http" : null,
          mode: configured ? "anpr_connected" : "manual_fallback",
          message: configured
            ? "External ANPR service is configured."
            : "External ANPR OCR service is not configured (ANPR_API_URL is not set). Camera preview works via browser WebRTC; use manual plate entry or a hardware keyboard-wedge scanner."
        });
      }

      if (url.pathname === "/api/admin/scanner/ocr" && request.method === "POST") {
        if (!process.env.ANPR_API_URL) {
          return sendJson(response, 200, {
            configured: false,
            plate: null,
            message: "External ANPR OCR service is not configured. Please enter the scanned vehicle plate manually."
          });
        }
        return sendJson(response, 501, {
          configured: true,
          error: "External ANPR endpoint integration requires provider-specific payload mapping."
        });
      }

      // Vehicle Entry & Exit
      if (url.pathname === "/api/admin/entries/active" && request.method === "GET") {
        const rows = db.prepare("SELECT * FROM vehicle_tickets WHERE status = 'active' ORDER BY entry_time DESC").all();
        return sendJson(response, 200, { tickets: rows.map(sanitizeTicket) });
      }

      if (url.pathname === "/api/admin/entries/history" && request.method === "GET") {
        const rows = db.prepare("SELECT * FROM vehicle_tickets WHERE status = 'completed' ORDER BY exit_time DESC LIMIT 100").all();
        return sendJson(response, 200, { tickets: rows.map(sanitizeTicket) });
      }

      if (url.pathname === "/api/admin/entries" && request.method === "POST") {
        const body = await readJsonBody(request);
        const vehicleNumber = typeof body.vehicleNumber === "string" ? body.vehicleNumber.trim().toUpperCase() : "";
        const normalized = normalizePlate(vehicleNumber);
        const vehicleType = VALID_VEHICLE_TYPES.has(body.vehicleType) ? body.vehicleType : "car";
        const scanMethod = VALID_SCAN_METHODS.has(body.scanMethod) ? body.scanMethod : "manual";

        if (!validPlate(vehicleNumber)) {
          return sendJson(response, 400, { error: "Enter a valid vehicle registration number." });
        }

        const result = runInTransaction(db, () => {
          const alreadyParked = db.prepare(
            "SELECT id, ticket_code, slot_number FROM vehicle_tickets WHERE normalized_vehicle_number = ? AND status = 'active' LIMIT 1"
          ).get(normalized);
          if (alreadyParked) {
            return {
              status: 409,
              error: `Vehicle ${vehicleNumber} is already parked in slot ${alreadyParked.slot_number} (Ticket ${alreadyParked.ticket_code}).`
            };
          }

          const nowMs = Date.now();
          const windowStart = new Date(nowMs - 30 * 60_000).toISOString();
          const windowEnd = new Date(nowMs + 60 * 60_000).toISOString();

          const matchedBooking = db.prepare(`
            SELECT * FROM bookings
            WHERE normalized_vehicle_number = ? AND status = 'active'
              AND arrival <= ? AND departure >= ?
            ORDER BY arrival ASC LIMIT 1
          `).get(normalized, windowEnd, windowStart);

          let slot = null;
          if (matchedBooking) {
            slot = db.prepare("SELECT * FROM parking_slots WHERE id = ?").get(matchedBooking.slot_id);
          } else if (body.slotId) {
            slot = db.prepare("SELECT * FROM parking_slots WHERE id = ? AND status = 'available'").get(body.slotId);
            if (!slot) {
              return { status: 409, error: "Selected parking slot is not available for entry." };
            }
          } else {
            slot = db.prepare(`
              SELECT * FROM parking_slots
              WHERE status = 'available' AND (vehicle_type = ? OR vehicle_type = 'any')
              ORDER BY CASE WHEN vehicle_type = ? THEN 0 ELSE 1 END, slot_number ASC
              LIMIT 1
            `).get(vehicleType, vehicleType);
          }

          if (!slot) {
            return { status: 409, error: "No available parking slots for vehicle entry." };
          }

          const id = randomUUID();
          const ticketCode = `TKT-${randomBytes(3).toString("hex").toUpperCase()}`;
          const nowIso = new Date().toISOString();

          db.prepare("UPDATE parking_slots SET status = 'occupied' WHERE id = ?").run(slot.id);
          if (matchedBooking) {
            db.prepare("UPDATE bookings SET status = 'checked_in' WHERE id = ?").run(matchedBooking.id);
          }

          db.prepare(`
            INSERT INTO vehicle_tickets (
              id, ticket_code, booking_id, slot_id, slot_number, spot_name,
              vehicle_number, normalized_vehicle_number, vehicle_type, scan_method,
              entry_time, fee_amount, payment_status, status, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'pending', 'active', ?, ?)
          `).run(
            id,
            ticketCode,
            matchedBooking ? matchedBooking.id : null,
            slot.id,
            slot.slot_number,
            slot.name,
            vehicleNumber,
            normalized,
            vehicleType,
            scanMethod,
            nowIso,
            auth.user.id,
            nowIso
          );

          const created = db.prepare("SELECT * FROM vehicle_tickets WHERE id = ?").get(id);
          return {
            status: 201,
            ticket: sanitizeTicket(created),
            matchedBooking: matchedBooking ? sanitizeBooking(matchedBooking) : null
          };
        });

        if (result.error) return sendJson(response, result.status, { error: result.error });
        return sendJson(response, 201, { ticket: result.ticket, matchedBooking: result.matchedBooking });
      }

      if (url.pathname === "/api/admin/exits" && request.method === "POST") {
        const body = await readJsonBody(request);
        const vehicleNumber = typeof body.vehicleNumber === "string" ? body.vehicleNumber.trim().toUpperCase() : "";
        const ticketCode = typeof body.ticketCode === "string" ? body.ticketCode.trim().toUpperCase() : "";
        const paymentMethod = VALID_PAYMENT_METHODS.has(body.paymentMethod) ? body.paymentMethod : "cash";

        if (!vehicleNumber && !ticketCode) {
          return sendJson(response, 400, { error: "Provide a vehicle plate number or ticket code." });
        }

        const result = runInTransaction(db, () => {
          let ticket = null;
          if (ticketCode) {
            ticket = db.prepare("SELECT * FROM vehicle_tickets WHERE ticket_code = ? AND status = 'active'").get(ticketCode);
          } else {
            ticket = db.prepare(
              "SELECT * FROM vehicle_tickets WHERE normalized_vehicle_number = ? AND status = 'active' ORDER BY entry_time DESC LIMIT 1"
            ).get(normalizePlate(vehicleNumber));
          }

          if (!ticket) {
            return { status: 404, error: "No active parking ticket found for that vehicle or ticket code." };
          }

          const slot = db.prepare("SELECT * FROM parking_slots WHERE id = ?").get(ticket.slot_id);
          const pricing = db.prepare("SELECT * FROM pricing_rules WHERE vehicle_type = ?").get(ticket.vehicle_type)
            || { multiplier: 1.0, base_fee: 0, grace_minutes: 10 };

          const now = new Date();
          const exitIso = now.toISOString();
          const durationMinutes = Math.max(1, Math.ceil((now.getTime() - Date.parse(ticket.entry_time)) / 60_000));

          let feeAmount = 0;
          if (durationMinutes > pricing.grace_minutes) {
            const billableHours = Math.max(1, Math.ceil(durationMinutes / 60));
            const hourly = slot ? slot.price : 8;
            feeAmount = Math.round((billableHours * hourly * pricing.multiplier + pricing.base_fee) * 100) / 100;
          }

          let booking = null;
          if (ticket.booking_id) {
            booking = db.prepare("SELECT * FROM bookings WHERE id = ?").get(ticket.booking_id);
            if (booking && booking.payment_status === "paid") {
              feeAmount = Math.max(0, Math.round((feeAmount - booking.total_amount) * 100) / 100);
            }
            db.prepare("UPDATE bookings SET status = 'completed', payment_status = 'paid' WHERE id = ?").run(ticket.booking_id);
          }

          db.prepare(`
            UPDATE vehicle_tickets
            SET exit_time = ?, duration_minutes = ?, fee_amount = ?, payment_status = 'paid', status = 'completed'
            WHERE id = ?
          `).run(exitIso, durationMinutes, feeAmount, ticket.id);

          db.prepare("UPDATE parking_slots SET status = 'available' WHERE id = ?").run(ticket.slot_id);

          let transaction = null;
          if (feeAmount > 0) {
            const txId = randomUUID();
            db.prepare(`
              INSERT INTO transactions (id, booking_id, ticket_id, user_id, amount, method, status, description, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 'paid', ?, ?)
            `).run(
              txId,
              ticket.booking_id,
              ticket.id,
              booking ? booking.user_id : null,
              feeAmount,
              paymentMethod,
              `Exit fee for ${ticket.vehicle_number} (${ticket.ticket_code})`,
              exitIso
            );
            transaction = db.prepare("SELECT * FROM transactions WHERE id = ?").get(txId);
          }

          const updated = db.prepare("SELECT * FROM vehicle_tickets WHERE id = ?").get(ticket.id);
          return { status: 200, receipt: sanitizeTicket(updated), transaction };
        });

        if (result.error) return sendJson(response, result.status, { error: result.error });
        return sendJson(response, 200, { receipt: result.receipt, transaction: result.transaction });
      }
    }

    return sendJson(response, 404, { error: "API endpoint not found." });
  }

  const server = http.createServer(async (request, response) => {
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("referrer-policy", "same-origin");
    try {
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/healthz" && request.method === "GET") {
        return sendJson(response, 200, { status: "ok" });
      }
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
  server.on("close", () => {
    try {
      db.close();
    } catch {
      // ignore if already closed
    }
  });
  return server;
}

if (require.main === module) {
  const server = createServer();
  const port = Number(process.env.PORT || 3000);
  server.listen(port, "0.0.0.0", () => {
    console.log(`Parklane is available at http://localhost:${port}`);
  });
  server.on("error", (error) => {
    console.error("Unable to start Parklane:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { createServer };
