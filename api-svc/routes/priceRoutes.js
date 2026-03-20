// api-svc/routes/priceRoutes.js

'use strict';

const express = require('express');
const router  = express.Router();
const svc     = require('../services/metalService');
const logger  = require('../utils/logger');
const log     = logger.child({ component: 'priceRoutes' });

// POST /api/v1/prices
router.post('/', async (req, res) => {
    try {
        const city = req.body.city || null;
        const rows = await svc.getLatestRates(city);
        res.json({ success: true, data: rows });
    } catch (e) {
        log.error('getLatestRates failed.', { route: '/prices', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/v1/prices/daily
router.post('/daily', async (req, res) => {
    try {
        const city = req.body.city || null;
        const rows = await svc.getRateHistory(city);
        res.json({ success: true, data: rows });
    } catch (e) {
        log.error('getRateHistory failed.', { route: '/prices/daily', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/v1/prices/history
router.post('/history', async (req, res) => {
    try {
        const { city, date } = req.body;
        if (!city || !date) {
            return res.status(400).json({ success: false, error: 'city and date are required' });
        }
        const rows = await svc.getLiveRateHistory(city, date);
        res.json({ success: true, data: rows });
    } catch (e) {
        log.error('getLiveRateHistory failed.', { route: '/prices/history', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

module.exports = router;
