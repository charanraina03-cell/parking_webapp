"use strict";

const spotGrid = document.querySelector("#spot-grid");
const searchForm = document.querySelector("#search-form");
const locationInput = document.querySelector("#location-input");
const arrivalInput = document.querySelector("#arrival-input");
const departureInput = document.querySelector("#departure-input");
const priceFilter = document.querySelector("#price-filter");
const coveredFilter = document.querySelector("#covered-filter");
const evFilter = document.querySelector("#ev-filter");
const resultsTitle = document.querySelector("#results-title");
const resultsCount = document.querySelector("#results-count");
const mapCaption = document.querySelector("#map-caption");
const sortButton = document.querySelector("#sort-button");
const bookingModal = document.querySelector("#booking-modal");
const bookingsModal = document.querySelector("#bookings-modal");
const bookingForm = document.querySelector("#booking-form");
const toast = document.querySelector("#toast");

const ACCESS_TOKEN_KEY = "parklane.booking-access-token";
const FAVORITES_KEY = "parklane.favorite-spots";
let spots = [];
let sortByPrice = false;
let selectedSpot = null;
let toastTimeout;
let lastFocusedElement = null;

const heartIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 8.8c0 4.5-8.8 10-8.8 10s-8.8-5.5-8.8-10a4.5 4.5 0 0 1 8.8-1.6 4.5 4.5 0 0 1 8.8 1.6Z"/></svg>';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function getFavorites() {
  try {
    const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) || "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []);
  } catch (error) {
    console.error("Could not read saved favorites:", error.message);
    return new Set();
  }
}

const favorites = getFavorites();

function saveFavorites() {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favorites]));
  } catch (error) {
    console.error("Could not save favorites:", error.message);
    showToast("Favorites could not be saved in this browser.");
  }
}

function getAccessToken() {
  let token = localStorage.getItem(ACCESS_TOKEN_KEY);
  if (!token) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    token = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(ACCESS_TOKEN_KEY, token);
  }
  return token;
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...options.headers
    }
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "The request could not be completed.");
  return payload;
}

function localDateTimeValue(date) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
}

function selectedWindow() {
  return {
    arrival: new Date(arrivalInput.value).toISOString(),
    departure: new Date(departureInput.value).toISOString()
  };
}

function formatDateTime(value) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

function formatArrival() {
  return formatDateTime(new Date(arrivalInput.value).toISOString());
}

function spotCardTemplate(spot) {
  const tags = spot.amenities.map((amenity) => `<span class="spot-tag">${escapeHtml(amenity)}</span>`).join("");
  const isSaved = favorites.has(spot.id);
  return `
    <article class="spot-card" id="${escapeHtml(spot.id)}">
      <div class="spot-photo ${escapeHtml(spot.photo)}">
        <span class="photo-label">${escapeHtml(spot.label)}</span>
        <button class="favorite-button" type="button" aria-label="${isSaved ? "Remove" : "Save"} ${escapeHtml(spot.name)} ${isSaved ? "from" : "to"} favorites" aria-pressed="${isSaved}">${heartIcon}</button>
      </div>
      <div class="spot-info">
        <div class="spot-title-row">
          <h3 class="spot-title">${escapeHtml(spot.name)}</h3>
          <span class="rating">${escapeHtml(spot.rating)}</span>
        </div>
        <p class="spot-address">${escapeHtml(spot.address)}</p>
        <div class="spot-tags">${tags}</div>
        <div class="spot-bottom">
          <div class="spot-price">$${spot.price}<span>/ hour</span></div>
          <button class="reserve-button" type="button" data-reserve="${escapeHtml(spot.id)}" ${spot.available ? "" : "disabled"}>
            ${spot.available ? "Reserve spot" : "Unavailable"}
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
    const matchesText = !query || `${spot.name} ${spot.address} ${spot.amenities.join(" ")}`.toLowerCase().includes(query);
    return matchesText
      && spot.price <= maxPrice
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
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4 4"/></svg>
        <h3>No spots match those filters</h3>
        <p>Try a different search or reset your filters to see more parking.</p>
      </div>`;
  const availableCount = matches.filter((spot) => spot.available).length;
  resultsCount.textContent = `${matches.length} sample ${matches.length === 1 ? "listing" : "listings"} · ${availableCount} available for your selected time`;

  document.querySelectorAll(".map-marker").forEach((marker) => {
    const spot = spots.find((item) => item.id === marker.dataset.spot);
    marker.hidden = !spot || !spot.available || !matches.some((item) => item.id === spot.id);
  });
}

