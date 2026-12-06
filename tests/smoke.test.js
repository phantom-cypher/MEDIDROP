const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { WebSocket } = require('ws');
const { createApp } = require('../src/app');

async function startTestServer() {
  const { app, db, realtime } = createApp({ dbPath: ':memory:' });
  const server = http.createServer(app);
  realtime.attachServer(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    db,
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
  };
}

function extractCookie(res) {
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const raw = setCookie.find((c) => c.startsWith('medidrop_token='));
  return raw ? raw.split(';')[0] : '';
}

test('health check and static HTML pages respond', async () => {
  const { server, db, baseUrl } = await startTestServer();
  try {
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.service, 'medidrop');

    for (const page of ['/', '/auth.html', '/patient.html', '/pharmacist.html', '/courier.html']) {
      const res = await fetch(`${baseUrl}${page}`);
      assert.equal(res.status, 200, `Expected 200 for ${page}`);
    }
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
  }
});

test('role-based auth blocks unauthorized access and enforces pharmacist license', async () => {
  const { server, db, baseUrl } = await startTestServer();
  try {
    const unauthPharm = await fetch(`${baseUrl}/api/pharmacist/prescriptions`);
    assert.equal(unauthPharm.status, 401);

    const noLicensePharm = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'No License',
        email: 'nolicense@medidrop.local',
        role: 'pharmacist',
        password: 'password123',
      }),
    });
    assert.equal(noLicensePharm.status, 400);

    const patientLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'kwame@medidrop.local',
        password: 'password123',
      }),
    });
    assert.equal(patientLogin.status, 200);
    const patientCookie = extractCookie(patientLogin);

    // Patient cannot access pharmacist queue
    const forbidden = await fetch(`${baseUrl}/api/pharmacist/prescriptions`, {
      headers: { Cookie: patientCookie },
    });
    assert.equal(forbidden.status, 403);
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
  }
});

test('end-to-end patient Rx submission, pharmacist approval, and verified order checkout', async () => {
  const { server, db, baseUrl } = await startTestServer();
  try {
    // Register a fresh patient
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ama Darko',
        email: 'ama@medidrop.local',
        role: 'patient',
        password: 'password123',
      }),
    });
    assert.equal(regRes.status, 201);
    const amaCookie = extractCookie(regRes);

    // Log in as Pharmacist
    const pharmLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'nadia.rx@medidrop.local',
        password: 'password123',
      }),
    });
    assert.equal(pharmLogin.status, 200);
    const pharmCookie = extractCookie(pharmLogin);

    // Fetch catalog
    const { medications } = await (
      await fetch(`${baseUrl}/api/patient/medications`)
    ).json();
    const rxMed = medications.find((m) => m.requires_rx === 1);
    const otcMed = medications.find((m) => m.requires_rx === 0);
    assert.ok(rxMed && otcMed);

    // Ordering Rx med without approved Rx is rejected (403)
    const blockedOrder = await fetch(`${baseUrl}/api/patient/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: amaCookie },
      body: JSON.stringify({
        items: [{ medicationId: rxMed.id, quantity: 1 }],
        deliveryAddress: '14 Independence Ave, Accra',
      }),
    });
    assert.equal(blockedOrder.status, 403);

    // Patient submits Rx
    const submitRx = await fetch(`${baseUrl}/api/patient/prescriptions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: amaCookie },
      body: JSON.stringify({
        medicationId: rxMed.id,
        prescriberName: 'Dr. Mensah',
        notes: 'Take daily',
      }),
    });
    assert.equal(submitRx.status, 201);
    const submittedRx = (await submitRx.json()).prescription;
    assert.equal(submittedRx.status, 'pending');

    // Pharmacist approves Rx
    const approveRes = await fetch(
      `${baseUrl}/api/pharmacist/prescriptions/${submittedRx.id}/review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: pharmCookie },
        body: JSON.stringify({
          status: 'approved',
          pharmacistNotes: 'Verified valid Rx',
        }),
      }
    );
    assert.equal(approveRes.status, 200);
    assert.equal((await approveRes.json()).prescription.status, 'approved');

    // Patient places order for approved Rx med + OTC med with custom drop-off pin
    const orderRes = await fetch(`${baseUrl}/api/patient/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: amaCookie },
      body: JSON.stringify({
        items: [
          { medicationId: rxMed.id, quantity: 1 },
          { medicationId: otcMed.id, quantity: 2 },
        ],
        deliveryAddress: '14 Independence Ave, Accra',
        destLat: 5.581,
        destLng: -0.182,
      }),
    });
    assert.equal(orderRes.status, 201);
    const { order } = await orderRes.json();
    assert.equal(order.total_cents, rxMed.price_cents + otcMed.price_cents * 2);
    assert.equal(order.delivery_status, 'assigned');
    assert.equal(order.dest_lat, 5.581);
    assert.ok(order.eta_minutes > 0);

    // Verify prescription is now dispensed and stock decremented
    const amaRxList = await (
      await fetch(`${baseUrl}/api/patient/prescriptions`, {
        headers: { Cookie: amaCookie },
      })
    ).json();
    assert.equal(amaRxList.prescriptions[0].status, 'dispensed');

    const { medications: afterMeds } = await (
      await fetch(`${baseUrl}/api/patient/medications`)
    ).json();
    assert.equal(
      afterMeds.find((m) => m.id === rxMed.id).stock,
      rxMed.stock - 1
    );
    assert.equal(
      afterMeds.find((m) => m.id === otcMed.id).stock,
      otcMed.stock - 2
    );

    // Courier logs in, claims delivery, and advances status to delivered
    const courierLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'tunde.courier@medidrop.local',
        password: 'password123',
      }),
    });
    assert.equal(courierLogin.status, 200);
    const courierCookie = extractCookie(courierLogin);

    const deliveriesRes = await fetch(`${baseUrl}/api/deliveries`, {
      headers: { Cookie: courierCookie },
    });
    assert.equal(deliveriesRes.status, 200);
    const { deliveries } = await deliveriesRes.json();
    assert.equal(deliveries.length, 1);
    const delivery = deliveries[0];

    const claimRes = await fetch(
      `${baseUrl}/api/deliveries/${delivery.id}/claim`,
      { method: 'POST', headers: { Cookie: courierCookie } }
    );
    assert.equal(claimRes.status, 200);
    assert.equal((await claimRes.json()).delivery.courier_name, 'Tunde Adeyemi');

    const transitRes = await fetch(
      `${baseUrl}/api/deliveries/${delivery.id}/location`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: courierCookie },
        body: JSON.stringify({ lat: 5.571, lng: -0.194 }),
      }
    );
    assert.equal(transitRes.status, 200);
    const transitDelivery = (await transitRes.json()).delivery;
    assert.equal(transitDelivery.order_status, 'out_for_delivery');
    assert.equal(transitDelivery.courier_lat, 5.571);
    assert.ok(transitDelivery.distance_km < delivery.distance_km);

    // Advance route step
    const advRes = await fetch(
      `${baseUrl}/api/deliveries/${delivery.id}/advance-route`,
      { method: 'POST', headers: { Cookie: courierCookie } }
    );
    assert.equal(advRes.status, 200);
    const advDelivery = (await advRes.json()).delivery;
    assert.ok(advDelivery.distance_km < transitDelivery.distance_km);

    const deliveredRes = await fetch(
      `${baseUrl}/api/deliveries/${delivery.id}/status`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: courierCookie },
        body: JSON.stringify({ status: 'delivered' }),
      }
    );
    assert.equal(deliveredRes.status, 200);
    const delivered = (await deliveredRes.json()).delivery;
    assert.equal(delivered.order_status, 'delivered');
    assert.equal(delivered.eta_minutes, 0);

    // Patient sees live delivered status via tracking endpoint
    const trackingRes = await fetch(
      `${baseUrl}/api/patient/orders/${order.id}/tracking`,
      { headers: { Cookie: amaCookie } }
    );
    assert.equal(trackingRes.status, 200);
    const tracked = (await trackingRes.json()).order;
    assert.equal(tracked.delivery_status, 'delivered');
    assert.equal(tracked.courier_lat, 5.581);
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
  }
});

