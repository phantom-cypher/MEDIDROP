import { apiFetch, escapeHtml, formatPrice, showToast } from './api.js';
import { initHeader } from './layout.js';
import { renderDeliveryMap } from './map-widget.js';

const STATUS_LABELS = {
  assigned: 'Assigned / Ready',
  picked_up: 'Picked Up',
  in_transit: 'In Transit',
  delivered: 'Delivered',
};

let currentUser = null;
let couriers = [];
let deliveriesCache = [];
let ws = null;
let wsConnected = false;
let activeGpsWatch = null; // { deliveryId, watchId }
let activeSimTimer = null; // { deliveryId, timerId }

function updateSocketBadge() {
  const badge = document.getElementById('courier-ws-badge');
  if (!badge) return;
  badge.textContent = wsConnected ? 'Live GPS Connected' : 'Connecting GPS...';
  badge.className = `badge ${wsConnected ? 'badge-approved' : 'badge-pending'}`;
}

function stopLiveGpsWatch() {
  if (activeGpsWatch !== null) {
    navigator.geolocation?.clearWatch(activeGpsWatch.watchId);
    activeGpsWatch = null;
  }
}

function stopTripSimulation() {
  if (activeSimTimer !== null) {
    clearInterval(activeSimTimer.timerId);
    activeSimTimer = null;
  }
}

async function sendGpsUpdate(deliveryId, lat, lng) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'gps:update', deliveryId, lat, lng }));
    return;
  }
  await apiFetch(`/api/deliveries/${deliveryId}/location`, {
    method: 'PATCH',
    body: JSON.stringify({ lat, lng }),
  });
  await loadDeliveries();
}

function toggleDeviceGpsWatch(deliveryId) {
  if (activeGpsWatch && activeGpsWatch.deliveryId === deliveryId) {
    stopLiveGpsWatch();
    showToast('Stopped live GPS stream');
    renderDeliveriesList();
    return;
  }

  if (!navigator.geolocation) {
    showToast('Device geolocation is not supported in this browser', 'error');
    return;
  }

  stopLiveGpsWatch();
  stopTripSimulation();

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      sendGpsUpdate(deliveryId, pos.coords.latitude, pos.coords.longitude);
    },
    () => {
      showToast('Unable to access device GPS — use Simulate Live Trip or click the map', 'error');
      stopLiveGpsWatch();
      renderDeliveriesList();
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 }
  );

  activeGpsWatch = { deliveryId, watchId };
  showToast('Live GPS streaming started');
  renderDeliveriesList();
}

