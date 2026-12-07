"use strict";

const assert = require("node:assert/strict");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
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
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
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

async function postReservation(overrides = {}) {
  return fetch(`${baseUrl}/api/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(reservationPayload(overrides))
  });
}

test("serves the app and returns availability from the backend", async () => {
  const page = await fetch(baseUrl);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);

  const { arrival, departure } = reservationPayload();
  const query = new URLSearchParams({ arrival, departure });
  const response = await fetch(`${baseUrl}/api/spots?${query}`);
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.spots.length, 8);
  assert.ok(payload.spots.every((spot) => spot.available));
});

test("creates a persisted booking and blocks overlapping spot and vehicle bookings", async () => {
  const response = await postReservation();
  const payload = await response.json();
  assert.equal(response.status, 201);
  assert.equal(payload.reservation.totalAmount, 16);
  assert.equal("accessTokenHash" in payload.reservation, false);
  assert.equal("normalizedVehicleNumber" in payload.reservation, false);

  const duplicateSpot = await postReservation({ vehicleNumber: "XYZ-999" });
  assert.equal(duplicateSpot.status, 409);

  const duplicateVehicle = await postReservation({ spotId: "spot-2", vehicleNumber: "a-b-c123" });
  assert.equal(duplicateVehicle.status, 409);

  const query = new URLSearchParams({
    arrival: payload.reservation.arrival,
    departure: payload.reservation.departure
  });
  const availability = await fetch(`${baseUrl}/api/spots?${query}`);
  const spots = (await availability.json()).spots;
  assert.equal(spots.find((spot) => spot.id === "spot-1").available, false);
  assert.equal(spots.find((spot) => spot.id === "spot-2").available, true);

  const bookingsQuery = new URLSearchParams({ accessToken });
  const bookings = await fetch(`${baseUrl}/api/reservations?${bookingsQuery}`);
  const stored = await bookings.json();
  assert.equal(stored.reservations.length, 1);
  assert.equal(stored.reservations[0].id, payload.reservation.id);

  const savedFile = JSON.parse(await readFile(path.join(dataDirectory, "reservations.json"), "utf8"));
  assert.equal(savedFile.length, 1);
  assert.equal(savedFile[0].status, "active");
});

test("validates booking inputs and cancels bookings using their access token", async () => {
  const invalidDate = await postReservation({ arrival: "not-a-date" });
  assert.equal(invalidDate.status, 400);

  const created = await postReservation({ spotId: "spot-3", vehicleNumber: "DEF-456" });
  const { reservation } = await created.json();

  const denied = await fetch(`${baseUrl}/api/reservations/${reservation.id}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accessToken: "b".repeat(64) })
  });
  assert.equal(denied.status, 404);

  const cancelled = await fetch(`${baseUrl}/api/reservations/${reservation.id}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accessToken })
  });
  assert.equal(cancelled.status, 200);

  const query = new URLSearchParams({ accessToken });
  const bookings = await fetch(`${baseUrl}/api/reservations?${query}`);
  const active = await bookings.json();
  assert.equal(active.reservations.some((item) => item.id === reservation.id), false);
});

test("serializes concurrent reservations for the same spot", async () => {
  const first = reservationPayload({ spotId: "spot-5", vehicleNumber: "ONE-111" });
  const second = { ...first, vehicleNumber: "TWO-222" };
  const responses = await Promise.all([first, second].map((body) => fetch(`${baseUrl}/api/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  })));
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
});
