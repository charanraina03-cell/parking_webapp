"use strict";

// ── STATE & CONFIG ────────────────────────────────────────────────────────────
const ACCESS_TOKEN_KEY = "parklane.booking-access-token";
const FAVORITES_KEY = "parklane.favorite-spots";

let currentUser = null;
let spots = [];
let locations = [];
let pricingRules = [];
let sortByPrice = false;
let selectedSpot = null;
let cameraStream = null;
let toastTimeout;
let pendingInstallPrompt = null;

// ── DOM HELPERS ───────────────────────────────────────────────────────────────
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

function getAccessToken() {
  let token = localStorage.getItem(ACCESS_TOKEN_KEY);
  if (!token) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    token = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(ACCESS_TOKEN_KEY, token);
  }
  return token;
}

function getFavorites() {
  try {
    const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) || "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}
const favorites = getFavorites();

function saveFavorites() {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favorites]));
  } catch {
    showToast("Favorites could not be saved.");
  }
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...options.headers
    }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(payload.error || "Request failed.");
    err.status = response.status;
    throw err;
  }
  return payload;
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toast.classList.remove("visible"), 3400);
}

function setupProgressiveWebApp() {
  const installButton = $("#btn-install-app");

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    pendingInstallPrompt = event;
    installButton.hidden = false;
  });

  installButton.addEventListener("click", async () => {
    if (!pendingInstallPrompt) return;
    await pendingInstallPrompt.prompt();
    await pendingInstallPrompt.userChoice;
    pendingInstallPrompt = null;
    installButton.hidden = true;
  });

  window.addEventListener("appinstalled", () => {
    installButton.hidden = true;
    pendingInstallPrompt = null;
    showToast("Parklane is installed on this device.");
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/service-worker.js").catch((error) => {
      console.error("Service worker registration failed:", error);
    });
  }
}

function localDateTimeValue(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function formatDateTime(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

function formatCurrency(amount) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0
  }).format(Number(amount || 0));
}

function statusBadge(status) {
  const clean = String(status || "unknown").toLowerCase();
  return `<span class="status-badge status-${escapeHtml(clean)}">${escapeHtml(clean.replace("_", " "))}</span>`;
}

// ── VIEW ROUTING ──────────────────────────────────────────────────────────────
function switchView(viewName) {
  const publicView = $("#view-public");
  const custView = $("#view-customer");
  const adminView = $("#view-admin");

  if (viewName === "admin") {
    if (!currentUser || currentUser.role !== "admin") {
      showToast("Administrator login required.");
      openAuthModal("admin-login");
      return;
    }
    publicView.hidden = true;
    custView.hidden = true;
    adminView.hidden = false;
    loadAdminOverview();
    loadAdminScannerStatus();
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }

  if (viewName === "customer") {
    if (!currentUser || currentUser.role !== "customer") {
      showToast("Please sign in as a customer.");
      openAuthModal("customer-login");
      return;
    }
    publicView.hidden = true;
    adminView.hidden = true;
    custView.hidden = false;
    loadCustomerDashboard();
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }

  custView.hidden = true;
  adminView.hidden = true;
  publicView.hidden = false;
  loadSpots();
}

function updateHeaderAuthUI() {
  const loggedOut = $("#logged-out-actions");
  const loggedIn = $("#logged-in-actions");
  const userPill = $("#header-user-pill");
  const dashBtn = $("#btn-open-dashboard");

  if (!currentUser) {
    loggedOut.hidden = false;
    loggedIn.hidden = true;
    return;
  }

  loggedOut.hidden = true;
  loggedIn.hidden = false;
  userPill.textContent = `${currentUser.name} (${currentUser.role.toUpperCase()})`;
  dashBtn.textContent = currentUser.role === "admin" ? "Admin Dashboard" : "My Dashboard";
}

// ── AUTH MODAL & FLOWS ────────────────────────────────────────────────────────
function showAuthAlert(message, type = "error") {
  const box = $("#auth-alert");
  box.textContent = message;
  box.className = `form-alert ${type}`;
  box.hidden = false;
}

function clearAuthAlert() {
  const box = $("#auth-alert");
  box.hidden = true;
  box.textContent = "";
}

function setAuthTab(tab) {
  clearAuthAlert();
  const authModal = $("#auth-modal").querySelector(".auth-modal");
  const adminBadge = $("#admin-login-badge");
  const isAdminLogin = tab === "admin-login";
  const isCustomerRegister = tab === "customer-register";
  $("#customer-login-form").hidden = isAdminLogin || isCustomerRegister;
  $("#admin-login-form").hidden = !isAdminLogin;
  $("#customer-register-form").hidden = !isCustomerRegister;
  $("#customer-login-actions").hidden = isAdminLogin || isCustomerRegister;
  authModal.classList.toggle("admin-auth-modal", isAdminLogin);
  adminBadge.hidden = !isAdminLogin;

  if (isAdminLogin) {
    $("#auth-modal-title").textContent = "Administrator Login";
    $("#auth-modal-desc").textContent = "Sign in with your administrator credentials to open the Admin Console.";
  } else if (isCustomerRegister) {
    $("#auth-modal-title").textContent = "Create Customer Account";
    $("#auth-modal-desc").textContent = "Register to reserve parking and manage your bookings.";
  } else {
    $("#auth-modal-title").textContent = "Customer Sign In";
    $("#auth-modal-desc").textContent = "Sign in to manage bookings, view live slots, and save vehicles.";
  }
}

function openAuthModal(tab = "customer-login") {
  setAuthTab(tab);
  $("#auth-modal").hidden = false;
  document.body.style.overflow = "hidden";
}

function closeAuthModal() {
  $("#auth-modal").hidden = true;
  document.body.style.overflow = "";
}

async function initAuth() {
  try {
    const data = await apiRequest("/api/auth/me");
    currentUser = data.user;
  } catch {
    currentUser = null;
  }
  updateHeaderAuthUI();
}

$("#btn-customer-login").addEventListener("click", () => openAuthModal("customer-login"));
$("#btn-admin-login").addEventListener("click", () => openAuthModal("admin-login"));
$("#btn-show-register").addEventListener("click", () => setAuthTab("customer-register"));
$("#btn-show-customer-login").addEventListener("click", () => setAuthTab("customer-login"));
$("#auth-modal-close").addEventListener("click", closeAuthModal);
$("#auth-modal").addEventListener("click", (e) => {
  if (e.target === $("#auth-modal")) closeAuthModal();
});
$("#customer-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearAuthAlert();
  try {
    const data = await apiRequest("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: $("#cust-login-email").value,
        password: $("#cust-login-password").value,
        expectedRole: "customer"
      })
    });
    currentUser = data.user;
    updateHeaderAuthUI();
    closeAuthModal();
    showToast(`Welcome back, ${currentUser.name}!`);
    switchView("customer");
  } catch (err) {
    showAuthAlert(err.message, "error");
  }
});