function toggleTripSimulation(deliveryId) {
  if (activeSimTimer && activeSimTimer.deliveryId === deliveryId) {
    stopTripSimulation();
    showToast('Stopped trip simulation');
    renderDeliveriesList();
    return;
  }

  stopLiveGpsWatch();
  stopTripSimulation();

  const timerId = setInterval(async () => {
    const d = deliveriesCache.find((item) => item.id === deliveryId);
    if (!d || d.status === 'delivered') {
      stopTripSimulation();
      renderDeliveriesList();
      return;
    }

    const dLat = d.dest_lat - d.courier_lat;
    const dLng = d.dest_lng - d.courier_lng;
    const distApprox = Math.hypot(dLat, dLng);

    if (distApprox < 0.0025) {
      stopTripSimulation();
      await apiFetch(`/api/deliveries/${deliveryId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'delivered' }),
      });
      showToast(`Order #${d.order_id} delivered!`);
      return;
    }

    const nextLat = Number((d.courier_lat + dLat * 0.28).toFixed(5));
    const nextLng = Number((d.courier_lng + dLng * 0.28).toFixed(5));
    await sendGpsUpdate(deliveryId, nextLat, nextLng);
  }, 1200);

  activeSimTimer = { deliveryId, timerId };
  showToast('Streaming live route GPS updates...');
  renderDeliveriesList();
}

function renderDeliveriesList() {
  const list = document.getElementById('delivery-list');
  if (!list) return;

  if (!deliveriesCache.length) {
    list.innerHTML =
      '<div style="color:var(--ink-muted);padding:1rem 0;">No deliveries match this filter. Once a patient places an order, it appears here automatically.</div>';
    return;
  }

  list.innerHTML = deliveriesCache
    .map((d) => {
      const badgeClass =
        d.status === 'delivered'
          ? 'badge-approved'
          : d.status === 'in_transit' || d.status === 'picked_up'
            ? 'badge-pending'
            : 'badge-dispensed';

      const canUpdate =
        currentUser.role === 'pharmacist' ||
        !d.courier_id ||
        d.courier_id === currentUser.id;
      const isWatching = activeGpsWatch?.deliveryId === d.id;
      const isSimulating = activeSimTimer?.deliveryId === d.id;

      return `
        <article class="card" style="box-shadow:none;background:var(--surface-muted);display:grid;gap:0.75rem;">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.6rem;">
            <div>
              <strong>Delivery #${d.id}</strong> &mdash; Order #${d.order_id}
              <span style="color:var(--ink-muted);font-size:0.86rem;">(${formatPrice(d.total_cents)})</span>
            </div>
            <span class="badge ${badgeClass}">${escapeHtml(STATUS_LABELS[d.status] || d.status)}</span>
          </div>

          <div style="font-size:0.88rem;color:var(--ink-muted);">
            Patient: <strong style="color:var(--ink);">${escapeHtml(d.patient_name)}</strong> &bull;
            Address: <strong style="color:var(--ink);">${escapeHtml(d.delivery_address)}</strong> &bull;
            Courier: <strong style="color:var(--ink);">${escapeHtml(d.courier_name || 'Unclaimed')}</strong>
          </div>

          <div style="font-size:0.86rem;">
            Items:
            ${(d.items || [])
              .map(
                (item) =>
                  `${escapeHtml(item.medication_name)} (${escapeHtml(item.medication_dosage)}) &times; ${item.quantity}`
              )
              .join(', ')}
          </div>

          <div id="courier-map-${d.id}"></div>

          <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;">
            ${
              currentUser.role === 'courier' && !d.courier_id
                ? `<button class="btn btn-outline btn-sm claim-btn" data-id="${d.id}" type="button">Claim Delivery</button>`
                : ''
            }
            ${
              currentUser.role === 'pharmacist' && couriers.length
                ? `
                  <select class="select assign-select" data-id="${d.id}" style="width:190px;">
                    <option value="">Assign courier...</option>
                    ${couriers
                      .map(
                        (c) => `<option value="${c.id}" ${d.courier_id === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
                      )
                      .join('')}
                  </select>
                `
                : ''
            }
            ${
              canUpdate
                ? `
                  <button class="btn ${isWatching ? 'btn-danger' : 'btn-primary'} btn-sm gps-watch-btn" data-id="${d.id}" type="button" ${d.status === 'delivered' ? 'disabled' : ''}>
                    ${isWatching ? 'Stop Live GPS' : 'Start Live GPS'}
                  </button>
                  <button class="btn ${isSimulating ? 'btn-danger' : 'btn-outline'} btn-sm sim-trip-btn" data-id="${d.id}" type="button" ${d.status === 'delivered' ? 'disabled' : ''}>
                    ${isSimulating ? 'Stop Trip' : 'Simulate Live Trip'}
                  </button>
                  <button class="btn btn-outline btn-sm status-btn" data-id="${d.id}" data-status="picked_up" type="button" ${d.status === 'picked_up' || d.status === 'delivered' ? 'disabled' : ''}>Picked Up</button>
                  <button class="btn btn-outline btn-sm status-btn" data-id="${d.id}" data-status="in_transit" type="button" ${d.status === 'in_transit' || d.status === 'delivered' ? 'disabled' : ''}>In Transit</button>
                  <button class="btn btn-primary btn-sm status-btn" data-id="${d.id}" data-status="delivered" type="button" ${d.status === 'delivered' ? 'disabled' : ''}>Mark Delivered</button>
                `
                : `<span style="font-size:0.82rem;color:var(--ink-muted);">Assigned to another courier</span>`
            }
          </div>
        </article>
      `;
    })
    .join('');

  for (const d of deliveriesCache) {
    const mapHost = document.getElementById(`courier-map-${d.id}`);
    if (!mapHost) continue;
    const canUpdate =
      currentUser.role === 'pharmacist' ||
      !d.courier_id ||
      d.courier_id === currentUser.id;
    renderDeliveryMap(mapHost, {
      pharmacy: { lat: d.pharmacy_lat, lng: d.pharmacy_lng },
      courier: { lat: d.courier_lat, lng: d.courier_lng },
      destination: { lat: d.dest_lat, lng: d.dest_lng },
      status: d.status,
      etaMinutes: d.eta_minutes,
      distanceKm: d.distance_km,
      interactiveHint:
        canUpdate && d.status !== 'delivered'
          ? 'Click anywhere on map to stream GPS'
          : '',
      height: 210,
      onMapClick:
        canUpdate && d.status !== 'delivered'
          ? (coords) => sendGpsUpdate(d.id, coords.lat, coords.lng)
          : null,
    });
  }

  list.querySelectorAll('.claim-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/deliveries/${Number(btn.dataset.id)}/claim`, {
          method: 'POST',
        });
        showToast('Delivery claimed');
        await loadDeliveries();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  list.querySelectorAll('.assign-select').forEach((sel) => {
    sel.addEventListener('change', async () => {
      if (!sel.value) return;
      try {
        await apiFetch(`/api/deliveries/${Number(sel.dataset.id)}/assign`, {
          method: 'PATCH',
          body: JSON.stringify({ courierId: Number(sel.value) }),
        });
        showToast('Courier assigned');
        await loadDeliveries();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  list.querySelectorAll('.gps-watch-btn').forEach((btn) => {
    btn.addEventListener('click', () => toggleDeviceGpsWatch(Number(btn.dataset.id)));
  });

  list.querySelectorAll('.sim-trip-btn').forEach((btn) => {
    btn.addEventListener('click', () => toggleTripSimulation(Number(btn.dataset.id)));
  });

  list.querySelectorAll('.status-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/deliveries/${Number(btn.dataset.id)}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: btn.dataset.status }),
        });
        showToast(`Delivery marked ${btn.dataset.status.replace('_', ' ')}`);
        await loadDeliveries();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

async function loadDeliveries() {
  const status = document.getElementById('delivery-filter').value;
  const { deliveries } = await apiFetch(
    `/api/deliveries?status=${encodeURIComponent(status)}`
  );
  deliveriesCache = deliveries;
  renderDeliveriesList();
}

function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

  ws.addEventListener('open', () => {
    wsConnected = true;
    updateSocketBadge();
  });

  ws.addEventListener('close', () => {
    wsConnected = false;
    updateSocketBadge();
    setTimeout(connectWebSocket, 2500);
  });

  ws.addEventListener('message', (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'delivery:updated' && msg.delivery) {
        const idx = deliveriesCache.findIndex((d) => d.id === msg.delivery.id);
        if (idx >= 0) {
          deliveriesCache[idx] = {
            ...deliveriesCache[idx],
            ...msg.delivery,
          };
          renderDeliveriesList();
        } else {
          loadDeliveries().catch(() => {});
        }
      }
    } catch {
      // Ignore malformed payloads
    }
  });
}

currentUser = await initHeader('courier');
const root = document.getElementById('courier-root');

if (!currentUser || !['courier', 'pharmacist'].includes(currentUser.role)) {
  root.innerHTML = `
    <div class="card" style="max-width:520px;margin:1.5rem auto;text-align:center;">
      <h1 style="margin:0 0 0.5rem;font-size:1.35rem;">Courier or Pharmacist Access Required</h1>
      <p style="margin:0 0 1.2rem;color:var(--ink-muted);">
        Sign in with a courier account (demo: <code>tunde.courier@medidrop.local</code>) or pharmacist account to manage deliveries.
      </p>
      <a class="btn btn-primary" href="/auth.html?next=/courier.html">Sign In as Courier</a>
    </div>
  `;
} else {
  if (currentUser.role === 'pharmacist') {
    const res = await apiFetch('/api/deliveries/couriers');
    couriers = res.couriers;
  }

  root.innerHTML = `
    <section class="card">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.75rem;margin-bottom:1rem;">
        <div>
          <div style="display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;">
            <h1 style="margin:0;font-size:1.35rem;">Courier Delivery Dispatch &amp; Real-Time GPS</h1>
            <span class="badge badge-pending" id="courier-ws-badge">Connecting GPS...</span>
          </div>
          <p style="margin:0.2rem 0 0;color:var(--ink-muted);font-size:0.9rem;">
            Stream live device GPS via WebSockets, simulate a live trip, or click the map to move the courier marker in real time.
          </p>
        </div>
        <select class="select" id="delivery-filter" style="width:175px;">
          <option value="all">All deliveries</option>
          <option value="assigned">Assigned / Ready</option>
          <option value="picked_up">Picked Up</option>
          <option value="in_transit">In Transit</option>
          <option value="delivered">Delivered</option>
        </select>
      </div>
      <div class="rx-list" id="delivery-list"></div>
    </section>
  `;

  document
    .getElementById('delivery-filter')
    .addEventListener('change', loadDeliveries);
  await loadDeliveries();
  connectWebSocket();
}
