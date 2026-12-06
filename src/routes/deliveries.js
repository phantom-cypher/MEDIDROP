const express = require('express');
const { createAuthHelpers } = require('../middleware/auth');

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
 * and advance delivery milestones (`assigned` -> `picked_up` -> `in_transit` -> `delivered`).
 * @param {import('node:sqlite').DatabaseSync} db
 */
function createDeliveriesRouter(db) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthHelpers(db);

  const listDeliveriesStmt = db.prepare(`
    SELECT
      d.id, d.order_id, d.courier_id, d.status, d.updated_at,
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
      d.id, d.order_id, d.courier_id, d.status, d.updated_at,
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
      d.id, d.order_id, d.courier_id, d.status, d.updated_at,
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
  const updateDeliveryStatusStmt = db.prepare(
    "UPDATE deliveries SET status = ?, courier_id = COALESCE(courier_id, ?), updated_at = datetime('now') WHERE id = ?"
  );
  const updateOrderStatusStmt = db.prepare('UPDATE orders SET status = ? WHERE id = ?');

  function hydrateDelivery(row) {
    return {
      ...row,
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
    return res.json({ delivery: hydrateDelivery(findDeliveryByIdStmt.get(deliveryId)) });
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
    return res.json({ delivery: hydrateDelivery(findDeliveryByIdStmt.get(deliveryId)) });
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

    const actorCourierId = req.user.role === 'courier' ? req.user.id : null;

    db.exec('BEGIN IMMEDIATE');
    try {
      updateDeliveryStatusStmt.run(status, actorCourierId, deliveryId);
      updateOrderStatusStmt.run(mapOrderStatus(status), existing.order_id);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return res.json({ delivery: hydrateDelivery(findDeliveryByIdStmt.get(deliveryId)) });
  });

  return router;
}

module.exports = { createDeliveriesRouter };
