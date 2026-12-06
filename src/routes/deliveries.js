const express = require('express');
const { createAuthHelpers } = require('../middleware/auth');
const { haversineKm, estimateEtaMinutes } = require('../geo');

const DELIVERY_STATUSES = new Set(['assigned', 'picked_up', 'in_transit', 'delivered']);

function mapOrderStatus(deliveryStatus) {
  if (deliveryStatus === 'delivered') return 'delivered';
  if (deliveryStatus === 'in_transit' || deliveryStatus === 'picked_up') {
    return 'out_for_delivery';
  }
  return 'preparing';
}

/**
 * Courier delivery tracking routes: view delivery jobs, claim/assign couriers,
 * stream live GPS coordinates, advance routes, and update delivery milestones.
 * @param {import('node:sqlite').DatabaseSync} db
 */
function createDeliveriesRouter(db, realtime) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthHelpers(db);

  const listDeliveriesStmt = db.prepare(`
    SELECT
      d.id, d.order_id, d.courier_id, d.status,
      d.pharmacy_lat, d.pharmacy_lng, d.courier_lat, d.courier_lng, d.dest_lat, d.dest_lng, d.eta_minutes,
      d.updated_at,
      o.delivery_address, o.total_cents, o.status AS order_status, o.created_at AS order_created_at,
      p.name AS patient_name, p.email AS patient_email,
      c.name AS courier_name, c.email AS courier_email
    FROM deliveries d
    JOIN orders o ON o.id = d.order_id
    JOIN users p ON p.id = o.patient_id
    LEFT JOIN users c ON c.id = d.courier_id
    ORDER BY
      CASE d.status WHEN 'delivered' THEN 1 ELSE 0 END,
      d.id DESC
  `);

  const listDeliveriesByStatusStmt = db.prepare(`
    SELECT
      d.id, d.order_id, d.courier_id, d.status,
      d.pharmacy_lat, d.pharmacy_lng, d.courier_lat, d.courier_lng, d.dest_lat, d.dest_lng, d.eta_minutes,
      d.updated_at,
      o.delivery_address, o.total_cents, o.status AS order_status, o.created_at AS order_created_at,
      p.name AS patient_name, p.email AS patient_email,
      c.name AS courier_name, c.email AS courier_email
    FROM deliveries d
    JOIN orders o ON o.id = d.order_id
    JOIN users p ON p.id = o.patient_id
    LEFT JOIN users c ON c.id = d.courier_id
    WHERE d.status = ?
    ORDER BY d.id DESC
  `);

  const findDeliveryByIdStmt = db.prepare(`
    SELECT
      d.id, d.order_id, d.courier_id, d.status,
      d.pharmacy_lat, d.pharmacy_lng, d.courier_lat, d.courier_lng, d.dest_lat, d.dest_lng, d.eta_minutes,
      d.updated_at,
      o.delivery_address, o.total_cents, o.status AS order_status, o.created_at AS order_created_at,
      p.name AS patient_name, p.email AS patient_email,
      c.name AS courier_name, c.email AS courier_email
    FROM deliveries d
    JOIN orders o ON o.id = d.order_id
    JOIN users p ON p.id = o.patient_id
    LEFT JOIN users c ON c.id = d.courier_id
    WHERE d.id = ?
  `);

  const listOrderItemsStmt = db.prepare(`
    SELECT oi.quantity, oi.unit_price_cents, m.name AS medication_name, m.dosage AS medication_dosage
    FROM order_items oi
    JOIN medications m ON m.id = oi.medication_id
    WHERE oi.order_id = ?
  `);

  const listCouriersStmt = db.prepare(
    "SELECT id, name, email FROM users WHERE role = 'courier' ORDER BY name ASC"
  );
  const findCourierStmt = db.prepare(
    "SELECT id, name, email FROM users WHERE id = ? AND role = 'courier'"
  );
  const assignCourierStmt = db.prepare(
    "UPDATE deliveries SET courier_id = ?, updated_at = datetime('now') WHERE id = ?"
  );
  const updateDeliveryGeoStatusStmt = db.prepare(`
    UPDATE deliveries
    SET status = ?, courier_id = COALESCE(courier_id, ?), courier_lat = ?, courier_lng = ?, eta_minutes = ?, updated_at = datetime('now')
    WHERE id = ?
  `);
  const updateOrderStatusStmt = db.prepare('UPDATE orders SET status = ? WHERE id = ?');

  function hydrateDelivery(row) {
    return {
      ...row,
      distance_km: Number(
        haversineKm(row.courier_lat, row.courier_lng, row.dest_lat, row.dest_lng).toFixed(2)
      ),
      items: listOrderItemsStmt.all(row.order_id),
    };
  }

  router.get('/status', (_req, res) => {
    res.json({ module: 'deliveries', implemented: true });
  });

  router.use(requireAuth, requireRole('courier', 'pharmacist'));

  router.get('/couriers', (_req, res) => {
    return res.json({ couriers: listCouriersStmt.all() });
  });

  router.get('/', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
    const rows =
      status && status !== 'all' && DELIVERY_STATUSES.has(status)
        ? listDeliveriesByStatusStmt.all(status)
        : listDeliveriesStmt.all();
    return res.json({ deliveries: rows.map(hydrateDelivery) });
  });

  router.post('/:id/claim', requireRole('courier'), (req, res) => {
    const deliveryId = Number(req.params.id);
    if (!Number.isInteger(deliveryId) || deliveryId <= 0) {
      return res.status(400).json({ error: 'Invalid delivery ID' });
    }
    const existing = findDeliveryByIdStmt.get(deliveryId);
    if (!existing) {
      return res.status(404).json({ error: 'Delivery not found' });
    }
    if (existing.courier_id && existing.courier_id !== req.user.id) {
      return res.status(409).json({
        error: `Already assigned to ${existing.courier_name}`,
      });
    }

    assignCourierStmt.run(req.user.id, deliveryId);
    const updated = hydrateDelivery(findDeliveryByIdStmt.get(deliveryId));
    realtime?.broadcastDeliveryUpdate(updated);
    return res.json({ delivery: updated });
  });

  router.patch('/:id/assign', requireRole('pharmacist'), (req, res) => {
    const deliveryId = Number(req.params.id);
    const courierId = Number(req.body?.courierId);
    if (!Number.isInteger(deliveryId) || deliveryId <= 0) {
      return res.status(400).json({ error: 'Invalid delivery ID' });
    }
    if (!Number.isInteger(courierId) || courierId <= 0 || !findCourierStmt.get(courierId)) {
      return res.status(400).json({ error: 'Valid courierId is required' });
    }
    if (!findDeliveryByIdStmt.get(deliveryId)) {
      return res.status(404).json({ error: 'Delivery not found' });
    }

    assignCourierStmt.run(courierId, deliveryId);
    const updated = hydrateDelivery(findDeliveryByIdStmt.get(deliveryId));
    realtime?.broadcastDeliveryUpdate(updated);
    return res.json({ delivery: updated });
  });

  router.patch('/:id/location', (req, res) => {
    const deliveryId = Number(req.params.id);
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);

    if (!Number.isInteger(deliveryId) || deliveryId <= 0) {
      return res.status(400).json({ error: 'Invalid delivery ID' });
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return res.status(400).json({ error: 'Valid latitude and longitude coordinates are required' });
    }

    const existing = findDeliveryByIdStmt.get(deliveryId);
    if (!existing) {
      return res.status(404).json({ error: 'Delivery not found' });
    }
    if (
      req.user.role === 'courier' &&
      existing.courier_id &&
      existing.courier_id !== req.user.id
    ) {
      return res.status(403).json({ error: 'This delivery is assigned to another courier' });
    }

    const nextStatus =
      existing.status === 'assigned' || existing.status === 'picked_up'
        ? 'in_transit'
        : existing.status;
    const eta =
      nextStatus === 'delivered'
        ? 0
        : estimateEtaMinutes(lat, lng, existing.dest_lat, existing.dest_lng);
    const actorCourierId = req.user.role === 'courier' ? req.user.id : null;

    db.exec('BEGIN IMMEDIATE');
    try {
      updateDeliveryGeoStatusStmt.run(
        nextStatus,
        actorCourierId,
        Number(lat.toFixed(5)),
        Number(lng.toFixed(5)),
        eta,
        deliveryId
      );
      updateOrderStatusStmt.run(mapOrderStatus(nextStatus), existing.order_id);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const updated = hydrateDelivery(findDeliveryByIdStmt.get(deliveryId));
    realtime?.broadcastDeliveryUpdate(updated);
    return res.json({ delivery: updated });
  });

  router.post('/:id/advance-route', (req, res) => {
    const deliveryId = Number(req.params.id);
    if (!Number.isInteger(deliveryId) || deliveryId <= 0) {
      return res.status(400).json({ error: 'Invalid delivery ID' });
    }
    const existing = findDeliveryByIdStmt.get(deliveryId);
    if (!existing) {
      return res.status(404).json({ error: 'Delivery not found' });
    }
    if (
      req.user.role === 'courier' &&
      existing.courier_id &&
      existing.courier_id !== req.user.id
    ) {
      return res.status(403).json({ error: 'This delivery is assigned to another courier' });
    }

    const remainingKm = haversineKm(
      existing.courier_lat,
      existing.courier_lng,
      existing.dest_lat,
      existing.dest_lng
    );

    let nextLat;
    let nextLng;
    let nextStatus;
    if (remainingKm <= 0.25 || existing.status === 'delivered') {
      nextLat = existing.dest_lat;
      nextLng = existing.dest_lng;
      nextStatus = 'delivered';
    } else {
      // Advance 40% of remaining distance toward destination
      nextLat = Number(
        (existing.courier_lat + (existing.dest_lat - existing.courier_lat) * 0.4).toFixed(5)
      );
      nextLng = Number(
        (existing.courier_lng + (existing.dest_lng - existing.courier_lng) * 0.4).toFixed(5)
      );
      nextStatus = 'in_transit';
    }

    const eta =
      nextStatus === 'delivered'
        ? 0
        : estimateEtaMinutes(nextLat, nextLng, existing.dest_lat, existing.dest_lng);
    const actorCourierId = req.user.role === 'courier' ? req.user.id : null;

    db.exec('BEGIN IMMEDIATE');
    try {
      updateDeliveryGeoStatusStmt.run(
        nextStatus,
        actorCourierId,
        nextLat,
        nextLng,
        eta,
        deliveryId
      );
      updateOrderStatusStmt.run(mapOrderStatus(nextStatus), existing.order_id);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const updated = hydrateDelivery(findDeliveryByIdStmt.get(deliveryId));
    realtime?.broadcastDeliveryUpdate(updated);
    return res.json({ delivery: updated });
  });

  router.patch('/:id/status', (req, res) => {
    const deliveryId = Number(req.params.id);
    const status = typeof req.body?.status === 'string' ? req.body.status.trim() : '';

    if (!Number.isInteger(deliveryId) || deliveryId <= 0) {
      return res.status(400).json({ error: 'Invalid delivery ID' });
    }
    if (!DELIVERY_STATUSES.has(status)) {
      return res.status(400).json({
        error: 'Status must be one of: assigned, picked_up, in_transit, delivered',
      });
    }

    const existing = findDeliveryByIdStmt.get(deliveryId);
    if (!existing) {
      return res.status(404).json({ error: 'Delivery not found' });
    }
    if (
      req.user.role === 'courier' &&
      existing.courier_id &&
      existing.courier_id !== req.user.id
    ) {
      return res.status(403).json({ error: 'This delivery is assigned to another courier' });
    }

    let nextLat = existing.courier_lat;
    let nextLng = existing.courier_lng;
    if (status === 'delivered') {
      nextLat = existing.dest_lat;
      nextLng = existing.dest_lng;
    } else if (
      status === 'in_transit' &&
      Math.abs(existing.courier_lat - existing.pharmacy_lat) < 0.0001 &&
      Math.abs(existing.courier_lng - existing.pharmacy_lng) < 0.0001
    ) {
      nextLat = Number(
        (existing.pharmacy_lat + (existing.dest_lat - existing.pharmacy_lat) * 0.35).toFixed(5)
      );
      nextLng = Number(
        (existing.pharmacy_lng + (existing.dest_lng - existing.pharmacy_lng) * 0.35).toFixed(5)
      );
    }

    const eta =
      status === 'delivered'
        ? 0
        : estimateEtaMinutes(nextLat, nextLng, existing.dest_lat, existing.dest_lng);
    const actorCourierId = req.user.role === 'courier' ? req.user.id : null;

    db.exec('BEGIN IMMEDIATE');
    try {
      updateDeliveryGeoStatusStmt.run(
        status,
        actorCourierId,
        nextLat,
        nextLng,
        eta,
        deliveryId
      );
      updateOrderStatusStmt.run(mapOrderStatus(status), existing.order_id);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const updated = hydrateDelivery(findDeliveryByIdStmt.get(deliveryId));
    realtime?.broadcastDeliveryUpdate(updated);
    return res.json({ delivery: updated });
  });

  return router;
}

module.exports = { createDeliveriesRouter };