function showGridError(message) {
  spotGrid.setAttribute("aria-busy", "false");
  spotGrid.innerHTML = `<div class="empty-state" role="alert">
    <h3>Parking data is unavailable</h3>
    <p>${escapeHtml(message)}</p>
    <button class="reserve-button" type="button" data-retry>Try again</button>
  </div>`;
  resultsCount.textContent = "Could not load parking listings.";
}

async function loadSpots() {
  spotGrid.setAttribute("aria-busy", "true");
  spotGrid.innerHTML = '<p class="loading-state">Checking parking availability…</p>';
  try {
    const { arrival, departure } = selectedWindow();
    const query = new URLSearchParams({ arrival, departure });
    const payload = await apiRequest(`/api/spots?${query}`);
    if (!Array.isArray(payload.spots)) throw new Error("The parking response was invalid.");
    spots = payload.spots;
    renderSpots();
  } catch (error) {
    showGridError(error.message);
  }
}

function updateDestinationLabel() {
  const query = locationInput.value.trim();
  const destination = query || "San Francisco";
  resultsTitle.replaceChildren(document.createTextNode(query ? "Parking near " : "Popular spots in "));
  const highlightedDestination = document.createElement("span");
  highlightedDestination.textContent = destination;
  resultsTitle.append(highlightedDestination);
  mapCaption.textContent = query ? (query.length > 24 ? `${query.slice(0, 21)}…` : query) : "San Francisco, CA";
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toast.classList.remove("visible"), 3000);
}

function showModal(modal) {
  lastFocusedElement = document.activeElement;
  modal.hidden = false;
  document.body.style.overflow = "hidden";
  modal.querySelector(".modal-close").focus();
}

function closeModal(modal) {
  modal.hidden = true;
  if (bookingModal.hidden && bookingsModal.hidden) document.body.style.overflow = "";
  if (lastFocusedElement && typeof lastFocusedElement.focus === "function") lastFocusedElement.focus();
}

function openBooking(spot) {
  selectedSpot = spot;
  bookingForm.hidden = false;
  bookingForm.reset();
  document.querySelector("#modal-title").textContent = "Reserve your spot";
  document.querySelector("#modal-kicker").textContent = "YOUR SPACE IS WAITING";
  document.querySelector("#modal-description").textContent = `Reserve at ${spot.name}. Your booking will be saved on this demo server.`;
  document.querySelector("#modal-footnote").textContent = "Demo reservation · No payment is collected";
  document.querySelector("#booking-summary").innerHTML = `
    <div class="summary-row"><span>Parking spot</span><strong>${escapeHtml(spot.name)}</strong></div>
    <div class="summary-row"><span>Arrival</span><strong>${escapeHtml(formatArrival())}</strong></div>
    <div class="summary-row"><span>Hourly rate</span><strong>$${spot.price} / hour</strong></div>
  `;
  const confirmButton = document.querySelector("#confirm-booking");
  confirmButton.disabled = false;
  confirmButton.textContent = "Confirm reservation";
  showModal(bookingModal);
}