$("#customer-register-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearAuthAlert();
  try {
    const data = await apiRequest("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        name: $("#cust-register-name").value,
        email: $("#cust-register-email").value,
        password: $("#cust-register-password").value,
        phone: $("#cust-register-phone").value,
        vehicleNumber: $("#cust-register-plate").value,
        vehicleType: $("#cust-register-vehicle-type").value
      })
    });
    currentUser = data.user;
    $("#customer-register-form").reset();
    updateHeaderAuthUI();
    closeAuthModal();
    showToast(`Welcome to Parklane, ${currentUser.name}!`);
    switchView("customer");
  } catch (err) {
    showAuthAlert(err.message, "error");
  }
});

$("#admin-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearAuthAlert();
  try {
    const data = await apiRequest("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: $("#admin-login-email").value,
        password: $("#admin-login-password").value,
        expectedRole: "admin"
      })
    });
    currentUser = data.user;
    updateHeaderAuthUI();
    closeAuthModal();
    showToast("Signed in to Admin Console.");
    switchView("admin");
  } catch (err) {
    showAuthAlert(err.message, "error");
  }
});

$("#btn-logout").addEventListener("click", async () => {
  try {
    await apiRequest("/api/auth/logout", { method: "POST" });
  } catch {
    // ignore
  }
  stopCamera();
  currentUser = null;
  updateHeaderAuthUI();
  switchView("public");
  showToast("Logged out successfully.");
});

$("#btn-open-dashboard").addEventListener("click", () => {
  if (!currentUser) return openAuthModal("customer-login");
  switchView(currentUser.role === "admin" ? "admin" : "customer");
});

$("#brand-home").addEventListener("click", (e) => {
  e.preventDefault();
  switchView("public");
});

// ── PUBLIC PARKING SEARCH & LIVE SLOTS ────────────────────────────────────────
const arrivalInput = $("#arrival-input");
const departureInput = $("#departure-input");
const locationSelect = $("#location-select");
const vehicleTypeSelect = $("#vehicle-type-select");
const locationInput = $("#location-input");
const priceFilter = $("#price-filter");
const coveredFilter = $("#covered-filter");
const evFilter = $("#ev-filter");
const availableOnlyFilter = $("#available-only-filter");
const sortButton = $("#sort-button");
const spotGrid = $("#spot-grid");

function initSearchDefaults() {
  const now = new Date();
  now.setMinutes(Math.ceil(now.getMinutes() / 15) * 15, 0, 0);
  arrivalInput.value = localDateTimeValue(now);
  arrivalInput.min = arrivalInput.value;
  const dep = new Date(now.getTime() + 2 * 60 * 60_000);
  departureInput.value = localDateTimeValue(dep);
  departureInput.min = localDateTimeValue(new Date(now.getTime() + 30 * 60_000));
  $("#current-year").textContent = new Date().getFullYear();

  const custArr = $("#cust-arrival");
  const custDep = $("#cust-departure");
  if (custArr && custDep) {
    custArr.value = arrivalInput.value;
    custArr.min = arrivalInput.min;
    custDep.value = departureInput.value;
    custDep.min = departureInput.min;
  }
}

async function loadLocationsAndPricing() {
  try {
    const [locRes, priceRes] = await Promise.all([
      apiRequest("/api/locations"),
      apiRequest("/api/pricing")
    ]);
    locations = locRes.locations || [];
    pricingRules = priceRes.pricing || [];

    const optionsHtml = '<option value="all">All San Francisco Locations</option>' +
      locations.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join("");
    locationSelect.innerHTML = optionsHtml;
    if ($("#cust-location-select")) $("#cust-location-select").innerHTML = optionsHtml;
  } catch (err) {
    console.error("Failed to load locations/pricing:", err.message);
  }
}

function selectedWindow(arrEl = arrivalInput, depEl = departureInput) {
  return {
    arrival: new Date(arrEl.value).toISOString(),
    departure: new Date(depEl.value).toISOString()
  };
}

function spotCardTemplate(spot) {
  const tags = (spot.amenities || []).map((a) => `<span class="spot-tag">${escapeHtml(a)}</span>`).join("");
  const isSaved = favorites.has(spot.id);
  const canBook = spot.available;
  return `
    <article class="spot-card" id="${escapeHtml(spot.id)}">
      <div class="spot-photo ${escapeHtml(spot.photo)}">
        <span class="photo-label">${escapeHtml(spot.label)}</span>
        <button class="favorite-button" type="button" aria-label="Toggle favorite" aria-pressed="${isSaved}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 8.8c0 4.5-8.8 10-8.8 10s-8.8-5.5-8.8-10a4.5 4.5 0 0 1 8.8-1.6 4.5 4.5 0 0 1 8.8 1.6Z"/></svg>
        </button>
      </div>
      <div class="spot-info">
        <div class="spot-slot-header">
          <span class="slot-code-pill">${escapeHtml(spot.slotNumber)}</span>
          ${statusBadge(spot.available ? "available" : spot.status)}
        </div>
        <div class="spot-title-row">
          <h3 class="spot-title">${escapeHtml(spot.name)}</h3>
          <span class="rating">${escapeHtml(spot.rating)}</span>
        </div>
        <p class="spot-address">${escapeHtml(spot.address)} · Type: ${escapeHtml(spot.vehicleType.toUpperCase())}</p>
        <div class="spot-tags">${tags}</div>
        <div class="spot-bottom">
          <div class="spot-price">${formatCurrency(spot.price)}<span>/ hour</span></div>
          <button class="reserve-button" type="button" data-reserve="${escapeHtml(spot.id)}" ${canBook ? "" : "disabled"}>
            ${canBook ? "Book Slot" : escapeHtml(spot.status)}
          </button>
        </div>
      </div>
    </article>
  `;
}

function filteredSpots() {
  const query = locationInput.value.trim().toLowerCase();
  const maxPrice = priceFilter.value === "all" ? Infinity : Number(priceFilter.value);
  let matches = spots.filter((spot) => {
    const matchesText = !query || `${spot.slotNumber} ${spot.name} ${spot.address} ${(spot.amenities || []).join(" ")}`.toLowerCase().includes(query);
    return matchesText
      && spot.price <= maxPrice
      && (!availableOnlyFilter.matches('[aria-pressed="true"]') || spot.available)
      && (!coveredFilter.matches('[aria-pressed="true"]') || spot.covered)
      && (!evFilter.matches('[aria-pressed="true"]') || spot.ev);
  });
  if (sortByPrice) matches = [...matches].sort((a, b) => a.price - b.price);
  return matches;
}

