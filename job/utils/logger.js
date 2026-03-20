// job/utils/logger.js — Centralised Winston logger for the price-job service
// Usage:
//   const logger = require('./logger');
//   logger.info('message', { component: 'PriceJob', key: 'value' });
//   const log = logger.child({ component: 'PriceJob' });

'use strict';

const path    = require('path');
const fs      = require('fs');
const winston = require('winston');

const { combine, timestamp, printf, colorize, errors, json } = winston.format;

const isProduction = process.env.NODE_ENV === 'production';
const LOG_LEVEL    = process.env.LOG_LEVEL || (isProduction ? 'info' : 'debug');
const LOG_DIR      = path.join(__dirname, '../logs');

// ── IST timestamp helper (+05:30) ─────────────────────────────
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
function istTimestamp() {
    return new Date(Date.now() + IST_OFFSET_MS)
        .toISOString()
        .replace('T', ' ')
        .replace('Z', ' IST');
}

// ── Ensure log directory exists in production ──────────────────
if (isProduction) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
}

// ── Human-readable format for development ─────────────────────
const devFormat = combine(
    colorize({ all: true }),
    timestamp({ format: istTimestamp }),
    errors({ stack: true }),
    printf(({ level, message, timestamp, component, durationMs, msgId, stack }) => {
        let line = `${timestamp} [${level}]`;
        if (component) line += ` [${component}]`;
        line += ` ${message}`;
        if (durationMs !== undefined) line += ` | duration=${durationMs}ms`;
        if (msgId)                    line += ` | msgId=${msgId}`;
        if (stack)                    line += `\n${stack}`;
        return line;
    })
);

// ── Structured JSON format for production ─────────────────────
const prodFormat = combine(
    timestamp(),
    errors({ stack: true }),
    json()
);

// ── Transports ────────────────────────────────────────────────
const transports = [
    new winston.transports.Console({
        format: isProduction ? prodFormat : devFormat,
    }),
];

if (isProduction) {
    transports.push(
        new winston.transports.File({
            filename:  path.join(LOG_DIR, 'error.log'),
            level:     'error',
            format:    combine(timestamp({ format: istTimestamp }), errors({ stack: true }), json()),
            maxsize:   10 * 1024 * 1024, // 10 MB per file
            maxFiles:  5,
            tailable:  true,
        }),
        new winston.transports.File({
            filename:  path.join(LOG_DIR, 'combined.log'),
            format:    combine(timestamp({ format: istTimestamp }), errors({ stack: true }), json()),
            maxsize:   20 * 1024 * 1024, // 20 MB per file
            maxFiles:  5,
            tailable:  true,
        })
    );
}

// ── Logger instance ───────────────────────────────────────────
const logger = winston.createLogger({
    level:       LOG_LEVEL,
    defaultMeta: { service: 'price-job' },
    transports,
    exitOnError: false,
});

module.exports = logger;