function renderReservations(reservations) {
  const list = document.querySelector("#reservations-list");
  if (!reservations.length) {
    list.innerHTML = '<div class="empty-state"><h3>No active bookings</h3><p>Your confirmed reservations will appear here.</p></div>';
    return;
  }
  list.innerHTML = reservations.map((reservation) => `
    <article class="reservation-card">
      <div class="reservation-card-heading">
        <h3>${escapeHtml(reservation.spotName)}</h3>
        <span>${escapeHtml(reservation.bookingCode)}</span>
      </div>
      <p>${escapeHtml(formatDateTime(reservation.arrival))} – ${escapeHtml(formatDateTime(reservation.departure))}</p>
      <p>${escapeHtml(reservation.vehicleNumber)} · $${reservation.totalAmount} total</p>
      <button class="reset-button cancel-reservation" data-cancel="${escapeHtml(reservation.id)}" type="button">Cancel booking</button>
    </article>
  `).join("");
}

async function loadReservations() {
  const list = document.querySelector("#reservations-list");
  list.innerHTML = '<p class="loading-state">Loading your bookings…</p>';
  try {
    const query = new URLSearchParams({ accessToken: getAccessToken() });
    const payload = await apiRequest(`/api/reservations?${query}`);
    renderReservations(payload.reservations);
  } catch (error) {
    list.innerHTML = `<p class="empty-state" role="alert">${escapeHtml(error.message)}</p>`;
  }
}

const now = new Date();
now.setMinutes(Math.ceil(now.getMinutes() / 15) * 15, 0, 0);
arrivalInput.value = localDateTimeValue(now);
arrivalInput.min = arrivalInput.value;
const initialDeparture = new Date(now.getTime() + 2 * 60 * 60_000);
departureInput.value = localDateTimeValue(initialDeparture);
departureInput.min = localDateTimeValue(new Date(now.getTime() + 30 * 60_000));
document.querySelector("#current-year").textContent = new Date().getFullYear();

searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!searchForm.reportValidity()) return;
  if (new Date(departureInput.value) <= new Date(arrivalInput.value)) {
    departureInput.setCustomValidity("Departure must be after arrival.");
    departureInput.reportValidity();
    departureInput.setCustomValidity("");
    return;
  }
  updateDestinationLabel();
  loadSpots();
  document.querySelector("#results-title").scrollIntoView({ behavior: "smooth", block: "center" });
});

document.querySelector("#spot-grid").addEventListener("click", (event) => {
  if (event.target.closest("[data-retry]")) {
    loadSpots();
    return;
  }
  const favorite = event.target.closest(".favorite-button");
  if (favorite) {
    const spot = spots.find((item) => item.id === favorite.closest(".spot-card").id);
    if (!spot) return;
    if (favorites.has(spot.id)) {
      favorites.delete(spot.id);
      showToast("Removed from your favorites");
    } else {
      favorites.add(spot.id);
      showToast("Saved to your favorites");
    }
    saveFavorites();
    renderSpots();
    return;
  }
  const reserveButton = event.target.closest("[data-reserve]");
  if (reserveButton && !reserveButton.disabled) {
    const spot = spots.find((item) => item.id === reserveButton.dataset.reserve);
    if (spot) openBooking(spot);
  }
});

coveredFilter.addEventListener("click", () => {
  coveredFilter.setAttribute("aria-pressed", String(coveredFilter.getAttribute("aria-pressed") !== "true"));
  renderSpots();
});

evFilter.addEventListener("click", () => {
  evFilter.setAttribute("aria-pressed", String(evFilter.getAttribute("aria-pressed") !== "true"));
  renderSpots();
});

priceFilter.addEventListener("change", renderSpots);

sortButton.addEventListener("click", () => {
  sortByPrice = !sortByPrice;
  sortButton.querySelector("span").textContent = sortByPrice ? "Price: low to high" : "Recommended";
  renderSpots();
});

document.querySelector("#reset-filters").addEventListener("click", () => {
  locationInput.value = "";
  priceFilter.value = "all";
  coveredFilter.setAttribute("aria-pressed", "false");
  evFilter.setAttribute("aria-pressed", "false");
  sortByPrice = false;
  sortButton.querySelector("span").textContent = "Recommended";
  updateDestinationLabel();
  renderSpots();
});

