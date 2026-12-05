const express = require('express');

/**
 * TODO: Implement courier assignment and real-time delivery status updates.
 */
function createDeliveriesRouter() {
  const router = express.Router();

  router.get('/status', (_req, res) => {
    res.json({
      module: 'deliveries',
      implemented: false,
      plannedRoutes: ['GET /api/deliveries', 'PATCH /api/deliveries/:id/status'],
    });
  });

  return router;
}

module.exports = { createDeliveriesRouter };
