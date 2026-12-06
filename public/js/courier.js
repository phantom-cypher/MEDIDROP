import { apiFetch, escapeHtml, formatPrice, showToast } from './api.js';
import { initHeader } from './layout.js';

const STATUS_LABELS = {
  assigned: 'Assigned / Ready',
  picked_up: 'Picked Up',
  in_transit: 'In Transit',
  delivered: 'Delivered',
};

let currentUser = null;
let couriers = [];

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
        <article class="card" style="box-shadow:none;background:var(--surface-muted);display:grid;gap:0.65rem;">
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

          <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;">
            ${
              currentUser.role === 'courier' && !d.courier_id
                ? `<button class="btn btn-outline btn-sm claim-btn" data-id="${d.id}" type="button">Claim Delivery</button>`
                : ''
            }
            ${
              currentUser.role === 'pharmacist' && couriers.length
                ? `
                  <select class="select assign-select" data-id="${d.id}" style="width:200px;">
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
                  <button class="btn btn-outline btn-sm status-btn" data-id="${d.id}" data-status="picked_up" type="button" ${d.status === 'picked_up' || d.status === 'delivered' ? 'disabled' : ''}>Mark Picked Up</button>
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
          <h1 style="margin:0;font-size:1.35rem;">Courier Delivery Dispatch</h1>
          <p style="margin:0.2rem 0 0;color:var(--ink-muted);font-size:0.9rem;">
            Claim pharmacy orders and update live handoff milestones from pickup to doorstep delivery.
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
