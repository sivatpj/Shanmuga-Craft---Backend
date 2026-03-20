// api-svc/utils/serviceHelper.js — DB pool accessor + timed service executor
// mwlogproducer.js has been removed; logging is handled directly via Winston.

'use strict';

const crypto = require('crypto');
const pool   = require('../config/db');
const logger = require('./logger');

const log = logger.child({ component: 'serviceHelper' });

// Returns the shared MySQL connection pool.
async function getConnectionPool() {
    return pool;
}

// Wraps an async DB call with structured timing and error logging.
//   svcName — logical operation name, e.g. 'InsertHoliday'
//   reqJson — original request payload (logged on error for context)
//   fn      — async function that performs the DB work
async function executeWithLogging(svcName, reqJson, fn) {
    const start = Date.now();
    const msgId = crypto.randomUUID();

    try {
        const result = await fn();
        log.info(`${svcName} OK`, {
            msgId,
            svcName,
            durationMs: Date.now() - start,
            status: 'OK',
        });
        return result;
    } catch (err) {
        log.error(`${svcName} FAILED`, {
            msgId,
            svcName,
            durationMs: Date.now() - start,
            status:     'ERROR',
            error:      err.message,
            req:        reqJson,
        });
        throw err;
    }
}

module.exports = { getConnectionPool, executeWithLogging };
