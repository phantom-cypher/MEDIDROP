const { WebSocketServer } = require('ws');
const { createAuthHelpers } = require('./middleware/auth');
const { haversineKm, estimateEtaMinutes } = require('./geo');

/**
 * WebSocket hub for real-time courier GPS streaming and live patient order tracking.
 * @param {import('node:sqlite').DatabaseSync} db
 */
function createRealtimeHub(db) {
  const { resolveUserFromRequest } = createAuthHelpers(db);

  const findOrderOwnerStmt = db.prepare('SELECT id, patient_id FROM orders WHERE id = ?');
  const findDeliveryStmt = db.prepare(`
    SELECT
      d.id, d.order_id, d.courier_id, d.status,
      d.pharmacy_lat, d.pharmacy_lng, d.courier_lat, d.courier_lng, d.dest_lat, d.dest_lng, d.eta_minutes,
      d.updated_at,
      o.patient_id, o.delivery_address, o.total_cents, o.status AS order_status,
      p.name AS patient_name,
      c.name AS courier_name
    FROM deliveries d
    JOIN orders o ON o.id = d.order_id
    JOIN users p ON p.id = o.patient_id
    LEFT JOIN users c ON c.id = d.courier_id
    WHERE d.id = ?
  `);
  const updateDeliveryGpsStmt = db.prepare(`
    UPDATE deliveries
    SET status = ?, courier_id = COALESCE(courier_id, ?), courier_lat = ?, courier_lng = ?, eta_minutes = ?, updated_at = datetime('now')
    WHERE id = ?
  `);
  const updateOrderStatusStmt = db.prepare('UPDATE orders SET status = ? WHERE id = ?');

  /** @type {Set<import('ws').WebSocket & { user?: object, orderIds?: Set<number>, watchDispatch?: boolean }>} */
  const clients = new Set();

  function safeSend(ws, payload) {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
    }
  }

  function broadcastDeliveryUpdate(delivery) {
    if (!delivery) return;
    const distanceKm = Number(
      haversineKm(
        delivery.courier_lat,
        delivery.courier_lng,
        delivery.dest_lat,
        delivery.dest_lng
      ).toFixed(2)
    );
    const enriched = { ...delivery, distance_km: distanceKm };

    for (const ws of clients) {
      if (
        ws.watchDispatch ||
        (ws.orderIds && ws.orderIds.has(Number(delivery.order_id)))
      ) {
        safeSend(ws, { type: 'delivery:updated', delivery: enriched });
      }
    }
  }

  function attachServer(httpServer) {
    const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

    wss.on('connection', (ws, req) => {
      const user = resolveUserFromRequest(req);
      if (!user) {
        ws.close(4001, 'Unauthorized');
        return;
      }

      ws.user = user;
      ws.orderIds = new Set();
      ws.watchDispatch = user.role === 'courier' || user.role === 'pharmacist';
      clients.add(ws);

      safeSend(ws, { type: 'connected', role: user.role });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());

          if (msg?.type === 'track:order') {
            const orderId = Number(msg.orderId);
            if (!Number.isInteger(orderId) || orderId <= 0) return;
            const order = findOrderOwnerStmt.get(orderId);
            if (
              order &&
              (order.patient_id === user.id ||
                user.role === 'courier' ||
                user.role === 'pharmacist')
            ) {
              ws.orderIds.add(orderId);
              safeSend(ws, { type: 'track:subscribed', orderId });
            }
          } else if (msg?.type === 'gps:update') {
            if (user.role !== 'courier' && user.role !== 'pharmacist') return;
            const deliveryId = Number(msg.deliveryId);
            const lat = Number(msg.lat);
            const lng = Number(msg.lng);
            if (
              !Number.isInteger(deliveryId) ||
              deliveryId <= 0 ||
              !Number.isFinite(lat) ||
              lat < -90 ||
              lat > 90 ||
              !Number.isFinite(lng) ||
              lng < -180 ||
              lng > 180
            ) {
              return;
            }

            const existing = findDeliveryStmt.get(deliveryId);
            if (!existing) return;
            if (
              user.role === 'courier' &&
              existing.courier_id &&
              existing.courier_id !== user.id
            ) {
              return;
            }

            const nextStatus =
              existing.status === 'assigned' || existing.status === 'picked_up'
                ? 'in_transit'
                : existing.status;
            const eta =
              nextStatus === 'delivered'
                ? 0
                : estimateEtaMinutes(lat, lng, existing.dest_lat, existing.dest_lng);
            const nextOrderStatus =
              nextStatus === 'delivered' ? 'delivered' : 'out_for_delivery';

            db.exec('BEGIN IMMEDIATE');
            try {
              updateDeliveryGpsStmt.run(
                nextStatus,
                user.role === 'courier' ? user.id : null,
                Number(lat.toFixed(5)),
                Number(lng.toFixed(5)),
                eta,
                deliveryId
              );
              updateOrderStatusStmt.run(nextOrderStatus, existing.order_id);
              db.exec('COMMIT');
            } catch (err) {
              db.exec('ROLLBACK');
              throw err;
            }

            broadcastDeliveryUpdate(findDeliveryStmt.get(deliveryId));
          }
        } catch {
          // Ignore malformed payloads
        }
      });

      ws.on('close', () => {
        clients.delete(ws);
      });
    });

    return wss;
  }

  return {
    attachServer,
    broadcastDeliveryUpdate,
  };
}

module.exports = { createRealtimeHub };
