"use strict";

const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { createServer } = require("../server");

const accessToken = "a".repeat(64);
let server;
let baseUrl;
let dataDirectory;

before(async () => {
  dataDirectory = await mkdtemp(path.join(os.tmpdir(), "parklane-test-"));
  server = createServer({ dataDir: dataDirectory });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await rm(dataDirectory, { recursive: true, force: true });
});

function reservationPayload(overrides = {}) {
  const arrival = new Date(Date.now() + 60 * 60_000);
  const departure = new Date(arrival.getTime() + 2 * 60 * 60_000);
  return {
    accessToken,
    spotId: "spot-1",
    customerName: "Alex Parker",
    vehicleNumber: "ABC 123",
    arrival: arrival.toISOString(),
    departure: departure.toISOString(),
    ...overrides
  };
}

async function api(urlPath, { method = "GET", body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

test("serves HTML app and real-time slot availability + hourly timeslots", async () => {
  const page = await fetch(baseUrl);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);

  const healthResponse = await fetch(`${baseUrl}/healthz`);
  assert.equal(healthResponse.status, 200);
  assert.equal((await healthResponse.json()).status, "ok");

  const manifestResponse = await fetch(`${baseUrl}/manifest.webmanifest`);
  assert.equal(manifestResponse.status, 200);
  assert.match(manifestResponse.headers.get("content-type"), /application\/manifest\+json/);
  const manifest = await manifestResponse.json();
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.icons[0].src, "/icons/icon.svg");

  const workerResponse = await fetch(`${baseUrl}/service-worker.js`);
  assert.equal(workerResponse.status, 200);
  assert.match(await workerResponse.text(), /startsWith\("\/api\/"\)/);

  const iconResponse = await fetch(`${baseUrl}/icons/icon.svg`);
  assert.equal(iconResponse.status, 200);
  assert.match(await iconResponse.text(), /<svg/);

  const { arrival, departure } = reservationPayload();
  const spotsRes = await api(`/api/spots?${new URLSearchParams({ arrival, departure })}`);
  assert.equal(spotsRes.status, 200);
  assert.equal(spotsRes.data.spots.length, 8);
  assert.ok(spotsRes.data.spots.every((s) => s.available && s.slotNumber));
  assert.equal(spotsRes.data.spots.find((s) => s.id === "spot-1").slotNumber, "A-101");
  assert.equal(spotsRes.data.spots.find((s) => s.id === "spot-1").address, "Two Embarcadero Center, San Francisco");

  const today = new Date().toISOString().slice(0, 10);
  const tsRes = await api(`/api/spots/spot-1/timeslots?date=${today}`);
  assert.equal(tsRes.status, 200);
  assert.equal(tsRes.data.timeSlots.length, 24);
});