function renderSpots() {
  const matches = filteredSpots();
  spotGrid.setAttribute("aria-busy", "false");
  spotGrid.innerHTML = matches.length
    ? matches.map(spotCardTemplate).join("")
    : `<div class="empty-state">
        <h3>No parking slots available</h3>
        <p>Try another time window, location, or reset your filters.</p>
      </div>`;

  const avail = spots.filter((s) => s.available).length;
  const resv = spots.filter((s) => !s.available && s.status === "reserved").length;
  const occ = spots.filter((s) => s.status === "occupied").length;
  const maint = spots.filter((s) => s.status === "maintenance").length;

  $("#count-available").textContent = avail;
  $("#count-reserved").textContent = resv;
  $("#count-occupied").textContent = occ;
  $("#count-maintenance").textContent = maint;

  $("#results-count").textContent = `${matches.length} ${matches.length === 1 ? "slot" : "slots"} shown · ${avail} available for selected window`;

  const openBays = spots.filter((s) => s.available);
  const openBaysCount = $("#open-bays-count");
  const openBaysList = $("#open-bays-list");
  openBaysCount.textContent = `${openBays.length} open ${openBays.length === 1 ? "bay" : "bays"}`;
  openBaysList.innerHTML = openBays.length
    ? openBays.slice(0, 6).map((spot) => `
        <button type="button" class="open-bay-card" data-reserve="${escapeHtml(spot.id)}">
          <span class="open-bay-code">${escapeHtml(spot.slotNumber)}</span>
          <span class="open-bay-location">
            <strong>${escapeHtml(spot.name)}</strong>
            <small>${escapeHtml(spot.address)}</small>
          </span>
          <span class="open-bay-price">${formatCurrency(spot.price)}<small>/hr</small></span>
        </button>
      `).join("")
    : '<div class="open-bays-empty">No open bays match the selected window and filters.</div>';

  $$(".map-marker").forEach((marker) => {
    const spot = spots.find((item) => item.id === marker.dataset.spot);
    marker.hidden = !spot || !spot.available || !matches.some((item) => item.id === spot.id);
    if (spot) {
      marker.textContent = `${spot.slotNumber} · ${formatCurrency(spot.price)}`;
      marker.setAttribute("aria-label", `View ${spot.slotNumber} ${spot.name}, ${spot.address}`);
    }
  });
}

async function loadSpots() {
  spotGrid.setAttribute("aria-busy", "true");
  spotGrid.innerHTML = '<p class="loading-state">Checking live slot availability…</p>';
  try {
    const { arrival, departure } = selectedWindow();
    const params = new URLSearchParams({ arrival, departure });
    if (locationSelect.value && locationSelect.value !== "all") params.set("locationId", locationSelect.value);
    if (vehicleTypeSelect.value && vehicleTypeSelect.value !== "all") params.set("vehicleType", vehicleTypeSelect.value);
    const payload = await apiRequest(`/api/spots?${params}`);
    spots = payload.spots || [];
    renderSpots();
  } catch (err) {
    spotGrid.setAttribute("aria-busy", "false");
    spotGrid.innerHTML = `<div class="empty-state" role="alert"><h3>Unable to load slots</h3><p>${escapeHtml(err.message)}</p></div>`;
    $("#results-count").textContent = err.message;
  }
}

$("#search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (new Date(departureInput.value) <= new Date(arrivalInput.value)) {
    showToast("Exit time must be after entry time.");
    return;
  }
  loadSpots();
  $("#results-title").scrollIntoView({ behavior: "smooth", block: "start" });
});

$("#refresh-spots-btn").addEventListener("click", loadSpots);
locationInput.addEventListener("input", renderSpots);
priceFilter.addEventListener("change", renderSpots);
[availableOnlyFilter, coveredFilter, evFilter].forEach((btn) => {
  btn.addEventListener("click", () => {
    btn.setAttribute("aria-pressed", String(btn.getAttribute("aria-pressed") !== "true"));
    renderSpots();
  });
});
sortButton.addEventListener("click", () => {
  sortByPrice = !sortByPrice;
  sortButton.querySelector("span").textContent = sortByPrice ? "Price: low to high" : "Slot #";
  renderSpots();
});
$("#reset-filters").addEventListener("click", () => {
  locationInput.value = "";
  locationSelect.value = "all";
  vehicleTypeSelect.value = "all";
  priceFilter.value = "all";
  [availableOnlyFilter, coveredFilter, evFilter].forEach((b) => b.setAttribute("aria-pressed", "false"));
  sortByPrice = false;
  sortButton.querySelector("span").textContent = "Slot #";
  loadSpots();
});

document.addEventListener("click", (e) => {
  const fav = e.target.closest(".favorite-button");
  if (fav) {
    const card = fav.closest(".spot-card");
    if (!card) return;
    if (favorites.has(card.id)) {
      favorites.delete(card.id);
      showToast("Removed from favorites");
    } else {
      favorites.add(card.id);
      showToast("Saved to favorites");
    }
    saveFavorites();
    renderSpots();
    return;
  }

  const marker = e.target.closest(".map-marker");
  if (marker) {
    const card = document.getElementById(marker.dataset.spot);
    if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }

  const reserveBtn = e.target.closest("[data-reserve]");
  if (reserveBtn && !reserveBtn.disabled) {
    const spot = spots.find((s) => s.id === reserveBtn.dataset.reserve);
    if (spot) openBookingModal(spot);
  }
});

// ── BOOKING & TIME-SLOT MODAL ─────────────────────────────────────────────────
const bookingModal = $("#booking-modal");
const bookingForm = $("#booking-form");

function computeEstimatedTotal(spot, vehicleType, arrIso, depIso) {
  const rule = pricingRules.find((r) => r.vehicle_type === vehicleType) || { multiplier: 1, base_fee: 0 };
  const hours = Math.max(1, Math.ceil((Date.parse(depIso) - Date.parse(arrIso)) / 3_600_000));
  const total = Math.round((hours * spot.price * rule.multiplier + rule.base_fee) * 100) / 100;
  return { hours, multiplier: rule.multiplier, total };
}

function updateBookingSummary() {
  if (!selectedSpot) return;
  const { arrival, departure } = selectedWindow();
  const vType = $("#booking-vehicle-type").value;
  const { hours, multiplier, total } = computeEstimatedTotal(selectedSpot, vType, arrival, departure);
  $("#booking-summary").innerHTML = `
    <div class="summary-row"><span>Parking Slot</span><strong>${escapeHtml(selectedSpot.slotNumber)} — ${escapeHtml(selectedSpot.name)}</strong></div>
    <div class="summary-row"><span>Entry</span><strong>${escapeHtml(formatDateTime(arrival))}</strong></div>
    <div class="summary-row"><span>Exit</span><strong>${escapeHtml(formatDateTime(departure))}</strong></div>
    <div class="summary-row"><span>Duration &amp; Rate</span><strong>${hours} hr × ${formatCurrency(selectedSpot.price)}/hr (${multiplier}x)</strong></div>
    <div class="summary-row"><span>Estimated Total</span><strong>${formatCurrency(total)}</strong></div>
  `;
}

async function loadSpotTimeSlots(slotId, dateStr) {
  const grid = $("#timeslot-grid");
  grid.innerHTML = '<span class="muted-note">Loading hourly slots…</span>';
  try {
    const data = await apiRequest(`/api/spots/${encodeURIComponent(slotId)}/timeslots?date=${encodeURIComponent(dateStr)}`);
    grid.innerHTML = data.timeSlots.map((ts) => `
      <button type="button" class="timeslot-chip ts-${escapeHtml(ts.status)}"
        data-ts-start="${escapeHtml(ts.startIso)}" data-ts-end="${escapeHtml(ts.endIso)}"
        ${ts.status === "available" ? "" : "disabled"}
        title="${escapeHtml(ts.label)} (${escapeHtml(ts.status)})">
        ${escapeHtml(ts.label)}
      </button>
    `).join("");
  } catch (err) {
    grid.innerHTML = `<span class="muted-note">${escapeHtml(err.message)}</span>`;
  }
}

