// api-svc/server.js — Metal Price Live System API entry point
// Run: node server.js  (from api-svc/ root)
// Transport: SSE (Server-Sent Events) — replaces Socket.IO
// Flow: job → Redis PUBLISH → subscriber → SSE → browser clients

'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express   = require('express');
const cors      = require('cors');
const helmet    = require('helmet');
const rateLimit = require('express-rate-limit');

const logger    = require('./utils/logger');
const log       = logger.child({ component: 'Server' });

const { redis, subscriber } = require('./config/redis');
const adminAuth     = require('./middleware/adminAuth');
const priceRoutes   = require('./routes/priceRoutes');
const zoneRoutes    = require('./routes/zoneRoutes');
const holidayRoutes = require('./routes/holidayRoutes');

const REDIS_CHANNEL      = 'price_update';
const REDIS_LAST_PAYLOAD = 'last_price_payload';

// ── SSE client registry ───────────────────────────────────────
// Each entry is a live Express res object with SSE headers set.
const sseClients = new Set();

const app = express();

// ── Allowed origins ───────────────────────────────────────────
const allowedOrigins = process.env.NODE_ENV === 'production'
    ? [process.env.FRONTEND_URL, 'http://localhost:3000', 'http://192.168.0.9:3000']
    : ['http://localhost:3000', 'http://192.168.0.9:3000'];

// Returns true for private LAN IPs (192.168.x.x / 10.x.x.x / 172.16-31.x.x)
const isLanOrigin = (origin) => {
    try {
        const { hostname } = new URL(origin);
        return /^192\.168\.\d+\.\d+$/.test(hostname) ||
               /^10\.\d+\.\d+\.\d+$/.test(hostname) ||
               /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(hostname);
    } catch {
        return false;
    }
};

// ── Security headers ──────────────────────────────────────────
app.use(helmet());

// ── CORS ──────────────────────────────────────────────────────
app.use(cors({
    origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin) || isLanOrigin(origin)) {
            callback(null, true);
        } else {
            callback(new Error('CORS blocked'));
        }
    },
    credentials: true,
}));

// ── Rate limiting ─────────────────────────────────────────────
app.use('/api', rateLimit({
    windowMs: 1 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
        res.status(429).json({ error: 'Too many requests, please try again later.' });
    },
}));

app.use(express.json());

// ── JSON parse error handler ──────────────────────────────────
app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({
            success: false,
            error: 'Invalid JSON — ensure Content-Type: application/json and a valid body.',
        });
    }
    next(err);
});

// ── SSE endpoint ──────────────────────────────────────────────
// GET /api/v1/prices/stream
// Browser opens one long-lived GET; server pushes named events.
// EventSource auto-reconnects if the connection drops.

app.get('/api/v1/prices/stream', async (req, res) => {
    // SSE required headers
    res.setHeader('Content-Type',      'text/event-stream');
    res.setHeader('Cache-Control',     'no-cache');
    res.setHeader('Connection',        'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // stops Nginx from buffering the stream

    res.flushHeaders(); // send headers immediately — opens the stream

    // Register this client
    sseClients.add(res);
    log.info(`Client connected`, { component: 'SSE', totalClients: sseClients.size });

    // Send last known payload immediately so the browser doesn't wait for the next cron tick
    try {
        const cached = await redis.get(REDIS_LAST_PAYLOAD);
        if (cached) {
            res.write(`event: price_update\ndata: ${cached}\n\n`);
        }
    } catch (e) {
        log.error('Failed to send cached payload to new client.', { component: 'SSE', error: e.message });
    }

    // Heartbeat every 30 s — keeps the TCP connection alive through proxies / firewalls
    const heartbeat = setInterval(() => {
        res.write(': heartbeat\n\n');
    }, 30_000);

    // Clean up when the browser tab closes or navigates away
    req.on('close', () => {
        clearInterval(heartbeat);
        sseClients.delete(res);
        log.info('Client disconnected.', { component: 'SSE', totalClients: sseClients.size });
    });
});

// ── Redis subscriber → SSE broadcast ─────────────────────────
// Single subscriber for the whole process.
// Every price_update message is written to every live SSE client.

subscriber.subscribe(REDIS_CHANNEL, (err) => {
    if (err) {
        log.error(`Failed to subscribe to channel.`, { component: 'Redis', channel: REDIS_CHANNEL, error: err.message });
    } else {
        log.info(`Subscribed to channel.`, { component: 'Redis', channel: REDIS_CHANNEL });
    }
});

subscriber.on('message', (channel, message) => {
    if (channel !== REDIS_CHANNEL) return;
    const frame = `event: price_update\ndata: ${message}\n\n`;
    for (const client of sseClients) {
        try {
            client.write(frame);
        } catch {
            // Client already gone — drop it silently
            sseClients.delete(client);
        }
    }
});

// ── REST routes ───────────────────────────────────────────────
app.use('/api/v1/prices',   priceRoutes);               // public

// Public zone endpoint — must be registered BEFORE adminAuth covers /api/v1/zones
// Used by the frontend CitySelector to list active cities without an admin key.
app.post('/api/v1/zones/cities', async (req, res) => {
    try {
        const svc    = require('./services/metalService');
        const rows   = await svc.getZoneList();
        const cities = [...new Set(
            rows.filter(z => z.status === 1).map(z => z.city_name)
        )].sort();
        res.json({ success: true, data: cities });
    } catch (e) {
        log.error('Failed to list cities.', { component: 'Route', route: '/zones/cities', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

app.use('/api/v1/zones',    adminAuth, zoneRoutes);     // admin only
app.use('/api/v1/holidays', adminAuth, holidayRoutes);  // admin only

// ── Global error handler ──────────────────────────────────────
app.use((err, req, res, next) => {
    log.error('Unhandled error.', { component: 'Server', error: err.message, stack: err.stack });
    res.status(500).json({ success: false, error: err.message });
});

// ── Start ─────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT, 10) || 5000;
const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => {
    log.info(`Listening on http://${HOST}:${PORT}`);
});