test('real-time WebSocket GPS stream updates patient map instantaneously', async () => {
  const { server, db, baseUrl, wsUrl } = await startTestServer();
  let wsPatient = null;
  let wsCourier = null;
  try {
    const patientLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'kwame@medidrop.local', password: 'password123' }),
    });
    const patientCookie = extractCookie(patientLogin);

    const courierLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'tunde.courier@medidrop.local',
        password: 'password123',
      }),
    });
    const courierCookie = extractCookie(courierLogin);

    const { medications } = await (
      await fetch(`${baseUrl}/api/patient/medications`)
    ).json();
    const otcMed = medications.find((m) => m.requires_rx === 0);

    const orderRes = await fetch(`${baseUrl}/api/patient/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: patientCookie },
      body: JSON.stringify({
        items: [{ medicationId: otcMed.id, quantity: 1 }],
        deliveryAddress: '10 Oxford Street, Osu',
        destLat: 5.575,
        destLng: -0.185,
      }),
    });
    assert.equal(orderRes.status, 201);
    const { order } = await orderRes.json();

    const patientEvents = [];
    wsPatient = new WebSocket(wsUrl, { headers: { Cookie: patientCookie } });
    await new Promise((resolve, reject) => {
      wsPatient.once('error', reject);
      wsPatient.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        patientEvents.push(msg);
        if (msg.type === 'connected') {
          wsPatient.send(JSON.stringify({ type: 'track:order', orderId: order.id }));
        } else if (msg.type === 'track:subscribed') {
          resolve();
        }
      });
    });

    wsCourier = new WebSocket(wsUrl, { headers: { Cookie: courierCookie } });
    await new Promise((resolve, reject) => {
      wsCourier.once('error', reject);
      wsCourier.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'connected') resolve();
      });
    });

    // Courier streams a live GPS ping over WebSocket
    wsCourier.send(
      JSON.stringify({
        type: 'gps:update',
        deliveryId: order.delivery_id,
        lat: 5.568,
        lng: -0.195,
      })
    );

    await new Promise((resolve) => setTimeout(resolve, 120));

    const gpsUpdate = patientEvents.find((e) => e.type === 'delivery:updated');
    assert.ok(gpsUpdate, 'Expected patient to receive real-time GPS delivery:updated');
    assert.equal(gpsUpdate.delivery.courier_lat, 5.568);
    assert.equal(gpsUpdate.delivery.courier_lng, -0.195);
    assert.equal(gpsUpdate.delivery.status, 'in_transit');
  } finally {
    if (wsPatient) wsPatient.close();
    if (wsCourier) wsCourier.close();
    await new Promise((r) => server.close(r));
    db.close();
  }
});
