const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { initDatabase } = require('./db');
const { createRealtimeHub } = require('./realtime');
const { createPharmacistRouter } = require('./routes/pharmacist');
const { createAuthRouter } = require('./routes/auth');
const { createPatientRouter } = require('./routes/patient');
const { createDeliveriesRouter } = require('./routes/deliveries');

function createApp(options = {}) {
  const db = initDatabase(options.dbPath);
  const realtime = createRealtimeHub(db);
  const app = express();

  app.use(express.json());
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'medidrop' });
  });

  app.use('/api/pharmacist', createPharmacistRouter(db));
  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/patient', createPatientRouter(db, realtime));
  app.use('/api/deliveries', createDeliveriesRouter(db, realtime));

  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return { app, db, realtime };
}

module.exports = { createApp };