function openBookingModal(spot) {
  selectedSpot = spot;
  bookingForm.hidden = false;
  bookingForm.reset();
  $("#timeslot-section").hidden = false;
  $("#booking-facility-details").hidden = false;

  if (currentUser) {
    $("#customer-name").value = currentUser.name || "";
    $("#vehicle-number").value = currentUser.vehicleNumber || "";
    $("#booking-vehicle-type").value = currentUser.vehicleType || "car";
  }

  $("#modal-kicker").textContent = `SLOT ${spot.slotNumber}`;
  $("#modal-title").textContent = `Reserve ${spot.name}`;
  $("#modal-description").textContent = `${spot.address}. Pick an available hourly window below or use your selected search times.`;
  $("#modal-footnote").textContent = "Instant confirmation · Unique booking ID generated";
  $("#booking-facility-name").textContent = spot.name;
  $("#booking-facility-bay").textContent = spot.slotNumber;
  $("#booking-facility-type").textContent = spot.vehicleType === "any"
    ? "All vehicles"
    : `${spot.vehicleType.toUpperCase()}${spot.covered ? " · Covered" : ""}${spot.ev ? " · EV charging" : ""}`;

  const dateVal = arrivalInput.value ? arrivalInput.value.slice(0, 10) : new Date().toISOString().slice(0, 10);
  $("#timeslot-date").value = dateVal;
  loadSpotTimeSlots(spot.id, dateVal);

  updateBookingSummary();
  $("#confirm-booking").disabled = false;
  $("#confirm-booking").textContent = "Confirm Reservation";
  bookingModal.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeBookingModal() {
  bookingModal.hidden = true;
  document.body.style.overflow = "";
}

$("#modal-close").addEventListener("click", closeBookingModal);
bookingModal.addEventListener("click", (e) => {
  if (e.target === bookingModal) closeBookingModal();
});
$("#booking-vehicle-type").addEventListener("change", updateBookingSummary);
$("#timeslot-date").addEventListener("change", (e) => {
  if (selectedSpot) loadSpotTimeSlots(selectedSpot.id, e.target.value);
});
$("#timeslot-grid").addEventListener("click", (e) => {
  const chip = e.target.closest(".timeslot-chip.ts-available");
  if (!chip) return;
  const start = new Date(chip.dataset.tsStart);
  const end = new Date(start.getTime() + 2 * 3600_000);
  arrivalInput.value = localDateTimeValue(start);
  departureInput.value = localDateTimeValue(end);
  updateBookingSummary();
  showToast(`Selected window starting ${chip.textContent.trim()}`);
});

bookingForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!selectedSpot) return;
  const btn = $("#confirm-booking");
  btn.disabled = true;
  btn.textContent = "Saving reservation…";
  try {
    const { arrival, departure } = selectedWindow();
    const payOption = $("#booking-payment-method").value;
    const payload = await apiRequest("/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        spotId: selectedSpot.id,
        customerName: $("#customer-name").value,
        vehicleNumber: $("#vehicle-number").value,
        vehicleType: $("#booking-vehicle-type").value,
        arrival,
        departure,
        payNow: payOption !== "pay_later",
        paymentMethod: payOption === "pay_later" ? "online" : payOption,
        accessToken: getAccessToken()
      })
    });

    const b = payload.booking;
    $("#modal-kicker").textContent = "RESERVATION CONFIRMED";
    $("#modal-title").textContent = `Booking ${b.bookingCode}`;
    $("#modal-description").textContent = "Your parking slot is reserved. Present your booking code or vehicle plate at entry.";
    $("#timeslot-section").hidden = true;
    $("#booking-facility-details").hidden = true;
    $("#booking-summary").innerHTML = `
      <div class="summary-row"><span>Booking ID</span><strong>${escapeHtml(b.bookingCode)}</strong></div>
      <div class="summary-row"><span>Slot</span><strong>${escapeHtml(b.slotNumber)} — ${escapeHtml(b.spotName)}</strong></div>
      <div class="summary-row"><span>Vehicle</span><strong>${escapeHtml(b.vehicleNumber)} (${escapeHtml(b.vehicleType.toUpperCase())})</strong></div>
      <div class="summary-row"><span>Window</span><strong>${escapeHtml(formatDateTime(b.arrival))} – ${escapeHtml(formatDateTime(b.departure))}</strong></div>
      <div class="summary-row"><span>Total Amount</span><strong>${formatCurrency(b.totalAmount)} (${escapeHtml(b.paymentStatus)})</strong></div>
    `;
    bookingForm.hidden = true;
    showToast("Parking slot booked successfully!");
    loadSpots();
    if (currentUser && currentUser.role === "customer") loadCustomerBookings();
  } catch (err) {
    btn.disabled = false;
    btn.textContent = "Confirm Reservation";
    showToast(err.message);
  }
});

// ── CUSTOMER DASHBOARD ────────────────────────────────────────────────────────
$$("[data-cust-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.custTab;
    $$("[data-cust-tab]").forEach((b) => b.classList.toggle("active", b === btn));
    $$("#view-customer .dash-panel").forEach((p) => {
      p.hidden = p.id !== `cust-tab-${tab}`;
    });
    if (tab === "book") loadCustomerSpotSearch();
  });
});

$("#cust-back-public").addEventListener("click", () => switchView("public"));
$("#cust-quick-book").addEventListener("click", () => {
  $(`[data-cust-tab="book"]`).click();
});

async function loadCustomerDashboard() {
  if (!currentUser) return;
  $("#cust-sidebar-name").textContent = currentUser.name;
  $("#cust-sidebar-email").textContent = currentUser.email;
  $("#cust-welcome-title").textContent = `Welcome, ${currentUser.name}`;
  $("#cust-kpi-plate").textContent = currentUser.vehicleNumber || "Not set";

  $("#prof-name").value = currentUser.name || "";
  $("#prof-email").value = currentUser.email || "";
  $("#prof-phone").value = currentUser.phone || "";
  $("#prof-vehicle-number").value = currentUser.vehicleNumber || "";
  $("#prof-vehicle-type").value = currentUser.vehicleType || "car";

  await loadCustomerBookings();
  await loadCustomerSpotSearch();
}

