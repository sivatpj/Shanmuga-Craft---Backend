// job/config/redis.js
// Single ioredis client for the job service.
// Used for:
//   publisher.publish('price_update', payload)   → notify api-svc subscriber
//   publisher.set('last_price_payload', payload) → persist for new socket clients

'use strict';

const Redis = require('ioredis');
const path  = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const logger = require('../utils/logger');
const log    = logger.child({ component: 'Redis' });

const publisher = new Redis({
    host:          process.env.REDIS_HOST || '127.0.0.1',
    port:          parseInt(process.env.REDIS_PORT, 10) || 6379,
    retryStrategy: (times) => Math.min(times * 200, 5000),
});

publisher.on('connect', ()    => log.info('Publisher connected.'));
publisher.on('error',   (err) => log.error('Publisher error.', { error: err.message }));

module.exports = { publisher };
