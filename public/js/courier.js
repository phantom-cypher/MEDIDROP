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

async function updateCourierCoords(deliveryId, lat, lng) {
  try {
    await apiFetch(`/api/deliveries/${deliveryId}/location`, {
      method: 'PATCH',
      body: JSON.stringify({ lat, lng }),
    });
    showToast(`Updated GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
    await loadDeliveries();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadDeliveries() {
  const status = document.getElementById('delivery-filter').value;
  const { deliveries } = await apiFetch(
    `/api/deliveries?status=${encodeURIComponent(status)}`
  );
  const list = document.getElementById('delivery-list');

  if (!deliveries.length) {
    list.innerHTML =
      '<div style="color:var(--ink-muted);padding:1rem 0;">No deliveries match this filter. Once a patient places an order, it appears here automatically.</div>';
    return;
  }

  list.innerHTML = deliveries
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
            ${d.items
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
                  <button class="btn btn-primary btn-sm advance-btn" data-id="${d.id}" type="button" ${d.status === 'delivered' ? 'disabled' : ''}>Advance Route</button>
                  <button class="btn btn-outline btn-sm gps-btn" data-id="${d.id}" type="button" ${d.status === 'delivered' ? 'disabled' : ''}>Share Device GPS</button>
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

  for (const d of deliveries) {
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
          ? 'Click anywhere on map to move courier GPS'
          : '',
      height: 210,
      onMapClick:
        canUpdate && d.status !== 'delivered'
          ? (coords) => updateCourierCoords(d.id, coords.lat, coords.lng)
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

  list.querySelectorAll('.advance-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/deliveries/${Number(btn.dataset.id)}/advance-route`, {
          method: 'POST',
        });
        showToast('Advanced courier along delivery route');
        await loadDeliveries();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  list.querySelectorAll('.gps-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!navigator.geolocation) {
        showToast('Geolocation not supported by browser', 'error');
        return;
      }
      const id = Number(btn.dataset.id);
      navigator.geolocation.getCurrentPosition(
        (pos) => updateCourierCoords(id, pos.coords.latitude, pos.coords.longitude),
        () => showToast('Unable to read device GPS — click map or use Advance Route', 'error')
      );
    });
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
          <h1 style="margin:0;font-size:1.35rem;">Courier Delivery Dispatch &amp; Live Map</h1>
          <p style="margin:0.2rem 0 0;color:var(--ink-muted);font-size:0.9rem;">
            Claim pharmacy orders, click the map or press Advance Route to stream live GPS updates, and complete deliveries.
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
}
