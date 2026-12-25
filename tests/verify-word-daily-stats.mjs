#!/usr/bin/env node
// Word Daily's client modes and the stats Worker must speak the same protocol.
import assert from 'node:assert/strict';
import worker from '../Workers/word-daily-stats.js';
import { STATS_URL, globalReportMode } from '../src/games/word-daily/global-report.js';

const ORIGIN = 'https://games.orangely.xyz';
const DAY = '2026-12-25';
const kv = new Map();
const env = { WORD_STATS: {
    get: async key => kv.get(key) ?? null,
    put: async (key, value) => { kv.set(key, value); },
} };
const post = body => worker.fetch(new globalThis.Request(`${STATS_URL}/stats`, {
    method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}), env);
const get = (mode, day = DAY) => worker.fetch(new globalThis.Request(
    `${STATS_URL}/stats?day=${day}&mode=${mode}`, { headers: { Origin: ORIGIN } }), env);

const modes = [globalReportMode('zh', 5), ...[4, 5, 6].map(length => globalReportMode('en', length))];
assert.equal(new Set(modes).size, 4, 'every daily puzzle has its own report');
for (const [i, mode] of modes.entries()) {
    assert.equal((await post({ day: DAY, mode, win: true, rows: i + 1 })).status, 200, `${mode}: POST accepted`);
    assert.equal((await post({ day: DAY, mode, win: false, rows: 6 })).status, 200);
    const response = await get(mode);
    assert.equal(response.status, 200, `${mode}: GET accepted`);
    const stats = await response.json();
    assert.deepEqual([stats.p, stats.w, stats.d[i]], [2, 1, 1], `${mode}: counted separately`);
}
assert.equal((await get('en')).status, 200, 'cached older clients keep working');
for (const bad of [{ mode: 'en-7' }, { mode: '__proto__' }, { rows: 0 }, { rows: 7 }, { rows: 1.5 }, { day: 'x' }]) {
    assert.equal((await post({ day: DAY, mode: 'en-5', win: true, rows: 3, ...bad })).status, 400, JSON.stringify(bad));
}
assert.equal((await get('en-5', 'nope')).status, 400);
console.log('verify-word-daily-stats: client modes, separate counters and validation passed');
