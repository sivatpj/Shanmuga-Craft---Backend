// api-svc/utils/timeUtils.js — IST helpers and market-hours checks

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // +05:30

function nowIST() {
    const utc = new Date();
    return new Date(utc.getTime() + IST_OFFSET_MS);
}

function todayIST() {
    const d = nowIST();
    return d.toISOString().slice(0, 10);
}

function currentTimeIST() {
    const d = nowIST();
    return d.toISOString().slice(11, 19);
}

function timeGte(a, b) {
    return a >= b;
}

function isMarketOpen() {
    const now   = currentTimeIST();
    const open  = process.env.MARKET_OPEN_TIME;
    const close = process.env.MARKET_CLOSE_TIME;
    return timeGte(now, open) && timeGte(close, now);
}

function unixToISTDatetime(unixSec) {
    const d = new Date(unixSec * 1000 + IST_OFFSET_MS);
    return d.toISOString().replace('T', ' ').slice(0, 19);
}

function dateToISTDatetime(date) {
    const d = new Date(date.getTime() + IST_OFFSET_MS);
    return d.toISOString().replace('T', ' ').slice(0, 19);
}

module.exports = {
    nowIST, todayIST, currentTimeIST,
    isMarketOpen, unixToISTDatetime, dateToISTDatetime,
};