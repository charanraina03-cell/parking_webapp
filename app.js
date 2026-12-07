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

const spotGrid = document.querySelector("#spot-grid");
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
const modal = document.querySelector("#booking-modal");
const toast = document.querySelector("#toast");

let sortByPrice = false;
let selectedSpot = null;
let toastTimeout;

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

function cardTemplate(spot) {
  const tags = spot.amenities.map((amenity) => `<span class="spot-tag">${escapeHtml(amenity)}</span>`).join("");
  return `
    <article class="spot-card" id="${escapeHtml(spot.id)}">
      <div class="spot-photo ${escapeHtml(spot.photo)}">
        <span class="photo-label">${escapeHtml(spot.label)}</span>
        <button class="favorite-button" type="button" aria-label="Save ${escapeHtml(spot.name)}" aria-pressed="false">${heartIcon}</button>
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
          <button class="reserve-button" type="button" data-reserve="${escapeHtml(spot.id)}">Reserve spot</button>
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
  spotGrid.innerHTML = matches.length
    ? matches.map(cardTemplate).join("")
    : `<div class="empty-state">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4 4"/></svg>
        <h3>No spots match those filters</h3>
        <p>Try a different search or reset your filters to see more parking.</p>
      </div>`;
  resultsCount.textContent = matches.length === spots.length
    ? "Handpicked parking, just around the corner."
    : `${matches.length} ${matches.length === 1 ? "spot" : "spots"} found for your search.`;

  document.querySelectorAll(".map-marker").forEach((marker) => {
    const isAvailable = matches.some((spot) => spot.id === marker.dataset.spot);
    marker.hidden = !isAvailable;
  });
}

function updateDestinationLabel() {
  const query = locationInput.value.trim();
  if (!query) {
    resultsTitle.innerHTML = 'Popular spots in <span>San Francisco</span>';
    mapCaption.textContent = "San Francisco, CA";
    return;
  }
  const destination = escapeHtml(query);
  resultsTitle.innerHTML = `Parking near <span>${destination}</span>`;
  mapCaption.textContent = query.length > 24 ? `${query.slice(0, 21)}…` : query;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toast.classList.remove("visible"), 2600);
}

function formatArrival() {
  const value = arrivalInput.value;
  if (!value) return "Today";
  const date = new Date(`${value}T12:00:00`);
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

function openBooking(spot) {
  selectedSpot = spot;
  document.querySelector("#modal-title").textContent = "Reserve your spot";
  document.querySelector("#modal-kicker").textContent = "YOUR SPACE IS WAITING";
  document.querySelector("#modal-description").textContent = `You're one step away from parking at ${spot.name}.`;
  document.querySelector("#booking-summary").innerHTML = `
    <div class="summary-row"><span>Parking spot</span><strong>${escapeHtml(spot.name)}</strong></div>
    <div class="summary-row"><span>Arrival date</span><strong>${escapeHtml(formatArrival())}</strong></div>
    <div class="summary-row"><span>Hourly rate</span><strong>$${spot.price} / hour</strong></div>
  `;
  const confirmButton = document.querySelector("#confirm-booking");
  confirmButton.disabled = false;
  confirmButton.textContent = "Confirm reservation";
  modal.hidden = false;
  document.body.style.overflow = "hidden";
  document.querySelector("#modal-close").focus();
}

function closeBooking() {
  modal.hidden = true;
  document.body.style.overflow = "";
  selectedSpot = null;
}

const today = new Date();
arrivalInput.value = [
  today.getFullYear(),
  String(today.getMonth() + 1).padStart(2, "0"),
  String(today.getDate()).padStart(2, "0")
].join("-");
arrivalInput.min = arrivalInput.value;
departureInput.value = "18:00";
document.querySelector("#current-year").textContent = today.getFullYear();

document.querySelector("#search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  updateDestinationLabel();
  renderSpots();
  document.querySelector("#results-title").scrollIntoView({ behavior: "smooth", block: "center" });
});

document.querySelector("#spot-grid").addEventListener("click", (event) => {
  const favorite = event.target.closest(".favorite-button");
  if (favorite) {
    const isSaved = favorite.getAttribute("aria-pressed") !== "true";
    favorite.setAttribute("aria-pressed", String(isSaved));
    showToast(isSaved ? "Saved to your favorites" : "Removed from your favorites");
    return;
  }
  const reserveButton = event.target.closest("[data-reserve]");
  if (reserveButton) {
    const spot = spots.find((item) => item.id === reserveButton.dataset.reserve);
    if (spot) openBooking(spot);
  }
});

document.querySelector("#covered-filter").addEventListener("click", () => {
  coveredFilter.setAttribute("aria-pressed", String(coveredFilter.getAttribute("aria-pressed") !== "true"));
  renderSpots();
});

document.querySelector("#ev-filter").addEventListener("click", () => {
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

document.querySelector("#modal-close").addEventListener("click", closeBooking);
modal.addEventListener("click", (event) => {
  if (event.target === modal) closeBooking();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !modal.hidden) closeBooking();
});

document.querySelector("#confirm-booking").addEventListener("click", (event) => {
  if (!selectedSpot) return;
  const confirmButton = event.currentTarget;
  confirmButton.disabled = true;
  confirmButton.textContent = "Reservation confirmed";
  document.querySelector("#modal-kicker").textContent = "YOU'RE ALL SET";
  document.querySelector("#modal-title").textContent = "Spot reserved!";
  document.querySelector("#modal-description").textContent = `Your ${selectedSpot.name} spot is ready. See you there!`;
  showToast("Reservation confirmed — have a great trip!");
  window.setTimeout(closeBooking, 1400);
});

document.querySelectorAll(".map-marker").forEach((marker) => {
  marker.addEventListener("click", () => {
    const spot = spots.find((item) => item.id === marker.dataset.spot);
    if (!spot) return;
    document.querySelectorAll(".map-marker").forEach((item) => item.classList.remove("selected"));
    marker.classList.add("selected");
    document.querySelector(`#${spot.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  });
});

document.querySelector("#map-button").addEventListener("click", () => {
  showToast("Map preview — choose a spot to see its details");
});

document.querySelector("#host-button").addEventListener("click", () => {
  showToast("Space sharing is coming soon");
});

renderSpots();