test("admin login, role-based access control, and logout", async () => {
  const badLogin = await api("/api/auth/login", {
    method: "POST",
    body: { email: "admin@parklane.local", password: "wrong", expectedRole: "admin" }
  });
  assert.equal(badLogin.status, 401);

  const adminLogin = await api("/api/auth/login", {
    method: "POST",
    body: { email: "admin@parklane.local", password: process.env.ADMIN_PASSWORD || "Admin@1234", expectedRole: "admin" }
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.data.user.role, "admin");
  assert.ok(adminLogin.data.token);

  const overview = await api("/api/admin/overview", { token: adminLogin.data.token });
  assert.equal(overview.status, 200);
  assert.equal(overview.data.overview.totalSlots, 8);

  const logout = await api("/api/auth/logout", { method: "POST", token: adminLogin.data.token });
  assert.equal(logout.status, 200);

  const afterLogout = await api("/api/admin/overview", { token: adminLogin.data.token });
  assert.equal(afterLogout.status, 401);
});

test("customer registration, login, profile update, and admin route protection", async () => {
  const reg = await api("/api/auth/register", {
    method: "POST",
    body: {
      name: "Sam Rivera",
      email: "sam@example.com",
      phone: "+1-415-555-0123",
      vehicleNumber: "SAM-777",
      vehicleType: "ev",
      password: "Password123!"
    }
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.user.role, "customer");
  assert.equal(Object.prototype.hasOwnProperty.call(reg.data.user, "password_hash"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(reg.data.user, "password"), false);

  const duplicate = await api("/api/auth/register", {
    method: "POST",
    body: { name: "Sam Rivera", email: "SAM@example.com", password: "Password123!" }
  });
  assert.equal(duplicate.status, 409);

  const invalidRegistration = await api("/api/auth/register", {
    method: "POST",
    body: { name: "S", email: "not-an-email", password: "short" }
  });
  assert.equal(invalidRegistration.status, 400);

  // Customer cannot access admin overview
  const forbidden = await api("/api/admin/overview", { token: reg.data.token });
  assert.equal(forbidden.status, 403);

  // Customer cannot sign in on admin portal
  const wrongPortal = await api("/api/auth/login", {
    method: "POST",
    body: { email: "sam@example.com", password: "Password123!", expectedRole: "admin" }
  });
  assert.equal(wrongPortal.status, 403);

  // Profile update
  const prof = await api("/api/auth/profile", {
    method: "PATCH",
    token: reg.data.token,
    body: { name: "Sam R.", vehicleNumber: "SAM-888", vehicleType: "suv" }
  });
  assert.equal(prof.status, 200);
  assert.equal(prof.data.user.vehicleNumber, "SAM-888");
});

test("admin slot/location/customer CRUD validates duplicates, missing ids, and historical data", async () => {
  const login = await api("/api/auth/login", {
    method: "POST",
    body: { email: "admin@parklane.local", password: process.env.ADMIN_PASSWORD || "Admin@1234", expectedRole: "admin" }
  });
  const token = login.data.token;

  const locations = await api("/api/admin/locations", { token });
  assert.equal(locations.status, 200);
  const createdLocation = await api("/api/admin/locations", {
    method: "POST",
    token,
    body: { name: `QA Location ${Date.now()}`, address: "100 Test Street" }
  });
  assert.equal(createdLocation.status, 201);

  const createdSlot = await api("/api/admin/slots", {
    method: "POST",
    token,
    body: {
      locationId: createdLocation.data.location.id,
      slotNumber: "QA-001",
      name: "QA Test Bay",
      address: "100 Test Street",
      price: 42,
      vehicleType: "car"
    }
  });
  assert.equal(createdSlot.status, 201);

  const updatedSlot = await api(`/api/admin/slots/${createdSlot.data.slot.id}`, {
    method: "PATCH",
    token,
    body: { price: 45, status: "maintenance" }
  });
  assert.equal(updatedSlot.status, 200);
  assert.equal(updatedSlot.data.slot.price, 45);

  assert.equal((await api(`/api/admin/slots/${createdSlot.data.slot.id}`, { method: "DELETE", token })).status, 200);
  assert.equal((await api(`/api/admin/locations/${createdLocation.data.location.id}`, { method: "DELETE", token })).status, 200);

  assert.equal((await api("/api/admin/locations/loc-does-not-exist", { method: "DELETE", token })).status, 404);
  assert.equal((await api("/api/admin/slots/spot-does-not-exist", { method: "DELETE", token })).status, 404);
  assert.equal((await api("/api/admin/customers/00000000-0000-4000-8000-000000000000", {
    method: "PATCH",
    token,
    body: { status: "disabled" }
  })).status, 404);
  assert.equal((await api("/api/admin/customers/00000000-0000-4000-8000-000000000000", {
    method: "PATCH",
    token,
    body: { status: "root" }
  })).status, 400);

  const existingSlots = await api("/api/admin/slots", { token });
  const sameLocationSlots = existingSlots.data.slots.filter((slot) => slot.locationId === "loc-rincon");
  assert.ok(sameLocationSlots.length >= 2);
  const duplicateUpdate = await api(`/api/admin/slots/${sameLocationSlots[0].id}`, {
    method: "PATCH",
    token,
    body: { slotNumber: sameLocationSlots[1].slotNumber }
  });
  assert.equal(duplicateUpdate.status, 409);

  const historicalBooking = await api("/api/bookings", {
    method: "POST",
    body: reservationPayload({ spotId: sameLocationSlots[0].id, vehicleNumber: `QA${Date.now()}` })
  });
  assert.equal(historicalBooking.status, 201);
  assert.equal((await api(`/api/bookings/${historicalBooking.data.booking.id}`, {
    method: "DELETE",
    body: { accessToken }
  })).status, 200);
  assert.equal((await api(`/api/admin/slots/${sameLocationSlots[0].id}`, {
    method: "DELETE",
    token
  })).status, 409);
});

test("production requires a configured admin password and secures seeded sessions", async () => {
  const priorNodeEnv = process.env.NODE_ENV;
  const priorAdminPassword = process.env.ADMIN_PASSWORD;
  const priorAdminEmail = process.env.ADMIN_EMAIL;
  process.env.NODE_ENV = "production";
  delete process.env.ADMIN_PASSWORD;
  try {
    assert.throws(
      () => createServer({ dataDir: path.join(dataDirectory, "production-config-check") }),
      /Set ADMIN_PASSWORD/
    );

    process.env.ADMIN_PASSWORD = "QA-only-strong-password-123!";
    process.env.ADMIN_EMAIL = "qa-admin@example.test";
    const productionDataDirectory = await mkdtemp(path.join(os.tmpdir(), "parklane-production-test-"));
    const productionServer = createServer({ dataDir: productionDataDirectory });
    try {
      await new Promise((resolve) => productionServer.listen(0, "127.0.0.1", resolve));
      const productionUrl = `http://127.0.0.1:${productionServer.address().port}`;
      const response = await fetch(`${productionUrl}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: process.env.ADMIN_EMAIL,
          password: process.env.ADMIN_PASSWORD,
          expectedRole: "admin"
        })
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("set-cookie"), /HttpOnly/);
      assert.match(response.headers.get("set-cookie"), /Secure/);

      const demoCustomerLogin = await fetch(`${productionUrl}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "customer@parklane.local",
          password: "Customer@1234",
          expectedRole: "customer"
        })
      });
      assert.equal(demoCustomerLogin.status, 401);
    } finally {
      await new Promise((resolve, reject) =>
        productionServer.close((error) => (error ? reject(error) : resolve()))
      );
      await rm(productionDataDirectory, { recursive: true, force: true });
    }
  } finally {
    if (priorNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = priorNodeEnv;
    if (priorAdminPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = priorAdminPassword;
    if (priorAdminEmail === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = priorAdminEmail;
  }
});

test("booking creation, double-booking prevention, payment, and cancellation", async () => {
  const login = await api("/api/auth/login", {
    method: "POST",
    body: { email: "customer@parklane.local", password: "Customer@1234", expectedRole: "customer" }
  });
  assert.equal(login.status, 200);
  const token = login.data.token;

  const created = await api("/api/bookings", {
    method: "POST",
    token,
    body: reservationPayload({ spotId: "spot-1", vehicleNumber: "ABC 123" })
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.booking.totalAmount, 160);
  assert.match(created.data.booking.bookingCode, /^PL-/);

  // Overlapping spot blocked
  const dupSpot = await api("/api/bookings", {
    method: "POST",
    token,
    body: reservationPayload({ spotId: "spot-1", vehicleNumber: "XYZ-999" })
  });
  assert.equal(dupSpot.status, 409);

  // Overlapping vehicle blocked
  const dupVeh = await api("/api/bookings", {
    method: "POST",
    token,
    body: reservationPayload({ spotId: "spot-2", vehicleNumber: "a-b-c123" })
  });
  assert.equal(dupVeh.status, 409);

  // Pay for booking
  const paid = await api(`/api/bookings/${created.data.booking.id}/pay`, {
    method: "POST",
    token,
    body: { method: "upi" }
  });
  assert.equal(paid.status, 200);
  assert.equal(paid.data.booking.paymentStatus, "paid");

  // Cancel booking
  const cancelled = await api(`/api/bookings/${created.data.booking.id}`, {
    method: "DELETE",
    token,
    body: {}
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.data.reservation.status, "cancelled");
});

test("serializes concurrent reservations for the same spot", async () => {
  const first = reservationPayload({ spotId: "spot-5", vehicleNumber: "ONE-111" });
  const second = { ...first, vehicleNumber: "TWO-222" };
  const responses = await Promise.all([first, second].map((body) =>
    api("/api/reservations", { method: "POST", body })
  ));
  assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
});

test("vehicle entry scanning fallback, ticket issuance, exit fee calculation, and slot release", async () => {
  const adminLogin = await api("/api/auth/login", {
    method: "POST",
    body: { email: "admin@parklane.local", password: process.env.ADMIN_PASSWORD || "Admin@1234", expectedRole: "admin" }
  });
  const token = adminLogin.data.token;

  const scannerStatus = await api("/api/admin/scanner/status", { token });
  assert.equal(scannerStatus.status, 200);
  assert.equal(scannerStatus.data.externalAnprConfigured, false);
  assert.equal(scannerStatus.data.mode, "manual_fallback");

  const entry = await api("/api/admin/entries", {
    method: "POST",
    token,
    body: { vehicleNumber: "GATE-901", vehicleType: "car", scanMethod: "manual", slotId: "spot-3" }
  });
  assert.equal(entry.status, 201);
  assert.match(entry.data.ticket.ticketCode, /^TKT-/);
  assert.equal(entry.data.ticket.slotId, "spot-3");

  // Duplicate entry for same vehicle blocked
  const dupEntry = await api("/api/admin/entries", {
    method: "POST",
    token,
    body: { vehicleNumber: "GATE-901", vehicleType: "car", scanMethod: "manual" }
  });
  assert.equal(dupEntry.status, 409);

  // Slot 3 should now be occupied
  const spotsDuring = await api("/api/spots");
  assert.equal(spotsDuring.data.spots.find((s) => s.id === "spot-3").status, "occupied");

  // Exit vehicle
  const exit = await api("/api/admin/exits", {
    method: "POST",
    token,
    body: { ticketCode: entry.data.ticket.ticketCode, paymentMethod: "cash" }
  });
  assert.equal(exit.status, 200);
  assert.equal(exit.data.receipt.status, "completed");

  // Slot 3 should be available again
  const spotsAfter = await api("/api/spots");
  assert.equal(spotsAfter.data.spots.find((s) => s.id === "spot-3").status, "available");
});
