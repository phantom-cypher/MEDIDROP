import { apiFetch, escapeHtml, formatPrice, showToast } from './api.js';
import { initHeader } from './layout.js';
import { renderDeliveryMap } from './map-widget.js';

const CART_KEY = 'medidrop_patient_cart_v1';
const PHARMACY_COORDS = { lat: 5.56, lng: -0.2057 };
const DELIVERY_STEPS = [
  { key: 'assigned', label: 'Assigned' },
  { key: 'picked_up', label: 'Picked Up' },
  { key: 'in_transit', label: 'In Transit' },
  { key: 'delivered', label: 'Delivered' },
];

function loadSavedCart() {
  try {
    const raw = localStorage.getItem(CART_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistCart(cart) {
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
}

const state = {
  user: null,
  medications: [],
  categories: [],
  prescriptions: [],
  orders: [],
  cart: loadSavedCart(),
  q: '',
  category: 'All',
  rx: 'all',
  rxModalMed: null,
  checkoutPin: { lat: 5.5745, lng: -0.1895 },
  ws: null,
  wsConnected: false,
};

function addToCart(med) {
  if (!state.user || state.user.role !== 'patient') {
    showToast('Please sign in as a Patient to build an order', 'error');
    window.location.href = '/auth.html?next=/patient.html';
    return;
  }
  const existing = state.cart.find((c) => c.medicationId === med.id);
  if (existing) {
    if (existing.quantity < med.stock) existing.quantity += 1;
  } else {
    state.cart.push({
      medicationId: med.id,
      name: med.name,
      price_cents: med.price_cents,
      requires_rx: med.requires_rx,
      stock: med.stock,
      quantity: 1,
    });
  }
  persistCart(state.cart);
  showToast(`Added ${med.name} to order`);
  renderSidebar();
}

function updateCartQty(medId, delta) {
  const item = state.cart.find((c) => c.medicationId === medId);
  if (!item) return;
  const nextQty = item.quantity + delta;
  if (nextQty <= 0) {
    state.cart = state.cart.filter((c) => c.medicationId !== medId);
  } else {
    item.quantity = Math.min(item.stock || 30, nextQty);
  }
  persistCart(state.cart);
  renderSidebar();
}

function renderDeliverySteps(status) {
  const currentIdx = Math.max(
    0,
    DELIVERY_STEPS.findIndex((s) => s.key === status)
  );
  return `
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:0.25rem;margin-top:0.45rem;">
      ${DELIVERY_STEPS.map((step, idx) => {
        const done = idx <= currentIdx;
        return `
          <div style="text-align:center;">
            <div style="height:5px;border-radius:999px;background:${done ? 'var(--brand)' : 'var(--border)'};margin-bottom:0.2rem;"></div>
            <span style="font-size:0.7rem;font-weight:${done ? '700' : '500'};color:${done ? 'var(--brand-hover)' : 'var(--ink-muted)'};">
              ${step.label}
            </span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderCatalog() {
  const catalogEl = document.getElementById('med-catalog');
  if (!catalogEl) return;

  if (!state.medications.length) {
    catalogEl.innerHTML =
      '<div style="color:var(--ink-muted);padding:1rem 0;">No matching medications found.</div>';
    return;
  }

  const approvedMedIds = new Set(
    state.prescriptions
      .filter((rx) => rx.status === 'approved')
      .map((rx) => rx.medication_id)
  );

  catalogEl.innerHTML = `
    <div class="med-grid">
      ${state.medications
        .map((m) => {
          const hasApprovedRx = approvedMedIds.has(m.id);
          const canOrder = m.stock > 0 && (!m.requires_rx || hasApprovedRx);
          return `
            <article class="card" style="box-shadow:none;background:var(--surface-muted);display:flex;flex-direction:column;gap:0.5rem;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;">
                <span class="badge ${m.requires_rx ? 'badge-pending' : 'badge-approved'}">
                  ${m.requires_rx ? 'Rx Required' : 'OTC'}
                </span>
                <span style="font-size:0.78rem;color:var(--ink-muted);">${m.stock} in stock</span>
              </div>
              <strong>${escapeHtml(m.name)}</strong>
              <div style="font-size:0.82rem;color:var(--ink-muted);">
                ${escapeHtml(m.generic_name)} &bull; ${escapeHtml(m.dosage)}
              </div>
              <div style="margin-top:auto;padding-top:0.5rem;display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
                <strong>${formatPrice(m.price_cents)}</strong>
                <div style="display:flex;gap:0.4rem;">
                  ${
                    m.requires_rx && !hasApprovedRx
                      ? `<button class="btn btn-outline btn-sm submit-rx-btn" data-id="${m.id}" type="button">Submit Rx</button>`
                      : `<button class="btn btn-primary btn-sm add-cart-btn" data-id="${m.id}" type="button" ${canOrder ? '' : 'disabled'}>Add</button>`
                  }
                </div>
              </div>
            </article>
          `;
        })
        .join('')}
    </div>
  `;

  const byId = new Map(state.medications.map((m) => [m.id, m]));
  catalogEl.querySelectorAll('.add-cart-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const med = byId.get(Number(btn.dataset.id));
      if (med) addToCart(med);
    });
  });

  catalogEl.querySelectorAll('.submit-rx-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.user || state.user.role !== 'patient') {
        window.location.href = '/auth.html?next=/patient.html';
        return;
      }
      state.rxModalMed = byId.get(Number(btn.dataset.id));
      renderRxForm();
    });
  });
}

