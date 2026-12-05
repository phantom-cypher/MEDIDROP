const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

async function startTestServer() {
  const { app, db } = createApp({ dbPath: ':memory:' });
  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const { port } = server.address();
  return { server, db, baseUrl: `http://127.0.0.1:${port}` };
}

test('health check and planned module status endpoints respond', async () => {
  const { server, db, baseUrl } = await startTestServer();
  try {
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.service, 'medidrop');

    for (const mod of ['auth', 'patient', 'deliveries']) {
      const res = await fetch(`${baseUrl}/api/${mod}/status`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.module, mod);
    }
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
  }
});

test('pharmacist prescription verification, dispensing stock decrement, and inventory update', async () => {
  const { server, db, baseUrl } = await startTestServer();
  try {
    const rxListRes = await fetch(`${baseUrl}/api/pharmacist/prescriptions?status=pending`);
    assert.equal(rxListRes.status, 200);
    const { prescriptions } = await rxListRes.json();
    assert.equal(prescriptions.length, 2);

    const target = prescriptions[0];
    const initialStock = target.medication_stock;

    // Approve prescription
    const approveRes = await fetch(
      `${baseUrl}/api/pharmacist/prescriptions/${target.id}/review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'approved',
          pharmacistNotes: 'Verified dosage and prescriber.',
        }),
      }
    );
    assert.equal(approveRes.status, 200);
    const approved = (await approveRes.json()).prescription;
    assert.equal(approved.status, 'approved');

    // Dispense prescription -> decrements stock by 1
    const dispenseRes = await fetch(
      `${baseUrl}/api/pharmacist/prescriptions/${target.id}/review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'dispensed',
          pharmacistNotes: 'Packed for courier.',
        }),
      }
    );
    assert.equal(dispenseRes.status, 200);
    const dispensed = (await dispenseRes.json()).prescription;
    assert.equal(dispensed.status, 'dispensed');
    assert.equal(dispensed.medication_stock, initialStock - 1);

    // Direct stock adjustment
    const stockRes = await fetch(
      `${baseUrl}/api/pharmacist/medications/${target.medication_id}/stock`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stock: 100 }),
      }
    );
    assert.equal(stockRes.status, 200);
    const medData = await stockRes.json();
    assert.equal(medData.medication.stock, 100);
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
  }
});
