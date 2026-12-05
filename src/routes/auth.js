const express = require('express');

/**
 * TODO: Implement JWT registration, login, logout, and role-based middleware
 * for `patient`, `pharmacist`, and `courier` roles.
 */
function createAuthRouter() {
  const router = express.Router();

  router.get('/status', (_req, res) => {
    res.json({
      module: 'auth',
      implemented: false,
      plannedRoutes: ['POST /api/auth/register', 'POST /api/auth/login', 'GET /api/auth/me'],
    });
  });

  return router;
}

module.exports = { createAuthRouter };
