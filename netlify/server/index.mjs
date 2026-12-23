import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createApp } = require('../../src/app.js');

const dbPath = process.env.DB_PATH || path.join(os.tmpdir(), 'medidrop.db');
const { app, realtime } = createApp({ dbPath });
const server = http.createServer(app);
realtime.attachServer(server);

export default server;