function renderRxForm() {
  const slot = document.getElementById('rx-form-slot');
  if (!slot) return;
  if (!state.rxModalMed) {
    slot.innerHTML = '';
    return;
  }

  slot.innerHTML = `
    <form id="rx-submit-form" class="card" style="margin-bottom:1rem;border-color:var(--brand);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.75rem;">
        <strong>Submit Prescription for ${escapeHtml(state.rxModalMed.name)}</strong>
        <button class="btn btn-outline btn-sm" id="cancel-rx-btn" type="button">Cancel</button>
      </div>
      <div style="display:grid;gap:0.7rem;">
        <div class="field">
          <label for="rx-prescriber">Prescriber / Doctor Name</label>
          <input class="input" id="rx-prescriber" required placeholder="Dr. Hannah Boateng" />
        </div>
        <div class="field">
          <label for="rx-notes">Dosage / Clinical Notes</label>
          <input class="input" id="rx-notes" placeholder="Take once daily after meals" />
        </div>
        <button class="btn btn-primary btn-sm" type="submit">Send to Pharmacist Queue</button>
      </div>
    </form>
  `;

  document.getElementById('cancel-rx-btn').addEventListener('click', () => {
    state.rxModalMed = null;
    renderRxForm();
  });

  document.getElementById('rx-submit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/api/patient/prescriptions', {
        method: 'POST',
        body: JSON.stringify({
          medicationId: state.rxModalMed.id,
          prescriberName: document.getElementById('rx-prescriber').value.trim(),
          notes: document.getElementById('rx-notes').value.trim(),
        }),
      });
      state.rxModalMed = null;
      showToast('Prescription submitted for pharmacist review');
      await refreshPatientData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function renderCheckoutPinMap() {
  const mapHost = document.getElementById('checkout-pin-map');
  if (!mapHost) return;
  renderDeliveryMap(mapHost, {
    pharmacy: PHARMACY_COORDS,
    destination: state.checkoutPin,
    interactiveHint: 'Click map to set delivery drop-off pin',
    height: 165,
    onMapClick: (coords) => {
      state.checkoutPin = coords;
      renderCheckoutPinMap();
    },
  });
}

function renderOrderMaps() {
  for (const order of state.orders) {
    const mapHost = document.getElementById(`order-map-${order.id}`);
    if (!mapHost) continue;
    renderDeliveryMap(mapHost, {
      pharmacy: {
        lat: order.pharmacy_lat ?? PHARMACY_COORDS.lat,
        lng: order.pharmacy_lng ?? PHARMACY_COORDS.lng,
      },
      courier:
        order.courier_lat != null && order.courier_lng != null
          ? { lat: order.courier_lat, lng: order.courier_lng }
          : null,
      destination:
        order.dest_lat != null && order.dest_lng != null
          ? { lat: order.dest_lat, lng: order.dest_lng }
          : null,
      status: order.delivery_status || 'assigned',
      etaMinutes: order.eta_minutes ?? null,
      distanceKm: order.distance_km ?? null,
      interactiveHint: order.courier_name ? `Courier: ${order.courier_name}` : 'Awaiting courier',
      height: 185,
    });
  }
}

function renderSidebar() {
  const side = document.getElementById('patient-sidebar');
  if (!side) return;

  if (!state.user || state.user.role !== 'patient') {
    side.innerHTML = `
      <div class="card">
        <h2 style="margin:0 0 0.45rem;font-size:1.15rem;">Sign in as a Patient</h2>
        <p style="margin:0 0 1rem;color:var(--ink-muted);font-size:0.9rem;">
          Sign in with a patient account to submit prescriptions, check out OTC or approved Rx orders, and track deliveries on the live map.
        </p>
        <a class="btn btn-primary" href="/auth.html?next=/patient.html">Sign In / Register</a>
      </div>
    `;
    return;
  }

  const totalCents = state.cart.reduce(
    (sum, item) => sum + item.price_cents * item.quantity,
    0
  );

  side.innerHTML = `
    <div style="display:grid;gap:1.25rem;">
      <section class="card">
        <h2 style="margin:0 0 0.75rem;font-size:1.1rem;">Order Cart (${state.cart.length})</h2>
        ${
          state.cart.length === 0
            ? '<div style="color:var(--ink-muted);font-size:0.88rem;">Add OTC items or pharmacist-approved Rx medications to place an order.</div>'
            : `
              <div style="display:grid;gap:0.65rem;margin-bottom:0.85rem;">
                ${state.cart
                  .map(
                    (c) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;font-size:0.88rem;">
                    <div style="min-width:0;">
                      <div style="font-weight:600;">${escapeHtml(c.name)}</div>
                      <div style="color:var(--ink-muted);font-size:0.8rem;">${formatPrice(c.price_cents)} each</div>
                    </div>
                    <div style="display:flex;align-items:center;gap:0.35rem;">
                      <button class="btn btn-outline btn-sm cart-dec" data-id="${c.medicationId}" type="button">-</button>
                      <span style="min-width:20px;text-align:center;font-weight:700;">${c.quantity}</span>
                      <button class="btn btn-outline btn-sm cart-inc" data-id="${c.medicationId}" type="button">+</button>
                      <button class="btn btn-danger btn-sm remove-cart-btn" data-id="${c.medicationId}" type="button">&times;</button>
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>
              <div style="display:flex;justify-content:space-between;font-weight:700;border-top:1px solid var(--border);padding-top:0.6rem;margin-bottom:0.8rem;">
                <span>Total</span>
                <span>${formatPrice(totalCents)}</span>
              </div>
              <form id="checkout-form" style="display:grid;gap:0.7rem;">
                <input class="input" id="delivery-address" required minlength="5" placeholder="Delivery street address & apartment" />
                <div id="checkout-pin-map"></div>
                <button class="btn btn-primary" type="submit">Place Order</button>
              </form>
            `
        }
      </section>

      <section class="card">
        <h2 style="margin:0 0 0.75rem;font-size:1.1rem;">My Prescriptions</h2>
        ${
          state.prescriptions.length === 0
            ? '<div style="color:var(--ink-muted);font-size:0.88rem;">No prescriptions submitted yet.</div>'
            : `
              <div style="display:grid;gap:0.65rem;">
                ${state.prescriptions
                  .map(
                    (rx) => `
                  <div style="padding:0.65rem;border-radius:var(--radius-sm);background:var(--surface-muted);font-size:0.85rem;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;">
                      <strong>${escapeHtml(rx.rx_code)}</strong>
                      <span class="badge badge-${escapeHtml(rx.status)}">${escapeHtml(rx.status)}</span>
                    </div>
                    <div>${escapeHtml(rx.medication_name)} &bull; ${escapeHtml(rx.prescriber_name)}</div>
                    ${rx.pharmacist_notes ? `<div style="color:var(--ink-muted);margin-top:0.2rem;">Pharmacist: ${escapeHtml(rx.pharmacist_notes)}</div>` : ''}
                  </div>
                `
                  )
                  .join('')}
              </div>
            `
        }
      </section>

      <section class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.75rem;">
          <h2 style="margin:0;font-size:1.1rem;">Live Delivery Map &amp; Orders</h2>
          <span class="badge ${state.wsConnected ? 'badge-approved' : 'badge-pending'}" id="patient-ws-badge">
            ${state.wsConnected ? 'Live GPS' : 'Connecting...'}
          </span>
        </div>
        ${
          state.orders.length === 0
            ? '<div style="color:var(--ink-muted);font-size:0.88rem;">No orders placed yet.</div>'
            : `
              <div style="display:grid;gap:0.9rem;">
                ${state.orders
                  .map(
                    (o) => `
                  <div style="padding:0.75rem;border-radius:var(--radius-sm);background:var(--surface-muted);font-size:0.85rem;display:grid;gap:0.55rem;">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                      <strong>Order #${o.id}</strong>
                      <strong>${formatPrice(o.total_cents)}</strong>
                    </div>
                    <div style="color:var(--ink-muted);">${escapeHtml(o.delivery_address)}</div>
                    <div id="order-steps-${o.id}">${renderDeliverySteps(o.delivery_status || 'assigned')}</div>
                    <div id="order-map-${o.id}"></div>
                  </div>
                `
                  )
                  .join('')}
              </div>
            `
        }
      </section>
    </div>
  `;

  renderCheckoutPinMap();
  renderOrderMaps();

  side.querySelectorAll('.cart-dec').forEach((btn) => {
    btn.addEventListener('click', () => updateCartQty(Number(btn.dataset.id), -1));
  });
  side.querySelectorAll('.cart-inc').forEach((btn) => {
    btn.addEventListener('click', () => updateCartQty(Number(btn.dataset.id), 1));
  });
  side.querySelectorAll('.remove-cart-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      state.cart = state.cart.filter((c) => c.medicationId !== id);
      persistCart(state.cart);
      renderSidebar();
    });
  });

  const checkoutForm = document.getElementById('checkout-form');
  if (checkoutForm) {
    checkoutForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/patient/orders', {
          method: 'POST',
          body: JSON.stringify({
            items: state.cart.map((c) => ({
              medicationId: c.medicationId,
              quantity: c.quantity,
            })),
            deliveryAddress: document.getElementById('delivery-address').value.trim(),
            destLat: state.checkoutPin.lat,
            destLng: state.checkoutPin.lng,
          }),
        });
        state.cart = [];
        persistCart(state.cart);
        showToast('Order placed! Live map tracking started.');
        await refreshPatientData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }
}

