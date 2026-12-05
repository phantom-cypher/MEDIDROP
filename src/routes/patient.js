const express = require('express');

/**
 * TODO: Implement patient catalog browsing, prescription submission, and order checkout.
 */
function createPatientRouter() {
  const router = express.Router();

  router.get('/status', (_req, res) => {
    res.json({
      module: 'patient',
      implemented: false,
      plannedRoutes: [
        'GET /api/patient/medications',
        'POST /api/patient/prescriptions',
        'POST /api/patient/orders',
      ],
    });
  });

  return router;
}

module.exports = { createPatientRouter };
