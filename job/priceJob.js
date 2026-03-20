// job/priceJob.js — cron orchestration, API calls, Redis publish
// Run: node priceJob.js  (from job/ root)
// No HTTP port. Communicates with api-svc exclusively through Redis:
//   PUBLISH price_update <payload>   → api-svc subscriber → SSE clients
//   SET last_price_payload <payload> → api-svc reads on new SSE connection

'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const cron  = require('node-cron');
const axios = require('axios');
const svc   = require('./services/metalService');
const time  = require('./utils/timeUtils');
const { publisher } = require('./config/redis');
const logger        = require('./utils/logger');
const log           = logger.child({ component: 'PriceJob' });

const REDIS_CHANNEL      = 'price_update';
const REDIS_LAST_PAYLOAD = 'last_price_payload';

const TROY_OZ_TO_GRAM = 31.1035;
const SOVEREIGN_GRAMS = 8;

const GOLD_PURITIES = [
    { label: '24K', multiplier: 1.0000 },
    { label: '22K', multiplier: 0.9166 },
    { label: '18K', multiplier: 0.7500 },
];

const SILVER_PURITIES = [
    { label: '999', multiplier: 1.0000 },
    { label: '925', multiplier: 0.9250 },
    { label: '900', multiplier: 0.9000 },
];

// ── In-memory state (reset on process restart) ───────────────
let lastRunDate         = null;
let holidayWrittenToday = false;
let closeWrittenToday   = false;

// ── Helpers ──────────────────────────────────────────────────

function round2(n) {
    return Math.round(n * 100) / 100;
}

async function fetchFromAPI(activeCodes) {
    const currencies = activeCodes.join(',');
    const url = `${process.env.API_BASE_URL}?api_key=${process.env.API_KEY}&base=INR&currencies=${currencies}`;
    const response = await axios.get(url, { timeout: 15000 });
    if (!response.data || !response.data.rates) {
        throw new Error('Invalid API response structure');
    }
    return response.data;
}

// ── Publish payload to Redis ─────────────────────────────────
// Two operations per tick:
//   1. PUBLISH  → wakes the api-svc subscriber → it emits to all connected SSE clients
//   2. SET      → persisted so new SSE connections get the latest price immediately

async function publishToRedis(payload) {
    const json = JSON.stringify(payload);
    await publisher.publish(REDIS_CHANNEL, json);
    await publisher.set(REDIS_LAST_PAYLOAD, json);
}

// ── Write close rates from t_metal_rates (no API call) ───────
// Called on the first cron tick after MARKET_CLOSE_TIME.

async function writeCloseRates(todayStr, closeTimeStr) {
    try {
        const liveRates = await svc.getLatestRates(null);
        if (!liveRates.length) {
            log.warn('writeCloseRates: no live rates found — skipping.', { date: todayStr });
            return;
        }
        for (const r of liveRates) {
            await svc.upsertRateHistory({
                zone_id:       r.zone_id,
                city_name:     r.city_name,
                metal_id:      r.metal_id,
                purity:        r.purity,
                price_date:    todayStr,
                rate_per_gram: r.rate_per_gram,
                current_time:  closeTimeStr,  // stamp exactly MARKET_CLOSE_TIME
            });
        }
        log.info(`Close rates written.`, { date: todayStr, closeTime: closeTimeStr });
    } catch (e) {
        log.error('writeCloseRates error.', { error: e.message });
    }
}

// ── Main tick ────────────────────────────────────────────────

