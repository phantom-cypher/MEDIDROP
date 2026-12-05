function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatPrice(cents) {
  return `$${(Number(cents || 0) / 100).toFixed(2)}`;
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Request failed');
  return data;
}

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
        await Promise.all([loadPrescriptions(), loadMedications()]);
      } catch (err) {
        alert(err.message);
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
        await Promise.all([loadPrescriptions(), loadMedications()]);
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

document.getElementById('rx-filter').addEventListener('change', loadPrescriptions);

await Promise.all([loadPrescriptions(), loadMedications()]);