async function loadCustomerBookings() {
  try {
    const data = await apiRequest("/api/bookings");
    const all = data.bookings || [];
    const active = all.filter((b) => b.status === "active" || b.status === "checked_in");
    const history = all.filter((b) => b.status === "completed" || b.status === "cancelled");

    $("#cust-kpi-active").textContent = active.length;
    $("#cust-kpi-completed").textContent = all.filter((b) => b.status === "completed").length;

    const renderList = (items, allowActions) => {
      if (!items.length) return '<div class="empty-state"><p>No bookings found in this section.</p></div>';
      return `<table class="data-table">
        <thead><tr><th>Code</th><th>Slot</th><th>Vehicle</th><th>Time Window</th><th>Amount</th><th>Payment</th><th>Status</th>${allowActions ? "<th>Actions</th>" : ""}</tr></thead>
        <tbody>${items.map((b) => `
          <tr>
            <td><strong>${escapeHtml(b.bookingCode)}</strong></td>
            <td>${escapeHtml(b.slotNumber)} · ${escapeHtml(b.spotName)}</td>
            <td>${escapeHtml(b.vehicleNumber)}</td>
            <td>${escapeHtml(formatDateTime(b.arrival))} → ${escapeHtml(formatDateTime(b.departure))}</td>
            <td>${formatCurrency(b.totalAmount)}</td>
            <td>${statusBadge(b.paymentStatus)}</td>
            <td>${statusBadge(b.status)}</td>
            ${allowActions ? `<td class="table-actions">
              ${b.paymentStatus === "pending" && b.status === "active" ? `<button class="btn btn-primary btn-sm" data-pay-booking="${escapeHtml(b.id)}">Pay Now</button>` : ""}
              ${b.status === "active" ? `<button class="btn btn-danger btn-sm" data-cancel-booking="${escapeHtml(b.id)}">Cancel</button>` : ""}
            </td>` : ""}
          </tr>
        `).join("")}</tbody>
      </table>`;
    };

    $("#cust-overview-bookings").innerHTML = renderList(active, true);
    $("#cust-active-bookings-list").innerHTML = renderList(active, true);
    $("#cust-history-list").innerHTML = renderList(history, false);
  } catch (err) {
    showToast(err.message);
  }
}

async function loadCustomerSpotSearch() {
  const arr = $("#cust-arrival").value ? new Date($("#cust-arrival").value).toISOString() : selectedWindow().arrival;
  const dep = $("#cust-departure").value ? new Date($("#cust-departure").value).toISOString() : selectedWindow().departure;
  const loc = $("#cust-location-select").value;
  const params = new URLSearchParams({ arrival: arr, departure: dep });
  if (loc && loc !== "all") params.set("locationId", loc);
  try {
    const data = await apiRequest(`/api/spots?${params}`);
    spots = data.spots || [];
    $("#cust-kpi-available").textContent = spots.filter((s) => s.available).length;
    $("#cust-spot-grid").innerHTML = spots.length
      ? spots.map(spotCardTemplate).join("")
      : '<div class="empty-state"><p>No slots available for this window.</p></div>';
  } catch (err) {
    showToast(err.message);
  }
}

$("#cust-search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  arrivalInput.value = $("#cust-arrival").value;
  departureInput.value = $("#cust-departure").value;
  loadCustomerSpotSearch();
});

$("#cust-profile-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const res = await apiRequest("/api/auth/profile", {
      method: "PATCH",
      body: JSON.stringify({
        name: $("#prof-name").value,
        phone: $("#prof-phone").value,
        vehicleNumber: $("#prof-vehicle-number").value,
        vehicleType: $("#prof-vehicle-type").value
      })
    });
    currentUser = res.user;
    updateHeaderAuthUI();
    $("#cust-sidebar-name").textContent = currentUser.name;
    $("#cust-kpi-plate").textContent = currentUser.vehicleNumber || "Not set";
    showToast("Profile updated.");
  } catch (err) {
    showToast(err.message);
  }
});

document.addEventListener("click", async (e) => {
  const payBtn = e.target.closest("[data-pay-booking]");
  if (payBtn) {
    try {
      await apiRequest(`/api/bookings/${encodeURIComponent(payBtn.dataset.payBooking)}/pay`, {
        method: "POST",
        body: JSON.stringify({ method: "upi" })
      });
      showToast("Payment recorded!");
      loadCustomerBookings();
    } catch (err) {
      showToast(err.message);
    }
  }

  const cancelBtn = e.target.closest("[data-cancel-booking]");
  if (cancelBtn) {
    if (!window.confirm("Are you sure you want to cancel this reservation?")) return;
    try {
      await apiRequest(`/api/bookings/${encodeURIComponent(cancelBtn.dataset.cancelBooking)}`, {
        method: "DELETE",
        body: JSON.stringify({})
      });
      showToast("Booking cancelled and slot released.");
      loadCustomerBookings();
      loadSpots();
    } catch (err) {
      showToast(err.message);
    }
  }
});

// ── ADMIN DASHBOARD ───────────────────────────────────────────────────────────
$$("[data-admin-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.adminTab;
    $$("[data-admin-tab]").forEach((b) => b.classList.toggle("active", b === btn));
    $$("#view-admin .dash-panel").forEach((p) => {
      p.hidden = p.id !== `admin-tab-${tab}`;
    });
    if (tab === "overview") loadAdminOverview();
    if (tab === "scanner") loadAdminScannerTab();
    if (tab === "slots") loadAdminSlots();
    if (tab === "locations") loadAdminLocations();
    if (tab === "bookings") loadAdminBookings();
    if (tab === "customers") loadAdminCustomers();
    if (tab === "pricing") loadAdminPricingAndTx();
    if (tab === "reports") loadAdminReports();
  });
});

$("#admin-back-public").addEventListener("click", () => switchView("public"));
$("#admin-refresh-overview").addEventListener("click", loadAdminOverview);
$("#goto-scanner-btn").addEventListener("click", () => $(`[data-admin-tab="scanner"]`).click());

async function loadAdminOverview() {
  try {
    const [ov, active, transactions] = await Promise.all([
      apiRequest("/api/admin/overview"),
      apiRequest("/api/admin/entries/active"),
      apiRequest("/api/admin/transactions")
    ]);
    const o = ov.overview;
    $("#kpi-total-slots").textContent = o.totalSlots;
    $("#kpi-available-slots").textContent = o.availableSlots;
    $("#kpi-occupied-slots").textContent = o.occupiedSlots;
    $("#kpi-reserved-slots").textContent = o.reservedSlots;
    $("#kpi-customers").textContent = o.totalCustomers;
    $("#kpi-active-bookings").textContent = o.activeBookings;
    $("#kpi-today-entries").textContent = o.todayEntries;
    $("#kpi-today-exits").textContent = o.todayExits;
    $("#kpi-today-revenue").textContent = formatCurrency(o.todayRevenue);
    $("#admin-dashboard-date").textContent = new Intl.DateTimeFormat("en-IN", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    }).format(new Date());

    const utilization = o.totalSlots ? Math.round((o.occupiedSlots / o.totalSlots) * 100) : 0;
    $("#admin-utilization").textContent = `${utilization}%`;
    $("#admin-utilization-ring").style.setProperty("--utilization", `${utilization}%`);
    $("#admin-capacity-status").textContent = utilization >= 85
      ? "High demand"
      : utilization >= 50
        ? "Busy"
        : "Normal";
    $("#capacity-available").textContent = o.availableSlots;
    $("#capacity-occupied").textContent = o.occupiedSlots;
    $("#capacity-reserved").textContent = o.reservedSlots;
    $("#capacity-maintenance").textContent = o.maintenanceSlots || 0;
    $("#operations-entries").textContent = o.todayEntries;
    $("#operations-exits").textContent = o.todayExits;
    $("#operations-active").textContent = active.tickets ? active.tickets.length : 0;
    $("#operations-revenue").textContent = formatCurrency(o.todayRevenue);

    $("#admin-sidebar-name").textContent = currentUser.name;
    $("#admin-sidebar-email").textContent = currentUser.email;

    const tickets = active.tickets || [];
    $("#admin-overview-parked").innerHTML = tickets.length
      ? renderTicketsTable(tickets, true)
      : '<div class="empty-state"><p>No vehicles currently parked inside.</p></div>';
  } catch (err) {
    showToast(err.message);
  }
}

