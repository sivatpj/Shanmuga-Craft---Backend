// api-svc/routes/zoneRoutes.js

'use strict';

const express = require('express');
const router  = express.Router();
const svc     = require('../services/metalService');
const logger  = require('../utils/logger');
const log     = logger.child({ component: 'zoneRoutes' });

// POST /api/v1/zones/cities  — PUBLIC
// Returns only active city names for the frontend city selector.
// No admin key required.
router.post('/cities', async (req, res) => {
    try {
        const rows = await svc.getZoneList();
        const cities = [...new Set(
            rows.filter(z => z.status === 1).map(z => z.city_name)
        )].sort();
        res.json({ success: true, data: cities });
    } catch (e) {
        log.error('getZoneList (cities) failed.', { route: '/zones/cities', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/v1/zones/list  — ADMIN ONLY (mounted with adminAuth in server.js)
router.post('/list', async (req, res) => {
    try {
        const rows = await svc.getZoneList();
        res.json({ success: true, data: rows });
    } catch (e) {
        log.error('getZoneList failed.', { route: '/zones/list', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/v1/zones/insert  — ADMIN ONLY
router.post('/insert', async (req, res) => {
    try {
        const { code, city_name, type, unit } = req.body;
        if (!code || !city_name || !type || !unit) {
            return res.status(400).json({ success: false, error: 'code, city_name, type, and unit are required' });
        }
        await svc.insertZone({ code, city_name, type, unit });
        res.json({ success: true, message: 'Zone inserted' });
    } catch (e) {
        log.error('insertZone failed.', { route: '/zones/insert', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/v1/zones/update-status  — ADMIN ONLY
router.post('/update-status', async (req, res) => {
    try {
        const { zone_id, status } = req.body;
        if (zone_id == null || status == null) {
            return res.status(400).json({ success: false, error: 'zone_id and status are required' });
        }
        await svc.updateZone({ zone_id, status });
        res.json({ success: true, message: 'Zone status updated' });
    } catch (e) {
        log.error('updateZone failed.', { route: '/zones/update-status', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

module.exports = router;