document.querySelector("#modal-close").addEventListener("click", () => closeModal(bookingModal));
document.querySelector("#bookings-close").addEventListener("click", () => closeModal(bookingsModal));
bookingModal.addEventListener("click", (event) => {
  if (event.target === bookingModal) closeModal(bookingModal);
});
bookingsModal.addEventListener("click", (event) => {
  if (event.target === bookingsModal) closeModal(bookingsModal);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !bookingModal.hidden) closeModal(bookingModal);
  else if (event.key === "Escape" && !bookingsModal.hidden) closeModal(bookingsModal);
});

bookingForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedSpot || !bookingForm.reportValidity()) return;
  const confirmButton = document.querySelector("#confirm-booking");
  confirmButton.disabled = true;
  confirmButton.textContent = "Saving reservation…";
  try {
    const { arrival, departure } = selectedWindow();
    const payload = await apiRequest("/api/reservations", {
      method: "POST",
      body: JSON.stringify({
        spotId: selectedSpot.id,
        customerName: document.querySelector("#customer-name").value,
        vehicleNumber: document.querySelector("#vehicle-number").value,
        arrival,
        departure,
        accessToken: getAccessToken()
      })
    });
    document.querySelector("#modal-kicker").textContent = "YOU'RE ALL SET";
    document.querySelector("#modal-title").textContent = "Reservation confirmed";
    document.querySelector("#modal-description").textContent = "Your booking has been saved. Keep this code for check-in.";
    document.querySelector("#booking-summary").innerHTML += `
      <div class="summary-row"><span>Booking code</span><strong>${escapeHtml(payload.reservation.bookingCode)}</strong></div>
      <div class="summary-row"><span>Total (${Math.max(1, Math.ceil((new Date(departure) - new Date(arrival)) / 3_600_000))} hr)</span><strong>$${payload.reservation.totalAmount}</strong></div>
    `;
    document.querySelector("#modal-footnote").textContent = "This demo does not collect payment.";
    bookingForm.hidden = true;
    showToast("Reservation saved successfully.");
    selectedSpot = null;
    loadSpots();
  } catch (error) {
    confirmButton.disabled = false;
    confirmButton.textContent = "Confirm reservation";
    showToast(error.message);
    if (error.message.includes("overlapping")) loadSpots();
  }
});

document.querySelector("#my-bookings-button").addEventListener("click", () => {
  loadReservations();
  showModal(bookingsModal);
});

document.querySelector("#reservations-list").addEventListener("click", async (event) => {
  const cancelButton = event.target.closest("[data-cancel]");
  if (!cancelButton || !window.confirm("Cancel this parking reservation?")) return;
  cancelButton.disabled = true;
  try {
    await apiRequest(`/api/reservations/${encodeURIComponent(cancelButton.dataset.cancel)}`, {
      method: "DELETE",
      body: JSON.stringify({ accessToken: getAccessToken() })
    });
    showToast("Reservation cancelled.");
    await loadReservations();
    loadSpots();
  } catch (error) {
    cancelButton.disabled = false;
    showToast(error.message);
  }
});

document.querySelectorAll(".map-marker").forEach((marker) => {
  marker.addEventListener("click", () => {
    const spot = spots.find((item) => item.id === marker.dataset.spot);
    if (!spot || !spot.available) return;
    document.querySelectorAll(".map-marker").forEach((item) => item.classList.remove("selected"));
    marker.classList.add("selected");
    document.querySelector(`#${spot.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  });
});

document.querySelector("#map-button").addEventListener("click", () => {
  document.querySelector("#spot-grid").scrollIntoView({ behavior: "smooth", block: "start" });
  document.querySelector("#spot-grid").querySelector(".reserve-button:not(:disabled)")?.focus();
});

loadSpots();
