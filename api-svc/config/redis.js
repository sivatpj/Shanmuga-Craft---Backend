// api-svc/config/redis.js
// Two separate ioredis clients:
//   redis     → regular commands (GET for last_price_payload)
//   subscriber → SUBSCRIBE mode (listens to price_update channel)
// A subscribed client cannot run regular commands, so they must be separate.

'use strict';

const Redis  = require('ioredis');
const path   = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const logger = require('../utils/logger');
const log    = logger.child({ component: 'Redis' });

const redisConfig = {
    host:          process.env.REDIS_HOST,
    port:          parseInt(process.env.REDIS_PORT, 10),
    retryStrategy: (times) => Math.min(times * 200, 5000),
};

const redis      = new Redis(redisConfig); // GET / SET
const subscriber = new Redis(redisConfig); // SUBSCRIBE only

redis.on('connect',      ()    => log.info('Client connected.'));
redis.on('error',        (err) => log.error('Client error.', { error: err.message }));

subscriber.on('connect', ()    => log.info('Subscriber connected.'));
subscriber.on('error',   (err) => log.error('Subscriber error.', { error: err.message }));

module.exports = { redis, subscriber };