// ── VEHICLE ENTRY / EXIT & ANPR SCANNER ───────────────────────────────────────
async function loadAdminScannerStatus() {
  try {
    const st = await apiRequest("/api/admin/scanner/status");
    const banner = $("#anpr-status-banner");
    banner.textContent = st.message;
    banner.className = st.externalAnprConfigured ? "alert-banner ok" : "alert-banner";
  } catch {
    // ignore
  }
}

async function loadAdminScannerTab() {
  await loadAdminScannerStatus();
  try {
    const [slotsRes, activeRes, historyRes] = await Promise.all([
      apiRequest("/api/admin/slots"),
      apiRequest("/api/admin/entries/active"),
      apiRequest("/api/admin/entries/history")
    ]);
    const available = (slotsRes.slots || []).filter((s) => s.status === "available");
    $("#entry-slot-select").innerHTML = '<option value="">Auto-assign / Match Booking</option>' +
      available.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.slotNumber)} — ${escapeHtml(s.name)} (${formatCurrency(s.price)}/hr)</option>`).join("");

    $("#admin-active-tickets-table").innerHTML = (activeRes.tickets || []).length
      ? renderTicketsTable(activeRes.tickets, true)
      : '<div class="empty-state"><p>No vehicles currently parked.</p></div>';

    $("#admin-exit-history-table").innerHTML = (historyRes.tickets || []).length
      ? renderTicketsTable(historyRes.tickets, false)
      : '<div class="empty-state"><p>No completed exits yet.</p></div>';
  } catch (err) {
    showToast(err.message);
  }
}

function renderTicketsTable(tickets, isActive) {
  return `<table class="data-table">
    <thead><tr><th>Ticket</th><th>Plate</th><th>Slot</th><th>Method</th><th>Entry Time</th>${isActive ? "<th>Action</th>" : "<th>Exit Time</th><th>Duration</th><th>Fee</th>"}</tr></thead>
    <tbody>${tickets.map((t) => `
      <tr>
        <td><strong>${escapeHtml(t.ticketCode)}</strong></td>
        <td>${escapeHtml(t.vehicleNumber)} (${escapeHtml(t.vehicleType.toUpperCase())})</td>
        <td>${escapeHtml(t.slotNumber)} · ${escapeHtml(t.spotName)}</td>
        <td>${escapeHtml(t.scanMethod)}</td>
        <td>${escapeHtml(formatDateTime(t.entryTime))}</td>
        ${isActive
          ? `<td><button class="btn btn-primary btn-sm" data-quick-exit="${escapeHtml(t.ticketCode)}">Check Out</button></td>`
          : `<td>${escapeHtml(formatDateTime(t.exitTime))}</td><td>${t.durationMinutes || 0} min</td><td><strong>${formatCurrency(t.feeAmount)}</strong></td>`}
      </tr>
    `).join("")}</tbody>
  </table>`;
}

$$("[data-gate-mode]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const mode = btn.dataset.gateMode;
    $$("[data-gate-mode]").forEach((b) => b.classList.toggle("active", b === btn));
    $("#gate-entry-form").hidden = mode !== "entry";
    $("#gate-exit-form").hidden = mode !== "exit";
    $("#gate-ticket-output").hidden = true;
  });
});

async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast("Camera API is not supported in this browser. Use manual plate entry.");
    return;
  }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    const video = $("#anpr-video");
    video.srcObject = cameraStream;
    video.hidden = false;
    $("#camera-placeholder").hidden = true;
    $("#btn-start-camera").hidden = true;
    $("#btn-stop-camera").hidden = false;
    $("#entry-scan-method").value = "camera_anpr";
  } catch (err) {
    showToast(`Camera unavailable (${err.message}). Using manual entry fallback.`);
  }
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => t.stop());
    cameraStream = null;
  }
  const video = $("#anpr-video");
  if (video) {
    video.srcObject = null;
    video.hidden = true;
  }
  if ($("#camera-placeholder")) $("#camera-placeholder").hidden = false;
  if ($("#btn-start-camera")) $("#btn-start-camera").hidden = false;
  if ($("#btn-stop-camera")) $("#btn-stop-camera").hidden = true;
}

$("#btn-start-camera").addEventListener("click", startCamera);
$("#btn-stop-camera").addEventListener("click", stopCamera);

$("#btn-capture-frame").addEventListener("click", async () => {
  const resultEl = $("#anpr-capture-result");
  resultEl.textContent = "Checking ANPR OCR service…";
  try {
    const res = await apiRequest("/api/admin/scanner/ocr", {
      method: "POST",
      body: JSON.stringify({})
    });
    if (res.plate) {
      $("#entry-plate").value = res.plate;
      $("#exit-identifier").value = res.plate;
      resultEl.textContent = `Detected plate: ${res.plate}`;
    } else {
      resultEl.textContent = res.message || "Enter plate manually below.";
    }
  } catch (err) {
    resultEl.textContent = err.message;
  }
});

$("#gate-entry-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const data = await apiRequest("/api/admin/entries", {
      method: "POST",
      body: JSON.stringify({
        vehicleNumber: $("#entry-plate").value,
        vehicleType: $("#entry-vehicle-type").value,
        scanMethod: $("#entry-scan-method").value,
        slotId: $("#entry-slot-select").value || undefined
      })
    });
    const t = data.ticket;
    const box = $("#gate-ticket-output");
    box.hidden = false;
    box.innerHTML = `
      <h4>Parking Entry Ticket Issued</h4>
      <div class="ticket-row"><span>Ticket Code</span><strong>${escapeHtml(t.ticketCode)}</strong></div>
      <div class="ticket-row"><span>Vehicle Plate</span><strong>${escapeHtml(t.vehicleNumber)}</strong></div>
      <div class="ticket-row"><span>Assigned Slot</span><strong>${escapeHtml(t.slotNumber)} — ${escapeHtml(t.spotName)}</strong></div>
      <div class="ticket-row"><span>Booking Match</span><strong>${data.matchedBooking ? escapeHtml(data.matchedBooking.bookingCode) : "Walk-in"}</strong></div>
      <div class="ticket-row"><span>Entry Time</span><strong>${escapeHtml(formatDateTime(t.entryTime))}</strong></div>
    `;
    $("#gate-entry-form").reset();
    showToast(`Ticket ${t.ticketCode} issued for slot ${t.slotNumber}.`);
    loadAdminScannerTab();
    loadAdminOverview();
  } catch (err) {
    showToast(err.message);
  }
});

async function processExit(identifier, paymentMethod = "cash") {
  try {
    const isTicket = /^TKT-/i.test(identifier.trim());
    const data = await apiRequest("/api/admin/exits", {
      method: "POST",
      body: JSON.stringify({
        ...(isTicket ? { ticketCode: identifier } : { vehicleNumber: identifier }),
        paymentMethod
      })
    });
    const r = data.receipt;
    const box = $("#gate-ticket-output");
    box.hidden = false;
    box.innerHTML = `
      <h4>Final Parking Receipt</h4>
      <div class="ticket-row"><span>Ticket Code</span><strong>${escapeHtml(r.ticketCode)}</strong></div>
      <div class="ticket-row"><span>Vehicle Plate</span><strong>${escapeHtml(r.vehicleNumber)}</strong></div>
      <div class="ticket-row"><span>Released Slot</span><strong>${escapeHtml(r.slotNumber)} (Now Available)</strong></div>
      <div class="ticket-row"><span>Duration</span><strong>${r.durationMinutes} minutes</strong></div>
      <div class="ticket-row"><span>Total Fee Paid</span><strong>${formatCurrency(r.feeAmount)}</strong></div>
    `;
    showToast(`Vehicle checked out. Slot ${r.slotNumber} is now available.`);
    loadAdminScannerTab();
    loadAdminOverview();
  } catch (err) {
    showToast(err.message);
  }
}

$("#gate-exit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  await processExit($("#exit-identifier").value, $("#exit-payment-method").value);
  $("#gate-exit-form").reset();
});

document.addEventListener("click", (e) => {
  const quickExit = e.target.closest("[data-quick-exit]");
  if (quickExit) {
    processExit(quickExit.dataset.quickExit, "cash");
  }
});

// ── ADMIN SLOTS, LOCATIONS, BOOKINGS, CUSTOMERS, PRICING, REPORTS ─────────────
async function loadAdminSlots() {
  try {
    const [slotsRes, locRes] = await Promise.all([
      apiRequest("/api/admin/slots"),
      apiRequest("/api/admin/locations")
    ]);
    locations = locRes.locations || [];
    const list = slotsRes.slots || [];
    $("#admin-slots-table").innerHTML = `<table class="data-table">
      <thead><tr><th>Slot #</th><th>Name</th><th>Location</th><th>Type</th><th>Rate</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${list.map((s) => `
        <tr>
          <td><strong>${escapeHtml(s.slotNumber)}</strong></td>
          <td>${escapeHtml(s.name)}</td>
          <td>${escapeHtml(s.locationName)}</td>
          <td>${escapeHtml(s.vehicleType.toUpperCase())}</td>
          <td>${formatCurrency(s.price)}/hr</td>
          <td>${statusBadge(s.status)}</td>
          <td class="table-actions">
            <button class="btn btn-outline btn-sm" data-edit-slot='${escapeHtml(JSON.stringify(s))}'>Edit</button>
            <button class="btn btn-danger btn-sm" data-delete-slot="${escapeHtml(s.id)}">Delete</button>
          </td>
        </tr>
      `).join("")}</tbody>
    </table>`;
  } catch (err) {
    showToast(err.message);
  }
}

