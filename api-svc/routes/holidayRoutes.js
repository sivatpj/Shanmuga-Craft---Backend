// api-svc/routes/holidayRoutes.js

'use strict';

const express  = require('express');
const router   = express.Router();
const { InsertHoliday, UpdateHoliday, DeleteHoliday, GetHolidayList } = require('../services/holidayService');
const logger   = require('../utils/logger');
const log      = logger.child({ component: 'holidayRoutes' });

// POST /api/v1/holidays/insert
router.post('/insert', async (req, res) => {
    try {
        const { Date: date, Year, Reason } = req.body;
        if (!date || !Year || !Reason) {
            return res.status(400).json({ success: false, error: 'Date, Year, and Reason are required' });
        }
        const result = await InsertHoliday(req.body);
        res.json({ result });
    } catch (e) {
        log.error('InsertHoliday failed.', { route: '/holidays/insert', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/v1/holidays/update
router.post('/update', async (req, res) => {
    try {
        const { HolidayID, Date: date, Year, Reason } = req.body;
        if (!HolidayID || !date || !Year || !Reason) {
            return res.status(400).json({ success: false, error: 'HolidayID, Date, Year, and Reason are required' });
        }
        const result = await UpdateHoliday(req.body);
        res.json({ result });
    } catch (e) {
        log.error('UpdateHoliday failed.', { route: '/holidays/update', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/v1/holidays/delete
router.post('/delete', async (req, res) => {
    try {
        const { HolidayID } = req.body;
        if (!HolidayID) {
            return res.status(400).json({ success: false, error: 'HolidayID is required' });
        }
        const result = await DeleteHoliday(req.body);
        res.json({ result });
    } catch (e) {
        log.error('DeleteHoliday failed.', { route: '/holidays/delete', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/v1/holidays/list
router.post('/list', async (req, res) => {
    try {
        const result = await GetHolidayList(req.body);
        res.json({ success: true, data: result });
    } catch (e) {
        log.error('GetHolidayList failed.', { route: '/holidays/list', error: e.message });
        res.status(500).json({ success: false, error: e.message });
    }
});

module.exports = router;