async function runTick() {
    const todayStr       = time.todayIST();
    const currentTimeStr = time.currentTimeIST();
    const closeTime      = process.env.MARKET_CLOSE_TIME;
    const openTime       = process.env.MARKET_OPEN_TIME;

    // ── New-day detection ─────────────────────────────────────
    if (todayStr !== lastRunDate) {
        log.info(`New day detected — running daily maintenance.`, { date: todayStr });
        lastRunDate         = todayStr;
        holidayWrittenToday = false;
        closeWrittenToday   = false;

        try {
            const retentionDays = parseInt(process.env.LIVE_RETENTION_DAYS, 10) || 1;
            await svc.truncateLiveRate(retentionDays);
            log.info('t_live_rate truncated.', { retentionDays });
        } catch (e) {
            log.error('truncateLiveRate error.', { error: e.message });
        }
    }

    // ── Check: weekend or holiday? ────────────────────────────
    const todayCheck = await svc.isTodayHolidayOrWeekend(todayStr);

    if (todayCheck.skip) {
        if (!holidayWrittenToday) {
            log.info(`${todayCheck.reason} — writing previous market close to t_rate_history.`, { date: todayStr });
            try {
                const prevClose = await svc.getPreviousMarketCloseRates(todayStr);
                if (prevClose.length === 0) {
                    log.warn('No previous market close found — skipping t_rate_history write.', { date: todayStr });
                } else {
                    await svc.writeHolidayRateHistory(todayStr, prevClose);
                    log.info('Holiday rate history written.', { date: todayStr });
                }
            } catch (e) {
                log.error('Holiday write error.', { error: e.message });
            }
            holidayWrittenToday = true;
        }
        return;
    }

    // ── Trading day ───────────────────────────────────────────

    // Before market opens
    if (currentTimeStr < openTime) return;

    // After market closes — write close once, then stop
    if (currentTimeStr >= closeTime) {
        if (!closeWrittenToday) {
            log.info('Market closed — writing close rates.', { time: currentTimeStr });
            await writeCloseRates(todayStr, closeTime);
            closeWrittenToday = true;
        }
        return;
    }

    // ── Within market hours: full tick ────────────────────────

    let zones;
    try {
        zones = await svc.getZoneList();
    } catch (e) {
        log.error('Failed to fetch zones.', { error: e.message });
        return;
    }

    const activeZones = zones.filter(z => z.status === 1);
    if (activeZones.length === 0) {
        log.warn('No active zones — skipping tick.');
        return;
    }

    const activeCodes = activeZones.map(z => z.code);

    const cityMap = {};
    for (const z of activeZones) {
        if (!cityMap[z.city_name]) cityMap[z.city_name] = {};
        cityMap[z.city_name][z.type.toLowerCase()] = z;
    }

    let apiData;
    try {
        apiData = await fetchFromAPI(activeCodes);
    } catch (e) {
        log.error('External API call failed.', { error: e.message });
        return;
    }

    const { rates, timestamp } = apiData;
    const marketTs  = time.unixToISTDatetime(timestamp);
    const fetchedTs = time.dateToISTDatetime(new Date());

    const socketPayload = { fetched_at: new Date().toISOString(), cities: [] };

    for (const [cityName, metals] of Object.entries(cityMap)) {
        const cityEntry = { city_name: cityName, gold: [], silver: [] };

        // ── GOLD ──────────────────────────────────────────────
        if (metals.gold) {
            const goldZone = metals.gold;
            const inrPerOz = rates[`INR${goldZone.code}`];

            if (inrPerOz != null) {
                const perGram24 = inrPerOz / TROY_OZ_TO_GRAM;
                for (const { label, multiplier } of GOLD_PURITIES) {
                    const rpg = round2(perGram24 * multiplier);
                    const rps = round2(rpg * SOVEREIGN_GRAMS);
                    try {
                        await svc.upsertCurrentRate({
                            zone_id: goldZone.zone_id, city_name: cityName,
                            metal_id: 1, purity: label,
                            rate_per_gram: rpg, rate_per_sovereign: rps,
                            market_timestamp: marketTs, fetched_timestamp: fetchedTs,
                        });
                        await svc.insertLiveRateHistory({
                            zone_id: goldZone.zone_id, city_name: cityName,
                            metal_id: 1, purity: label,
                            rate_per_gram: rpg, rate_per_sovereign: rps,
                            market_timestamp: marketTs, fetched_timestamp: fetchedTs,
                        });
                        await svc.upsertRateHistory({
                            zone_id: goldZone.zone_id, city_name: cityName,
                            metal_id: 1, purity: label,
                            price_date: todayStr, rate_per_gram: rpg,
                            current_time: currentTimeStr,
                        });
                    } catch (e) {
                        log.error('Gold DB write failed.', { purity: label, city: cityName, error: e.message });
                    }
                    cityEntry.gold.push({
                        purity: label,
                        rate_per_gram: rpg,
                        rate_per_sovereign: rps,
                        market_timestamp: marketTs,
                    });
                }
            }
        }

        // ── SILVER ────────────────────────────────────────────
        if (metals.silver) {
            const silverZone = metals.silver;
            const inrPerOz   = rates[`INR${silverZone.code}`];

            if (inrPerOz != null) {
                const perGram999 = inrPerOz / TROY_OZ_TO_GRAM;
                for (const { label, multiplier } of SILVER_PURITIES) {
                    const rpg = round2(perGram999 * multiplier);
                    try {
                        await svc.upsertCurrentRate({
                            zone_id: silverZone.zone_id, city_name: cityName,
                            metal_id: 2, purity: label,
                            rate_per_gram: rpg, rate_per_sovereign: null,
                            market_timestamp: marketTs, fetched_timestamp: fetchedTs,
                        });
                        await svc.insertLiveRateHistory({
                            zone_id: silverZone.zone_id, city_name: cityName,
                            metal_id: 2, purity: label,
                            rate_per_gram: rpg, rate_per_sovereign: null,
                            market_timestamp: marketTs, fetched_timestamp: fetchedTs,
                        });
                        await svc.upsertRateHistory({
                            zone_id: silverZone.zone_id, city_name: cityName,
                            metal_id: 2, purity: label,
                            price_date: todayStr, rate_per_gram: rpg,
                            current_time: currentTimeStr,
                        });
                    } catch (e) {
                        log.error('Silver DB write failed.', { purity: label, city: cityName, error: e.message });
                    }
                    cityEntry.silver.push({
                        purity: label,
                        rate_per_gram: rpg,
                        market_timestamp: marketTs,
                    });
                }
            }
        }

        socketPayload.cities.push(cityEntry);
    }

    // Publish to Redis → api-svc subscriber → SSE clients
    try {
        await publishToRedis(socketPayload);
    } catch (e) {
        log.error('Redis publish failed.', { error: e.message });
    }

    log.info('Tick complete.', { time: fetchedTs, citiesUpdated: socketPayload.cities.length });
}