async function loadCatalog() {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.category !== 'All') params.set('category', state.category);
  if (state.rx !== 'all') params.set('rx', state.rx);
  const data = await apiFetch(`/api/patient/medications?${params.toString()}`);
  state.medications = data.medications;
  state.categories = data.categories;
  renderCatalog();
}

async function refreshPatientData() {
  await loadCatalog();
  if (state.user && state.user.role === 'patient') {
    const [rxData, ordData] = await Promise.all([
      apiFetch('/api/patient/prescriptions'),
      apiFetch('/api/patient/orders'),
    ]);
    state.prescriptions = rxData.prescriptions;
    state.orders = ordData.orders;
    subscribeActiveOrders();
  }
  renderRxForm();
  renderCatalog();
  renderSidebar();
}

function subscribeActiveOrders() {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return;
  for (const order of state.orders) {
    state.ws.send(JSON.stringify({ type: 'track:order', orderId: order.id }));
  }
}

function connectTrackingWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
  state.ws = ws;

  ws.addEventListener('open', () => {
    state.wsConnected = true;
    const badge = document.getElementById('patient-ws-badge');
    if (badge) {
      badge.textContent = 'Live GPS';
      badge.className = 'badge badge-approved';
    }
    subscribeActiveOrders();
  });

  ws.addEventListener('close', () => {
    state.wsConnected = false;
    const badge = document.getElementById('patient-ws-badge');
    if (badge) {
      badge.textContent = 'Reconnecting...';
      badge.className = 'badge badge-pending';
    }
    setTimeout(connectTrackingWebSocket, 2500);
  });

  ws.addEventListener('message', (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'delivery:updated' && msg.delivery) {
        const d = msg.delivery;
        const order = state.orders.find((o) => o.id === d.order_id);
        if (!order) return;

        const prevStatus = order.delivery_status;
        order.delivery_status = d.status;
        order.courier_lat = d.courier_lat;
        order.courier_lng = d.courier_lng;
        order.eta_minutes = d.eta_minutes;
        order.distance_km = d.distance_km;
        order.courier_name = d.courier_name;

        const stepsEl = document.getElementById(`order-steps-${order.id}`);
        if (stepsEl) {
          stepsEl.innerHTML = renderDeliverySteps(order.delivery_status);
        }
        renderOrderMaps();

        if (prevStatus !== d.status) {
          showToast(
            `Order #${order.id} is now ${d.status.replace('_', ' ')}`
          );
        }
      }
    } catch {
      // Ignore malformed payloads
    }
  });
}

