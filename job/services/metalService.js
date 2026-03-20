// job/services/metalService.js
// Full DB access layer for the job service.
// Handles all writes: live rates, rate history, holiday rates.
// Also reads zones, latest rates, and holiday/weekend status.

const pool = require('../config/db');

// ── Generic SP caller (reads only) ──────────────────────────

async function callProc(name, params = []) {
    const placeholders = params.map(() => '?').join(', ');
    const sql = `CALL ${name}(${placeholders})`;
    const [results] = await pool.execute(sql, params);
    return Array.isArray(results[0]) ? results[0] : results;
}

// ── Zone (via SP) ────────────────────────────────────────────

async function getZoneList() {
    return callProc('s_get_zone_list', []);
}

// ── Rate reads (via SP) ──────────────────────────────────────

async function getLatestRates(city_name = null) {
    return callProc('s_get_latest_rates', [city_name]);
}

// ── t_metal_rates  UPSERT (current live price) ───────────────

async function upsertCurrentRate({
    zone_id, city_name, metal_id, purity,
    rate_per_gram, rate_per_sovereign,
    market_timestamp, fetched_timestamp,
}) {
    await pool.execute(
        `INSERT INTO t_metal_rates
             (zone_id, city_name, metal_id, purity,
              rate_per_gram, rate_per_sovereign,
              market_timestamp, fetched_timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
             rate_per_gram      = VALUES(rate_per_gram),
             rate_per_sovereign = VALUES(rate_per_sovereign),
             market_timestamp   = VALUES(market_timestamp),
             fetched_timestamp  = VALUES(fetched_timestamp)`,
        [
            zone_id, city_name, metal_id, purity,
            rate_per_gram, rate_per_sovereign ?? null,
            market_timestamp, fetched_timestamp,
        ]
    );
}

// ── t_live_rate  INSERT (interval log) ───────────────────────

async function insertLiveRateHistory({
    zone_id, city_name, metal_id, purity,
    rate_per_gram, rate_per_sovereign,
    market_timestamp, fetched_timestamp,
}) {
    await pool.execute(
        `INSERT INTO t_live_rate
             (zone_id, city_name, metal_id, purity,
              rate_per_gram, rate_per_sovereign,
              market_timestamp, fetched_timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            zone_id, city_name, metal_id, purity,
            rate_per_gram, rate_per_sovereign ?? null,
            market_timestamp, fetched_timestamp,
        ]
    );
}

// ── t_rate_history  UPSERT (daily open / close) ──────────────
// Rules:
//   • No row yet                           → INSERT open; close stays NULL
//   • Row exists, time < MARKET_CLOSE_TIME → do nothing (mid-day ticks)
//   • Row exists, time >= MARKET_CLOSE_TIME → UPDATE close_rate / close_time

async function upsertRateHistory({
    zone_id, city_name, metal_id, purity,
    price_date, rate_per_gram, current_time,
}) {
    const closeTime   = process.env.MARKET_CLOSE_TIME || '18:30:00';
    const isPastClose = current_time >= closeTime;

    const [existing] = await pool.execute(
        `SELECT id FROM t_rate_history
         WHERE zone_id = ? AND metal_id = ? AND purity = ? AND price_date = ?`,
        [zone_id, metal_id, purity, price_date]
    );

    if (existing.length === 0) {
        await pool.execute(
            `INSERT INTO t_rate_history
                 (zone_id, city_name, metal_id, purity, price_date,
                  open_rate, open_time, close_rate, close_time)
             VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
            [zone_id, city_name, metal_id, purity, price_date, rate_per_gram, current_time]
        );
    } else if (isPastClose) {
        await pool.execute(
            `UPDATE t_rate_history
             SET    close_rate = ?, close_time = ?
             WHERE  zone_id = ? AND metal_id = ? AND purity = ? AND price_date = ?`,
            [rate_per_gram, current_time, zone_id, metal_id, purity, price_date]
        );
    }
    // Mid-day ticks: do nothing
}

// ── Weekend / holiday check ──────────────────────────────────

async function isTodayHolidayOrWeekend(todayStr) {
    const d   = new Date(todayStr);
    const dow = d.getDay(); // 0=Sun, 6=Sat
    if (dow === 0) return { skip: true, reason: 'Sunday' };
    if (dow === 6) return { skip: true, reason: 'Saturday' };

    const [rows] = await pool.execute(
        'SELECT id, date, reason FROM t_holidays WHERE date = ?',
        [todayStr]
    );
    if (rows.length > 0) {
        return { skip: true, reason: `holiday (${rows[0].reason})` };
    }
    return { skip: false };
}

// ── Previous market close rates ──────────────────────────────

async function getPreviousMarketCloseRates(beforeDate) {
    const [rows] = await pool.execute(
        `SELECT r.*
         FROM t_rate_history r
         WHERE r.price_date = (
             SELECT MAX(r2.price_date)
             FROM   t_rate_history r2
             WHERE  r2.price_date < ?
               AND  DAYOFWEEK(r2.price_date) NOT IN (1, 7)
               AND  r2.price_date NOT IN (SELECT date FROM t_holidays)
               AND  r2.close_rate IS NOT NULL
         )
         AND r.close_rate IS NOT NULL`,
        [beforeDate]
    );
    return rows;
}

// ── Holiday / weekend daily-rate write ───────────────────────

async function writeHolidayRateHistory(todayStr, previousCloseRows) {
    if (!previousCloseRows.length) return;
    for (const row of previousCloseRows) {
        await pool.execute(
            `INSERT IGNORE INTO t_rate_history
                 (zone_id, city_name, metal_id, purity, price_date,
                  open_rate, open_time, close_rate, close_time)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                row.zone_id, row.city_name, row.metal_id, row.purity,
                todayStr,
                row.close_rate, row.close_time,
                row.close_rate, row.close_time,
            ]
        );
    }
}

// ── t_live_rate retention truncate ───────────────────────────

async function truncateLiveRate(retentionDays) {
    await pool.execute(
        `DELETE FROM t_live_rate
         WHERE DATE(fetched_timestamp) < DATE(NOW()) - INTERVAL ? DAY`,
        [retentionDays - 1]
    );
}

module.exports = {
    getZoneList,
    getLatestRates,
    upsertCurrentRate,
    insertLiveRateHistory,
    upsertRateHistory,
    isTodayHolidayOrWeekend,
    getPreviousMarketCloseRates,
    writeHolidayRateHistory,
    truncateLiveRate,
};