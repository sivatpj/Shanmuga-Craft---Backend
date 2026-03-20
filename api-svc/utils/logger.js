// api-svc/utils/logger.js — Centralised Winston logger
// Usage:
//   const logger = require('./logger');
//   logger.info('message', { component: 'Redis', key: 'value' });
//   const log = logger.child({ component: 'MyComponent' });  log.info('bound component logs');

'use strict';

const path    = require('path');
const fs      = require('fs');
const winston = require('winston');
require('winston-daily-rotate-file');

const { combine, timestamp, printf, colorize, errors, json } = winston.format;

const isProduction = process.env.NODE_ENV === 'production';
const LOG_LEVEL    = process.env.LOG_LEVEL || (isProduction ? 'info' : 'debug');
const LOG_DIR      = path.join(__dirname, '../logs');
const LOG_MAX_FILES = process.env.LOG_MAX_FILES || '30d';   // e.g. '14d', '30d'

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
    timestamp({ format: istTimestamp }),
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
        new winston.transports.DailyRotateFile({
            filename:     path.join(LOG_DIR, 'error-%DATE%.log'),
            datePattern:  'YYYY-MM-DD',
            level:        'error',
            format:       combine(timestamp({ format: istTimestamp }), errors({ stack: true }), json()),
            maxFiles:     LOG_MAX_FILES,
            zippedArchive: true,
        }),
        new winston.transports.DailyRotateFile({
            filename:     path.join(LOG_DIR, 'combined-%DATE%.log'),
            datePattern:  'YYYY-MM-DD',
            format:       combine(timestamp({ format: istTimestamp }), errors({ stack: true }), json()),
            maxFiles:     LOG_MAX_FILES,
            zippedArchive: true,
        })
    );
}

// ── Logger instance ───────────────────────────────────────────
const logger = winston.createLogger({
    level:       LOG_LEVEL,
    defaultMeta: { service: 'api-svc' },
    transports,
    exitOnError: false,
});

module.exports = logger;
