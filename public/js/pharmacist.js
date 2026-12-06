import { apiFetch, escapeHtml, formatPrice, showToast } from './api.js';
import { initHeader } from './layout.js';

async function loadPrescriptions() {
  const status = document.getElementById('rx-filter').value;
  const { prescriptions } = await apiFetch(
    `/api/pharmacist/prescriptions?status=${encodeURIComponent(status)}`
  );
  const list = document.getElementById('rx-list');

  if (!prescriptions.length) {
    list.innerHTML =
      '<div style="color:var(--ink-muted);padding:1rem 0;">No prescriptions match this filter.</div>';
    return;
  }

  list.innerHTML = prescriptions
    .map(
      (rx) => `
      <div class="card" style="box-shadow:none;background:var(--surface-muted);" data-rx-id="${rx.id}">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:0.6rem;align-items:center;">
          <div>
            <strong>${escapeHtml(rx.rx_code)}</strong> &mdash; ${escapeHtml(rx.medication_name)}
            <span style="color:var(--ink-muted);font-size:0.86rem;">(${escapeHtml(rx.medication_dosage)})</span>
          </div>
          <span class="badge badge-${escapeHtml(rx.status)}">${escapeHtml(rx.status)}</span>
        </div>

        <div style="font-size:0.88rem;color:var(--ink-muted);margin:0.45rem 0;">
          Patient: <strong style="color:var(--ink);">${escapeHtml(rx.patient_name)}</strong> &bull;
          Prescriber: <strong style="color:var(--ink);">${escapeHtml(rx.prescriber_name)}</strong> &bull;
          Stock: ${rx.medication_stock}
        </div>

        ${rx.notes ? `<div style="font-size:0.88rem;margin-bottom:0.55rem;">Rx Notes: ${escapeHtml(rx.notes)}</div>` : ''}

        <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;">
          <input
            class="input rx-note-input"
            data-id="${rx.id}"
            style="flex:1;min-width:220px;"
            value="${escapeHtml(rx.pharmacist_notes || '')}"
            placeholder="Pharmacist verification notes..."
          />
          <button class="btn btn-primary btn-sm rx-action-btn" data-id="${rx.id}" data-status="approved" type="button">Approve</button>
          <button class="btn btn-outline btn-sm rx-action-btn" data-id="${rx.id}" data-status="dispensed" type="button">Dispense</button>
          <button class="btn btn-danger btn-sm rx-action-btn" data-id="${rx.id}" data-status="rejected" type="button">Reject</button>
        </div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('.rx-action-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.id);
      const nextStatus = btn.dataset.status;
      const noteInput = list.querySelector(`.rx-note-input[data-id="${id}"]`);
      try {
        await apiFetch(`/api/pharmacist/prescriptions/${id}/review`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: nextStatus,
            pharmacistNotes: noteInput.value.trim(),
          }),
        });
        showToast(`Prescription marked ${nextStatus}`);
        await Promise.all([loadPrescriptions(), loadMedications()]);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

async function loadMedications() {
  const { medications } = await apiFetch('/api/pharmacist/medications');
  const tbody = document.getElementById('med-tbody');
  tbody.innerHTML = medications
    .map(
      (med) => `
      <tr>
        <td>
          <strong>${escapeHtml(med.name)}</strong>
          <div style="font-size:0.8rem;color:var(--ink-muted);">${escapeHtml(med.generic_name)}</div>
        </td>
        <td>${escapeHtml(med.dosage)}</td>
        <td>
          <span class="badge ${med.requires_rx ? 'badge-pending' : 'badge-approved'}">
            ${med.requires_rx ? 'Rx Only' : 'OTC'}
          </span>
        </td>
        <td>${formatPrice(med.price_cents)}</td>
        <td>
          <input class="input med-stock-input" data-id="${med.id}" type="number" min="0" value="${med.stock}" style="width:84px;" />
        </td>
        <td>
          <button class="btn btn-outline btn-sm save-stock-btn" data-id="${med.id}" type="button">Save</button>
        </td>
      </tr>
    `
    )
    .join('');

  tbody.querySelectorAll('.save-stock-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.id);
      const input = tbody.querySelector(`.med-stock-input[data-id="${id}"]`);
      try {
        await apiFetch(`/api/pharmacist/medications/${id}/stock`, {
          method: 'PATCH',
          body: JSON.stringify({ stock: Number(input.value) }),
        });
        showToast('Inventory updated');
        await Promise.all([loadPrescriptions(), loadMedications()]);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

const user = await initHeader('pharmacist');
const root = document.getElementById('pharmacist-root');

if (!user || user.role !== 'pharmacist') {
  root.innerHTML = `
    <div class="card" style="max-width:520px;margin:1.5rem auto;text-align:center;">
      <h1 style="margin:0 0 0.5rem;font-size:1.35rem;">Pharmacist Access Required</h1>
      <p style="margin:0 0 1.2rem;color:var(--ink-muted);">
        Sign in with a verified pharmacist account (demo: <code>nadia.rx@medidrop.local</code>) to verify prescriptions and manage stock.
      </p>
      <a class="btn btn-primary" href="/auth.html?next=/pharmacist.html">Sign In as Pharmacist</a>
    </div>
  `;
} else {
  root.innerHTML = `
    <section class="card">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.75rem;margin-bottom:1rem;">
        <div>
          <h1 style="margin:0;font-size:1.35rem;">Prescription Verification Queue</h1>
          <p style="margin:0.2rem 0 0;color:var(--ink-muted);font-size:0.9rem;">
            Verify prescriber details, approve or reject requests, and dispense verified prescriptions.
          </p>
        </div>
        <select class="select" id="rx-filter" style="width:170px;">
          <option value="all">All statuses</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="dispensed">Dispensed</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>
      <div class="rx-list" id="rx-list"></div>
    </section>

    <section class="card">
      <h2 style="margin:0 0 0.9rem;font-size:1.2rem;">Medication Inventory</h2>
      <div style="overflow-x:auto;">
        <table>
          <thead>
            <tr>
              <th>Medication</th>
              <th>Dosage</th>
              <th>Type</th>
              <th>Price</th>
              <th>Stock</th>
              <th>Update</th>
            </tr>
          </thead>
          <tbody id="med-tbody"></tbody>
        </table>
      </div>
    </section>
  `;

  document.getElementById('rx-filter').addEventListener('change', loadPrescriptions);
  await Promise.all([loadPrescriptions(), loadMedications()]);
}
