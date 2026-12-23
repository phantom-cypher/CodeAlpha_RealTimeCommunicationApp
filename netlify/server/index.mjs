import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createApp } = require('../../src/app.js');
const { createSocketServer } = require('../../src/socket.js');

const dbPath = process.env.DB_PATH || path.join(os.tmpdir(), 'rtc.db');
const { app, db } = createApp({ dbPath });
const server = http.createServer(app);
createSocketServer(server, db);

export default server;