async function bootstrap() {
  state.user = await initHeader('patient');
  const root = document.getElementById('patient-root');

  root.innerHTML = `
    <div class="patient-layout">
      <section class="card">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.75rem;margin-bottom:1rem;">
          <div>
            <h1 style="margin:0;font-size:1.35rem;">Medication Catalog</h1>
            <p style="margin:0.15rem 0 0;color:var(--ink-muted);font-size:0.9rem;">
              Order OTC items directly or submit a prescription for pharmacist verification.
            </p>
          </div>
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
            <input class="input" id="med-search" style="width:180px;" type="search" placeholder="Search meds..." />
            <select class="select" id="rx-type-filter" style="width:130px;">
              <option value="all">All types</option>
              <option value="otc">OTC Only</option>
              <option value="rx">Rx Required</option>
            </select>
          </div>
        </div>
        <div id="rx-form-slot"></div>
        <div id="med-catalog"></div>
      </section>

      <aside id="patient-sidebar"></aside>
    </div>
  `;

  document.getElementById('med-search').addEventListener('input', (e) => {
    state.q = e.target.value.trim();
    loadCatalog();
  });
  document.getElementById('rx-type-filter').addEventListener('change', (e) => {
    state.rx = e.target.value;
    loadCatalog();
  });

  await refreshPatientData();

  if (state.user && state.user.role === 'patient') {
    connectTrackingWebSocket();
  }
}

await bootstrap();
