const express = require('express');
const { createAuthHelpers } = require('../middleware/auth');

const REVIEW_STATUSES = new Set(['approved', 'rejected', 'dispensed']);

/**
 * Pharmacist portal routes: prescription verification queue and medication inventory.
 * Restricted to authenticated `pharmacist` accounts.
 * @param {import('node:sqlite').DatabaseSync} db
 */
function createPharmacistRouter(db) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthHelpers(db);

  const listRxStmt = db.prepare(`
    SELECT
      p.*,
      m.name AS medication_name,
      m.dosage AS medication_dosage,
      m.stock AS medication_stock
    FROM prescriptions p
    JOIN medications m ON m.id = p.medication_id
    ORDER BY
      CASE p.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
      p.id DESC
  `);

  const listRxByStatusStmt = db.prepare(`
    SELECT
      p.*,
      m.name AS medication_name,
      m.dosage AS medication_dosage,
      m.stock AS medication_stock
    FROM prescriptions p
    JOIN medications m ON m.id = p.medication_id
    WHERE p.status = ?
    ORDER BY p.id DESC
  `);

  const findRxByIdStmt = db.prepare('SELECT * FROM prescriptions WHERE id = ?');
  const findMedByIdStmt = db.prepare('SELECT * FROM medications WHERE id = ?');
  const updateRxReviewStmt = db.prepare(`
    UPDATE prescriptions
    SET status = ?, pharmacist_notes = ?, reviewed_at = datetime('now')
    WHERE id = ?
  `);
  const decrementMedStockStmt = db.prepare(
    'UPDATE medications SET stock = stock - 1 WHERE id = ? AND stock > 0'
  );
  const listMedsStmt = db.prepare('SELECT * FROM medications ORDER BY name ASC');
  const updateStockStmt = db.prepare('UPDATE medications SET stock = ? WHERE id = ?');

  router.use(requireAuth, requireRole('pharmacist'));

  router.get('/prescriptions', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
    const prescriptions =
      status && status !== 'all'
        ? listRxByStatusStmt.all(status)
        : listRxStmt.all();
    return res.json({ prescriptions });
  });

  router.patch('/prescriptions/:id/review', (req, res) => {
    const rxId = Number(req.params.id);
    if (!Number.isInteger(rxId) || rxId <= 0) {
      return res.status(400).json({ error: 'Invalid prescription ID' });
    }

    const status = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
    const pharmacistNotes =
      typeof req.body?.pharmacistNotes === 'string'
        ? req.body.pharmacistNotes.trim()
        : '';

    if (!REVIEW_STATUSES.has(status)) {
      return res.status(400).json({
        error: 'Status must be one of: approved, rejected, dispensed',
      });
    }

    const existing = findRxByIdStmt.get(rxId);
    if (!existing) {
      return res.status(404).json({ error: 'Prescription not found' });
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      if (status === 'dispensed' && existing.status !== 'dispensed') {
        const dec = decrementMedStockStmt.run(existing.medication_id);
        if (dec.changes !== 1) {
          db.exec('ROLLBACK');
          return res.status(409).json({ error: 'Medication is out of stock' });
        }
      }
      updateRxReviewStmt.run(status, pharmacistNotes, rxId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const updated = db
      .prepare(
        `
        SELECT p.*, m.name AS medication_name, m.dosage AS medication_dosage, m.stock AS medication_stock
        FROM prescriptions p
        JOIN medications m ON m.id = p.medication_id
        WHERE p.id = ?
      `
      )
      .get(rxId);
    return res.json({ prescription: updated });
  });

  router.get('/medications', (_req, res) => {
    return res.json({ medications: listMedsStmt.all() });
  });

  router.patch('/medications/:id/stock', (req, res) => {
    const medId = Number(req.params.id);
    const stock = Number(req.body?.stock);

    if (!Number.isInteger(medId) || medId <= 0) {
      return res.status(400).json({ error: 'Invalid medication ID' });
    }
    if (!Number.isInteger(stock) || stock < 0) {
      return res.status(400).json({ error: 'Stock must be a non-negative integer' });
    }
    if (!findMedByIdStmt.get(medId)) {
      return res.status(404).json({ error: 'Medication not found' });
    }

    updateStockStmt.run(stock, medId);
    return res.json({ medication: findMedByIdStmt.get(medId) });
  });

  return router;
}

module.exports = { createPharmacistRouter };
