// api-svc/services/metalService.js
// Read-only DB access for API routes.
// All writes (upsertCurrentRate, insertLiveRateHistory, upsertRateHistory, etc.)
// are now handled exclusively by the job service via its own metalService.

const pool = require('../config/db');

// ── Generic SP caller ────────────────────────────────────────

async function callProc(name, params = []) {
    const placeholders = params.map(() => '?').join(', ');
    const sql = `CALL ${name}(${placeholders})`;
    const [results] = await pool.execute(sql, params);
    return Array.isArray(results[0]) ? results[0] : results;
}

// ── Zone (via SP) ────────────────────────────────────────────

async function insertZone({ code, city_name, type, unit }) {
    await callProc('s_insert_zone', [code, city_name, type, unit]);
}

async function updateZone({ zone_id, status }) {
    await callProc('s_update_zone', [zone_id, status]);
}

async function getZoneList() {
    return callProc('s_get_zone_list', []);
}

// ── Rate reads (via SP) ──────────────────────────────────────

async function getLatestRates(city_name = null) {
    return callProc('s_get_latest_rates', [city_name]);
}

async function getRateHistory(city_name = null) {
    return callProc('s_get_rate_history', [city_name]);
}

async function getLiveRateHistory(city_name, date) {
    return callProc('s_get_live_rate_history', [city_name, date]);
}

module.exports = {
    insertZone, updateZone, getZoneList,
    getLatestRates, getRateHistory, getLiveRateHistory,
};