// ── Startup ──────────────────────────────────────────────────

async function start() {
    const todayStr    = time.todayIST();
    const todayCheck  = await svc.isTodayHolidayOrWeekend(todayStr);
    const statusLabel = todayCheck.skip ? todayCheck.reason : 'market_open';

    log.info('─'.repeat(60));
    log.info('Service started.', { date: todayStr, status: statusLabel });
    log.info('─'.repeat(60));

    // Pre-load last known rates into Redis on restart so api-svc can
    // serve the cache immediately to newly connected SSE clients.
    try {
        const rows = await svc.getLatestRates(null);
        if (rows.length > 0) {
            const cityMap = {};
            for (const r of rows) {
                if (!cityMap[r.city_name]) {
                    cityMap[r.city_name] = { city_name: r.city_name, gold: [], silver: [] };
                }
                const entry = {
                    purity:             r.purity,
                    rate_per_gram:      r.rate_per_gram,
                    rate_per_sovereign: r.rate_per_sovereign,
                    market_timestamp:   r.market_timestamp,
                };
                if (r.type === 'Gold')   cityMap[r.city_name].gold.push(entry);
                if (r.type === 'Silver') cityMap[r.city_name].silver.push(entry);
            }
            const initialPayload = {
                fetched_at: new Date().toISOString(),
                cities:     Object.values(cityMap),
            };
            await publisher.set(REDIS_LAST_PAYLOAD, JSON.stringify(initialPayload));
            log.info('Initial price cache loaded into Redis.', { cities: initialPayload.cities.length });
        } else {
            log.info('No existing rates in DB — Redis cache empty until first cron tick.');
        }
    } catch (e) {
        log.error('Failed to load initial price cache.', { error: e.message });
    }

    const interval = parseInt(process.env.CRON_INTERVAL_MINUTES, 10) || 5;
    cron.schedule(`*/${interval} * * * *`, () => {
        runTick().catch(e => log.error('Unhandled tick error.', { error: e.message, stack: e.stack }));
    });

    log.info(`Cron scheduled.`, { intervalMinutes: interval });
}

start();
