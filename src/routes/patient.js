const express = require('express');
const crypto = require('node:crypto');
const { createAuthHelpers } = require('../middleware/auth');
const {
  PHARMACY_HUB,
  haversineKm,
  estimateEtaMinutes,
  geocodeAddressFallback,
} = require('../geo');

class OrderError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Patient portal routes: medication catalog, prescription submission, checkout, and order tracking.
 * @param {import('node:sqlite').DatabaseSync} db
 */
function createPatientRouter(db, realtime) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthHelpers(db);

  const listCategoriesStmt = db.prepare(
    'SELECT DISTINCT category FROM medications ORDER BY category ASC'
  );
  const findMedByIdStmt = db.prepare('SELECT * FROM medications WHERE id = ?');
  const decrementStockStmt = db.prepare(
    'UPDATE medications SET stock = stock - ? WHERE id = ? AND stock >= ?'
  );
  const insertRxStmt = db.prepare(`
    INSERT INTO prescriptions (patient_id, medication_id, patient_name, prescriber_name, rx_code, notes, status)
    VALUES (?, ?, ?, ?, ?, ?, 'pending')
  `);
  const listPatientRxStmt = db.prepare(`
    SELECT
      p.*,
      m.name AS medication_name,
      m.dosage AS medication_dosage,
      m.price_cents AS medication_price_cents,
      m.stock AS medication_stock
    FROM prescriptions p
    JOIN medications m ON m.id = p.medication_id
    WHERE p.patient_id = ?
    ORDER BY p.id DESC
  `);
  const findRxByIdStmt = db.prepare('SELECT * FROM prescriptions WHERE id = ?');
  const findApprovedRxForMedStmt = db.prepare(`
    SELECT * FROM prescriptions
    WHERE patient_id = ? AND medication_id = ? AND status = 'approved'
    ORDER BY id DESC
    LIMIT 1
  `);
  const markRxDispensedStmt = db.prepare(
    "UPDATE prescriptions SET status = 'dispensed' WHERE id = ?"
  );
  const insertOrderStmt = db.prepare(`
    INSERT INTO orders (patient_id, prescription_id, delivery_address, total_cents, status)
    VALUES (?, ?, ?, ?, 'preparing')
  `);
  const insertOrderItemStmt = db.prepare(`
    INSERT INTO order_items (order_id, medication_id, quantity, unit_price_cents)
    VALUES (?, ?, ?, ?)
  `);
  const insertDeliveryStmt = db.prepare(`
    INSERT INTO deliveries (
      order_id, status, pharmacy_lat, pharmacy_lng, courier_lat, courier_lng, dest_lat, dest_lng, eta_minutes
    )
    VALUES (?, 'assigned', ?, ?, ?, ?, ?, ?, ?)
  `);
  const listOrdersStmt = db.prepare(`
    SELECT
      o.*,
      d.id AS delivery_id,
      d.status AS delivery_status,
      d.pharmacy_lat,
      d.pharmacy_lng,
      d.courier_lat,
      d.courier_lng,
      d.dest_lat,
      d.dest_lng,
      d.eta_minutes,
      d.updated_at AS delivery_updated_at,
      c.name AS courier_name
    FROM orders o
    LEFT JOIN deliveries d ON d.order_id = o.id
    LEFT JOIN users c ON c.id = d.courier_id
    WHERE o.patient_id = ?
    ORDER BY o.id DESC
  `);
  const findOrderTrackingStmt = db.prepare(`
    SELECT
      o.*,
      d.id AS delivery_id,
      d.status AS delivery_status,
      d.pharmacy_lat,
      d.pharmacy_lng,
      d.courier_lat,
      d.courier_lng,
      d.dest_lat,
      d.dest_lng,
      d.eta_minutes,
      d.updated_at AS delivery_updated_at,
      c.name AS courier_name
    FROM orders o
    LEFT JOIN deliveries d ON d.order_id = o.id
    LEFT JOIN users c ON c.id = d.courier_id
    WHERE o.id = ?
  `);
  const listOrderItemsStmt = db.prepare(`
    SELECT oi.*, m.name AS medication_name, m.dosage AS medication_dosage
    FROM order_items oi
    JOIN medications m ON m.id = oi.medication_id
    WHERE oi.order_id = ?
  `);

  router.get('/status', (_req, res) => {
    res.json({ module: 'patient', implemented: true });
  });

  // Publicly browsable catalog (OTC & Rx)
  router.get('/medications', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const category =
      typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const rxFilter = typeof req.query.rx === 'string' ? req.query.rx.trim() : 'all';

    const where = [];
    const params = [];

    if (category && category !== 'All') {
      where.push('category = ?');
      params.push(category);
    }
    if (rxFilter === 'otc') {
      where.push('requires_rx = 0');
    } else if (rxFilter === 'rx') {
      where.push('requires_rx = 1');
    }
    if (q) {
      where.push('(name LIKE ? OR generic_name LIKE ? OR category LIKE ?)');
      const pattern = `%${q}%`;
      params.push(pattern, pattern, pattern);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const medications = db
      .prepare(`SELECT * FROM medications ${whereSql} ORDER BY name ASC`)
      .all(...params);
    const categories = listCategoriesStmt.all().map((r) => r.category);

    return res.json({ medications, categories });
  });

  router.use(requireAuth, requireRole('patient'));

  router.get('/prescriptions', (req, res) => {
    return res.json({ prescriptions: listPatientRxStmt.all(req.user.id) });
  });

  router.post('/prescriptions', (req, res) => {
    const medicationId = Number(req.body?.medicationId);
    const prescriberName =
      typeof req.body?.prescriberName === 'string' ? req.body.prescriberName.trim() : '';
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
    const customCode =
      typeof req.body?.rxCode === 'string' && req.body.rxCode.trim()
        ? req.body.rxCode.trim().toUpperCase()
        : `RX-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`;

    if (!Number.isInteger(medicationId) || medicationId <= 0) {
      return res.status(400).json({ error: 'Please select a valid medication' });
    }
    const medication = findMedByIdStmt.get(medicationId);
    if (!medication) {
      return res.status(404).json({ error: 'Medication not found' });
    }
    if (prescriberName.length < 2) {
      return res.status(400).json({ error: 'Prescriber name is required' });
    }

    try {
      const result = insertRxStmt.run(
        req.user.id,
        medicationId,
        req.user.name,
        prescriberName,
        customCode,
        notes
      );
      const created = db
        .prepare(
          `
          SELECT p.*, m.name AS medication_name, m.dosage AS medication_dosage,
                 m.price_cents AS medication_price_cents, m.stock AS medication_stock
          FROM prescriptions p
          JOIN medications m ON m.id = p.medication_id
          WHERE p.id = ?
        `
        )
        .get(Number(result.lastInsertRowid));
      return res.status(201).json({ prescription: created });
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        return res.status(409).json({ error: 'This prescription code already exists' });
      }
      throw err;
    }
  });

  function hydrateOrder(order) {
    const distanceKm =
      order.courier_lat != null && order.dest_lat != null
        ? Number(
            haversineKm(
              order.courier_lat,
              order.courier_lng,
              order.dest_lat,
              order.dest_lng
            ).toFixed(2)
          )
        : null;
    return {
      ...order,
      distance_km: distanceKm,
      items: listOrderItemsStmt.all(order.id),
    };
  }

  router.get('/orders', (req, res) => {
    const orders = listOrdersStmt.all(req.user.id).map(hydrateOrder);
    return res.json({ orders });
  });

  router.get('/orders/:id/tracking', (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }
    const order = findOrderTrackingStmt.get(orderId);
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    if (order.patient_id !== req.user.id) {
      return res.status(403).json({ error: 'Access denied' });
    }
    return res.json({ order: hydrateOrder(order) });
  });

  router.post('/orders', (req, res) => {
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const deliveryAddress =
      typeof req.body?.deliveryAddress === 'string' ? req.body.deliveryAddress.trim() : '';
    const requestedRxId = req.body?.prescriptionId ? Number(req.body.prescriptionId) : null;
    const rawLat = req.body?.destLat;
    const rawLng = req.body?.destLng;
    const hasCustomCoords =
      Number.isFinite(Number(rawLat)) &&
      Number.isFinite(Number(rawLng)) &&
      rawLat !== null &&
      rawLng !== null &&
      rawLat !== '' &&
      rawLng !== '';

    const fallbackCoords = geocodeAddressFallback(deliveryAddress);
    const destLat = hasCustomCoords
      ? Math.max(-90, Math.min(90, Number(rawLat)))
      : fallbackCoords.lat;
    const destLng = hasCustomCoords
      ? Math.max(-180, Math.min(180, Number(rawLng)))
      : fallbackCoords.lng;
    const etaMinutes = estimateEtaMinutes(
      PHARMACY_HUB.lat,
      PHARMACY_HUB.lng,
      destLat,
      destLng
    );

    if (rawItems.length === 0) {
      return res.status(400).json({ error: 'Your order cart is empty' });
    }
    if (deliveryAddress.length < 5) {
      return res.status(400).json({ error: 'Please enter a valid delivery address' });
    }

    const qtyByMedId = new Map();
    for (const item of rawItems) {
      const medicationId = Number(item?.medicationId);
      const quantity = Number(item?.quantity);
      if (!Number.isInteger(medicationId) || medicationId <= 0) {
        return res.status(400).json({ error: 'Invalid medication ID' });
      }
      if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 30) {
        return res.status(400).json({ error: 'Quantity must be between 1 and 30' });
      }
      qtyByMedId.set(medicationId, (qtyByMedId.get(medicationId) || 0) + quantity);
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      let totalCents = 0;
      let primaryPrescriptionId = null;
      const prescriptionsToDispense = new Set();
      const resolvedItems = [];

      for (const [medicationId, quantity] of qtyByMedId.entries()) {
        const med = findMedByIdStmt.get(medicationId);
        if (!med) {
          throw new OrderError(404, `Medication #${medicationId} not found`);
        }
        if (med.stock < quantity) {
          throw new OrderError(
            409,
            `Only ${med.stock} unit(s) left in stock for ${med.name}`
          );
        }

        if (med.requires_rx === 1) {
          let approvedRx = null;
          if (requestedRxId) {
            const candidate = findRxByIdStmt.get(requestedRxId);
            if (
              candidate &&
              candidate.patient_id === req.user.id &&
              candidate.medication_id === medicationId &&
              candidate.status === 'approved'
            ) {
              approvedRx = candidate;
            }
          }
          if (!approvedRx) {
            approvedRx = findApprovedRxForMedStmt.get(req.user.id, medicationId);
          }
          if (!approvedRx) {
            throw new OrderError(
              403,
              `"${med.name}" requires a pharmacist-approved prescription before checkout`
            );
          }
          primaryPrescriptionId = primaryPrescriptionId || approvedRx.id;
          prescriptionsToDispense.add(approvedRx.id);
        }

        const dec = decrementStockStmt.run(quantity, medicationId, quantity);
        if (dec.changes !== 1) {
          throw new OrderError(409, `Insufficient stock for ${med.name}`);
        }

        totalCents += med.price_cents * quantity;
        resolvedItems.push({
          medicationId: med.id,
          quantity,
          unitPriceCents: med.price_cents,
        });
      }

      const orderResult = insertOrderStmt.run(
        req.user.id,
        primaryPrescriptionId,
        deliveryAddress,
        totalCents
      );
      const orderId = Number(orderResult.lastInsertRowid);

      for (const item of resolvedItems) {
        insertOrderItemStmt.run(orderId, item.medicationId, item.quantity, item.unitPriceCents);
      }
      for (const rxId of prescriptionsToDispense) {
        markRxDispensedStmt.run(rxId);
      }
      insertDeliveryStmt.run(
        orderId,
        PHARMACY_HUB.lat,
        PHARMACY_HUB.lng,
        PHARMACY_HUB.lat,
        PHARMACY_HUB.lng,
        destLat,
        destLng,
        etaMinutes
      );

      db.exec('COMMIT');

      const createdOrder = findOrderTrackingStmt.get(orderId);
      const deliveryRow = db.prepare('SELECT * FROM deliveries WHERE order_id = ?').get(orderId);
      if (deliveryRow) {
        realtime?.broadcastDeliveryUpdate({
          ...deliveryRow,
          delivery_address: createdOrder.delivery_address,
          patient_name: req.user.name,
          courier_name: null,
        });
      }
      return res.status(201).json({
        order: hydrateOrder(createdOrder),
      });
    } catch (err) {
      db.exec('ROLLBACK');
      if (err instanceof OrderError) {
        return res.status(err.status).json({ error: err.message });
      }
      throw err;
    }
  });

  return router;
}

module.exports = { createPatientRouter };