function openSlotModal(slot = null) {
  $("#slot-location-input").innerHTML = locations
    .map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`)
    .join("");

  if (slot) {
    $("#slot-modal-title").textContent = `Edit Slot ${slot.slotNumber}`;
    $("#slot-edit-id").value = slot.id;
    $("#slot-number-input").value = slot.slotNumber;
    $("#slot-price-input").value = slot.price;
    $("#slot-location-input").value = slot.locationId;
    $("#slot-name-input").value = slot.name;
    $("#slot-vehicle-input").value = slot.vehicleType;
    $("#slot-status-input").value = slot.baseStatus || slot.status;
    $("#slot-covered-input").checked = Boolean(slot.covered);
    $("#slot-ev-input").checked = Boolean(slot.ev);
  } else {
    $("#slot-modal-title").textContent = "Add Parking Slot";
    $("#slot-form").reset();
    $("#slot-edit-id").value = "";
  }
  $("#slot-modal").hidden = false;
}

$("#btn-add-slot").addEventListener("click", async () => {
  if (!locations.length) await loadAdminLocations();
  openSlotModal(null);
});
$("#slot-modal-close").addEventListener("click", () => { $("#slot-modal").hidden = true; });

$("#slot-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = $("#slot-edit-id").value;
  const body = {
    slotNumber: $("#slot-number-input").value,
    price: Number($("#slot-price-input").value),
    locationId: $("#slot-location-input").value,
    name: $("#slot-name-input").value,
    vehicleType: $("#slot-vehicle-input").value,
    status: $("#slot-status-input").value,
    covered: $("#slot-covered-input").checked,
    ev: $("#slot-ev-input").checked
  };
  try {
    if (id) {
      await apiRequest(`/api/admin/slots/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) });
      showToast("Parking slot updated.");
    } else {
      await apiRequest("/api/admin/slots", { method: "POST", body: JSON.stringify(body) });
      showToast("Parking slot added.");
    }
    $("#slot-modal").hidden = true;
    loadAdminSlots();
    loadAdminOverview();
  } catch (err) {
    showToast(err.message);
  }
});

document.addEventListener("click", async (e) => {
  const editBtn = e.target.closest("[data-edit-slot]");
  if (editBtn) {
    openSlotModal(JSON.parse(editBtn.dataset.editSlot));
  }
  const delBtn = e.target.closest("[data-delete-slot]");
  if (delBtn) {
    if (!window.confirm("Delete this parking slot?")) return;
    try {
      await apiRequest(`/api/admin/slots/${encodeURIComponent(delBtn.dataset.deleteSlot)}`, { method: "DELETE" });
      showToast("Slot deleted.");
      loadAdminSlots();
    } catch (err) {
      showToast(err.message);
    }
  }
});

async function loadAdminLocations() {
  try {
    const res = await apiRequest("/api/admin/locations");
    locations = res.locations || [];
    $("#admin-locations-table").innerHTML = `<table class="data-table">
      <thead><tr><th>Name</th><th>Address</th><th>City</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${locations.map((l) => `
        <tr>
          <td><strong>${escapeHtml(l.name)}</strong></td>
          <td>${escapeHtml(l.address)}</td>
          <td>${escapeHtml(l.city)}</td>
          <td>${statusBadge(l.status)}</td>
          <td><button class="btn btn-danger btn-sm" data-del-loc="${escapeHtml(l.id)}">Delete</button></td>
        </tr>
      `).join("")}</tbody>
    </table>`;
  } catch (err) {
    showToast(err.message);
  }
}

$("#admin-add-location-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await apiRequest("/api/admin/locations", {
      method: "POST",
      body: JSON.stringify({ name: $("#loc-name").value, address: $("#loc-address").value })
    });
    $("#admin-add-location-form").reset();
    showToast("Location added.");
    loadAdminLocations();
    loadLocationsAndPricing();
  } catch (err) {
    showToast(err.message);
  }
});

document.addEventListener("click", async (e) => {
  const delLoc = e.target.closest("[data-del-loc]");
  if (delLoc) {
    if (!window.confirm("Delete this location?")) return;
    try {
      await apiRequest(`/api/admin/locations/${encodeURIComponent(delLoc.dataset.delLoc)}`, { method: "DELETE" });
      showToast("Location deleted.");
      loadAdminLocations();
    } catch (err) {
      showToast(err.message);
    }
  }
});

