"use strict";

const { DatabaseSync } = require("node:sqlite");
const { randomBytes, scryptSync, timingSafeEqual, createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof password !== "string" || typeof storedHash !== "string") return false;
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = scryptSync(password, salt, 64);
    const stored = Buffer.from(keyHex, "hex");
    if (derived.length !== stored.length) return false;
    return timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

function hashToken(token) {
  if (typeof token !== "string" || !token) return null;
  return createHash("sha256").update(token).digest("hex");
}

function normalizePlate(plate) {
  return String(plate || "").trim().toUpperCase().replace(/[\s-]/g, "");
}

function initDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, "parklane.db");
  const db = new DatabaseSync(dbPath);

  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT DEFAULT '',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'customer')),
      vehicle_number TEXT DEFAULT '',
      vehicle_type TEXT DEFAULT 'car',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('admin', 'customer')),
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS locations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT 'San Francisco',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS parking_slots (
      id TEXT PRIMARY KEY,
      location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
      slot_number TEXT NOT NULL,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      price REAL NOT NULL,
      vehicle_type TEXT NOT NULL DEFAULT 'any' CHECK (vehicle_type IN ('any', 'car', 'suv', 'ev', 'bike')),
      covered INTEGER NOT NULL DEFAULT 0,
      ev INTEGER NOT NULL DEFAULT 0,
      rating TEXT NOT NULL DEFAULT '4.8',
      label TEXT NOT NULL DEFAULT 'AVAILABLE',
      photo TEXT NOT NULL DEFAULT 'photo-embarcadero',
      amenities_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'occupied', 'reserved', 'maintenance')),
      created_at TEXT NOT NULL,
      UNIQUE(location_id, slot_number)
    );

    CREATE TABLE IF NOT EXISTS pricing_rules (
      vehicle_type TEXT PRIMARY KEY CHECK (vehicle_type IN ('car', 'suv', 'ev', 'bike')),
      multiplier REAL NOT NULL DEFAULT 1.0,
      base_fee REAL NOT NULL DEFAULT 0,
      grace_minutes INTEGER NOT NULL DEFAULT 10,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      booking_code TEXT NOT NULL UNIQUE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      slot_id TEXT NOT NULL REFERENCES parking_slots(id) ON DELETE CASCADE,
      location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
      spot_name TEXT NOT NULL,
      slot_number TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      vehicle_number TEXT NOT NULL,
      normalized_vehicle_number TEXT NOT NULL,
      vehicle_type TEXT NOT NULL DEFAULT 'car',
      arrival TEXT NOT NULL,
      departure TEXT NOT NULL,
      hourly_rate REAL NOT NULL,
      total_amount REAL NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'refunded')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'checked_in', 'completed', 'cancelled')),
      access_token_hash TEXT,
      created_at TEXT NOT NULL,
      cancelled_at TEXT
    );

    CREATE TABLE IF NOT EXISTS vehicle_tickets (
      id TEXT PRIMARY KEY,
      ticket_code TEXT NOT NULL UNIQUE,
      booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
      slot_id TEXT NOT NULL REFERENCES parking_slots(id) ON DELETE CASCADE,
      slot_number TEXT NOT NULL,
      spot_name TEXT NOT NULL,
      vehicle_number TEXT NOT NULL,
      normalized_vehicle_number TEXT NOT NULL,
      vehicle_type TEXT NOT NULL DEFAULT 'car',
      scan_method TEXT NOT NULL DEFAULT 'manual' CHECK (scan_method IN ('camera_anpr', 'manual', 'hardware_scanner')),
      entry_time TEXT NOT NULL,
      exit_time TEXT,
      duration_minutes INTEGER,
      fee_amount REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
      ticket_id TEXT REFERENCES vehicle_tickets(id) ON DELETE SET NULL,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      amount REAL NOT NULL,
      method TEXT NOT NULL DEFAULT 'online' CHECK (method IN ('online', 'upi', 'card', 'cash')),
      status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'refunded', 'pending')),
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bookings_slot_window ON bookings(slot_id, status, arrival, departure);
    CREATE INDEX IF NOT EXISTS idx_bookings_vehicle ON bookings(normalized_vehicle_number, status);
    CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_tickets_status ON vehicle_tickets(status, normalized_vehicle_number);
  `);

  seedInitialData(db);
  return db;
}

function seedInitialData(db) {
  const now = new Date().toISOString();

  // Seed pricing rules if empty
  const pricingCount = db.prepare("SELECT COUNT(*) AS count FROM pricing_rules").get().count;
  if (pricingCount === 0) {
    const insertPricing = db.prepare(
      "INSERT INTO pricing_rules (vehicle_type, multiplier, base_fee, grace_minutes, updated_at) VALUES (?, ?, ?, ?, ?)"
    );
    insertPricing.run("car", 1.0, 0, 10, now);
    insertPricing.run("suv", 1.25, 2, 10, now);
    insertPricing.run("ev", 1.0, 0, 15, now);
    insertPricing.run("bike", 0.6, 0, 10, now);
  }

  // Seed the initial admin and development-only sample customer if no users exist
  const userCount = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  if (userCount === 0) {
    const adminEmail = (process.env.ADMIN_EMAIL || "admin@parklane.local").trim().toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD || "Admin@1234";
    const insertUser = db.prepare(
      "INSERT INTO users (id, name, email, phone, password_hash, role, vehicle_number, vehicle_type, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)"
    );
    insertUser.run(
      randomUUID(),
      "Parklane Administrator",
      adminEmail,
      "+1-415-555-0100",
      hashPassword(adminPassword),
      "admin",
      "",
      "car",
      now
    );
    if (process.env.NODE_ENV !== "production") {
      insertUser.run(
        randomUUID(),
        "Alex Parker",
        "customer@parklane.local",
        "+1-415-555-0199",
        hashPassword("Customer@1234"),
        "customer",
        "ABC-123",
        "car",
        now
      );
    }
  }

  // Seed locations & slots if empty
  const locCount = db.prepare("SELECT COUNT(*) AS count FROM locations").get().count;
  if (locCount === 0) {
    const insertLoc = db.prepare(
      "INSERT INTO locations (id, name, address, city, status, created_at) VALUES (?, ?, ?, 'San Francisco', 'active', ?)"
    );
    const locations = [
      ["loc-embarcadero", "Embarcadero Center", "Embarcadero · Financial District"],
      ["loc-union", "Union Square", "Union Square · Downtown"],
      ["loc-soma", "South Beach / SOMA", "South Beach · SOMA"],
      ["loc-ferry", "Ferry Building", "Financial District · Waterfront"],
      ["loc-north", "North Beach", "North Beach · Columbus Ave"],
      ["loc-civic", "Civic Center", "Civic Center · Market St"],
      ["loc-rincon", "Rincon Hill", "Rincon Hill · Spear St"]
    ];
    for (const [id, name, address] of locations) {
      insertLoc.run(id, name, address, now);
    }

    const insertSlot = db.prepare(`
      INSERT INTO parking_slots (
        id, location_id, slot_number, name, address, price, vehicle_type,
        covered, ev, rating, label, photo, amenities_json, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', ?)
    `);

    const seedSlots = [
      ["spot-1", "loc-embarcadero", "P-101", "Embarcadero Center Garage", "Embarcadero · 0.2 mi away", 80, "ev", 1, 1, "4.9", "MOST POPULAR", "photo-embarcadero", ["Covered", "EV charging"]],
      ["spot-2", "loc-union", "P-102", "Union Square Valet", "Union Square · 0.4 mi away", 120, "any", 1, 0, "4.8", "VALET PARKING", "photo-union", ["Valet", "24/7 access"]],
      ["spot-3", "loc-soma", "P-103", "SOMA Secure Lot", "South Beach · 0.6 mi away", 50, "any", 0, 0, "4.7", "GREAT VALUE", "photo-soma", ["Easy access", "24/7 access"]],
      ["spot-4", "loc-ferry", "P-104", "Ferry Building Parking", "Financial District · 0.3 mi away", 90, "car", 1, 0, "4.9", "GREAT LOCATION", "photo-ferry", ["Covered", "Accessible"]],
      ["spot-5", "loc-north", "P-105", "North Beach Garage", "North Beach · 0.8 mi away", 70, "ev", 1, 1, "4.6", "EV FRIENDLY", "photo-north", ["EV charging", "Covered"]],
      ["spot-6", "loc-civic", "P-106", "Civic Center Parking", "Civic Center · 0.7 mi away", 60, "any", 0, 0, "4.7", "EASY ACCESS", "photo-civic", ["Accessible", "Easy access"]],
      ["spot-7", "loc-rincon", "P-107", "Bay Street Garage", "Rincon Hill · 0.5 mi away", 100, "ev", 1, 1, "4.8", "EV FRIENDLY", "photo-bay", ["EV charging", "Covered"]],
      ["spot-8", "loc-rincon", "P-108", "Rincon Center Lot", "Rincon Hill · 0.4 mi away", 60, "bike", 0, 0, "4.6", "GREAT VALUE", "photo-rincon", ["Easy access", "Accessible"]]
    ];

    for (const s of seedSlots) {
      insertSlot.run(s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], s[8], s[9], s[10], s[11], JSON.stringify(s[12]), now);
    }
  }

  // Keep demo inventory details consistent when the database already exists.
  const inventoryDetails = [
    ["spot-1", "A-101", "Embarcadero Center Garage - Level 1", "Two Embarcadero Center, San Francisco", 80, "ev", 1, 1, ["Covered", "EV charging"]],
    ["spot-2", "V-204", "Union Square Valet - Level 2", "333 Post Street, San Francisco", 120, "any", 1, 0, ["Valet", "24/7 access"]],
    ["spot-3", "S-045", "SOMA Secure Garage - Level B1", "125 4th Street, San Francisco", 50, "any", 0, 0, ["Easy access", "24/7 access"]],
    ["spot-4", "F-112", "Ferry Building Garage - Level 1", "1 Ferry Building, San Francisco", 90, "car", 1, 0, ["Covered", "Accessible"]],
    ["spot-5", "N-208", "North Beach Garage - Level 2", "735 Vallejo Street, San Francisco", 70, "ev", 1, 1, ["EV charging", "Covered"]],
    ["spot-6", "C-103", "Civic Center Garage - Level 1", "355 McAllister Street, San Francisco", 60, "any", 0, 0, ["Accessible", "Easy access"]],
    ["spot-7", "R-307", "Bay Street Garage - Level 3", "400 Bay Street, San Francisco", 100, "ev", 1, 1, ["EV charging", "Covered"]],
    ["spot-8", "B-018", "Rincon Center Bike Zone", "121 Spear Street, San Francisco", 60, "bike", 0, 0, ["Easy access", "Bike rack"]]
  ];
  const updateInventory = db.prepare(`
    UPDATE parking_slots
    SET slot_number = ?, name = ?, address = ?, price = ?, vehicle_type = ?, covered = ?, ev = ?, amenities_json = ?
    WHERE id = ?
  `);
  for (const [id, slotNumber, name, address, price, vehicleType, covered, ev, amenities] of inventoryDetails) {
    updateInventory.run(slotNumber, name, address, price, vehicleType, covered, ev, JSON.stringify(amenities), id);
  }
}

function runInTransaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback errors
    }
    throw error;
  }
}

module.exports = {
  initDatabase,
  hashPassword,
  verifyPassword,
  hashToken,
  normalizePlate,
  runInTransaction
};