async function loadAdminBookings() {
  try {
    const res = await apiRequest("/api/admin/bookings");
    const list = res.bookings || [];
    $("#admin-bookings-table").innerHTML = list.length ? `<table class="data-table">
      <thead><tr><th>Code</th><th>Customer</th><th>Plate</th><th>Slot</th><th>Window</th><th>Total</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${list.map((b) => `
        <tr>
          <td><strong>${escapeHtml(b.bookingCode)}</strong></td>
          <td>${escapeHtml(b.customerName)}</td>
          <td>${escapeHtml(b.vehicleNumber)}</td>
          <td>${escapeHtml(b.slotNumber)}</td>
          <td>${escapeHtml(formatDateTime(b.arrival))} → ${escapeHtml(formatDateTime(b.departure))}</td>
          <td>${formatCurrency(b.totalAmount)}</td>
          <td>${statusBadge(b.status)}</td>
          <td class="table-actions">
            ${b.status === "active" ? `<button class="btn btn-outline btn-sm" data-admin-book-status="${escapeHtml(b.id)}:checked_in">Check In</button>` : ""}
            ${b.status === "active" || b.status === "checked_in" ? `<button class="btn btn-danger btn-sm" data-admin-book-status="${escapeHtml(b.id)}:cancelled">Cancel</button>` : ""}
          </td>
        </tr>
      `).join("")}</tbody>
    </table>` : '<div class="empty-state"><p>No bookings recorded yet.</p></div>';
  } catch (err) {
    showToast(err.message);
  }
}

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-admin-book-status]");
  if (btn) {
    const [id, status] = btn.dataset.adminBookStatus.split(":");
    try {
      await apiRequest(`/api/admin/bookings/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status })
      });
      showToast(`Booking marked as ${status}.`);
      loadAdminBookings();
    } catch (err) {
      showToast(err.message);
    }
  }
});

async function loadAdminCustomers() {
  try {
    const res = await apiRequest("/api/admin/customers");
    const list = res.customers || [];
    $("#admin-customers-table").innerHTML = `<table class="data-table">
      <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Vehicle</th><th>Bookings</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${list.map((c) => `
        <tr>
          <td><strong>${escapeHtml(c.name)}</strong></td>
          <td>${escapeHtml(c.email)}</td>
          <td>${escapeHtml(c.phone || "—")}</td>
          <td>${escapeHtml(c.vehicle_number || "—")} (${escapeHtml((c.vehicle_type || "car").toUpperCase())})</td>
          <td>${c.booking_count}</td>
          <td>${statusBadge(c.status)}</td>
          <td>
            <button class="btn btn-outline btn-sm" data-toggle-cust="${escapeHtml(c.id)}:${c.status === "active" ? "disabled" : "active"}">
              ${c.status === "active" ? "Disable" : "Enable"}
            </button>
          </td>
        </tr>
      `).join("")}</tbody>
    </table>`;
  } catch (err) {
    showToast(err.message);
  }
}

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-toggle-cust]");
  if (btn) {
    const [id, status] = btn.dataset.toggleCust.split(":");
    try {
      await apiRequest(`/api/admin/customers/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status })
      });
      showToast(`Customer ${status}.`);
      loadAdminCustomers();
    } catch (err) {
      showToast(err.message);
    }
  }
});

async function loadAdminPricingAndTx() {
  try {
    const [prRes, txRes] = await Promise.all([
      apiRequest("/api/admin/pricing"),
      apiRequest("/api/admin/transactions")
    ]);
    $("#admin-pricing-list").innerHTML = `<table class="data-table">
      <thead><tr><th>Vehicle Type</th><th>Multiplier</th><th>Base Fee (₹)</th><th>Grace (min)</th><th>Save</th></tr></thead>
      <tbody>${(prRes.pricing || []).map((r) => `
        <tr>
          <td><strong>${escapeHtml(r.vehicle_type.toUpperCase())}</strong></td>
          <td><input type="number" step="0.1" min="0.1" value="${r.multiplier}" data-pr-mult="${escapeHtml(r.vehicle_type)}" style="width:80px" /></td>
          <td><input type="number" step="0.5" min="0" value="${r.base_fee}" data-pr-base="${escapeHtml(r.vehicle_type)}" style="width:80px" /></td>
          <td><input type="number" step="1" min="0" value="${r.grace_minutes}" data-pr-grace="${escapeHtml(r.vehicle_type)}" style="width:80px" /></td>
          <td><button class="btn btn-primary btn-sm" data-save-pricing="${escapeHtml(r.vehicle_type)}">Update</button></td>
        </tr>
      `).join("")}</tbody>
    </table>`;

    const txs = txRes.transactions || [];
    $("#admin-transactions-table").innerHTML = txs.length ? `<table class="data-table">
      <thead><tr><th>Description</th><th>Method</th><th>Amount</th><th>Status</th><th>Date</th></tr></thead>
      <tbody>${txs.map((t) => `
        <tr>
          <td>${escapeHtml(t.description)}</td>
          <td>${escapeHtml(t.method.toUpperCase())}</td>
          <td><strong>${formatCurrency(t.amount)}</strong></td>
          <td>${statusBadge(t.status)}</td>
          <td>${escapeHtml(formatDateTime(t.created_at))}</td>
        </tr>
      `).join("")}</tbody>
    </table>` : '<div class="empty-state"><p>No transactions recorded yet.</p></div>';
  } catch (err) {
    showToast(err.message);
  }
}

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-save-pricing]");
  if (btn) {
    const vt = btn.dataset.savePricing;
    try {
      await apiRequest("/api/admin/pricing", {
        method: "PATCH",
        body: JSON.stringify({
          vehicleType: vt,
          multiplier: Number($(`[data-pr-mult="${vt}"]`).value),
          baseFee: Number($(`[data-pr-base="${vt}"]`).value),
          graceMinutes: Number($(`[data-pr-grace="${vt}"]`).value)
        })
      });
      showToast(`Updated ${vt.toUpperCase()} pricing rule.`);
      loadLocationsAndPricing();
    } catch (err) {
      showToast(err.message);
    }
  }
});

let latestReport = null;
async function loadAdminReports() {
  try {
    const res = await apiRequest("/api/admin/reports");
    const r = res.report;
    latestReport = r;
    $("#admin-reports-content").innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card kpi-green"><span>Total Revenue</span><strong>${formatCurrency(r.totalRevenue)}</strong></div>
        <div class="kpi-card"><span>Total Refunds</span><strong>${formatCurrency(r.totalRefunds)}</strong></div>
        <div class="kpi-card"><span>Total Bookings</span><strong>${r.totalBookings || 0}</strong></div>
        <div class="kpi-card"><span>Completed Exits</span><strong>${r.completedExits || 0}</strong></div>
      </div>
      <p class="muted-note">Average stay duration: ${Math.round(r.avgDurationMinutes || 0)} minutes · Active bookings: ${r.activeBookings || 0} · Cancelled bookings: ${r.cancelledBookings || 0}</p>
    `;
  } catch (err) {
    showToast(err.message);
  }
}

$("#btn-export-report").addEventListener("click", () => {
  if (!latestReport) return;
  const rows = Object.entries(latestReport).map(([k, v]) => `${k},${v}`);
  const csv = "metric,value\n" + rows.join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `parklane-report-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
});

// ── BOOTSTRAP ─────────────────────────────────────────────────────────────────
(async function bootstrap() {
  setupProgressiveWebApp();
  initSearchDefaults();
  await initAuth();
  await loadLocationsAndPricing();
  await loadSpots();
})();
