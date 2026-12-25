#!/usr/bin/env node
// The score Worker throttles writes per caller before touching a Durable Object,
// never throttles reads, and the client keeps a throttled score for a later retry.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(ROOT, path), 'utf8');

// Real request handler; only the Cloudflare-only Durable Object export is dropped.
const source = read('Workers/game-scores.js')
    .replace("export { GameScoreBoard } from './scoreboard-durable.js';", '')
    .replace("import { validDailyDateKey } from './scoreboard-date.js';",
        read('Workers/scoreboard-date.js').replace(/^export /gm, ''));
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const ORIGIN = 'https://games.orangely.xyz';
let writes = 0;
const boards = {
    idFromName: game => game,
    get: () => ({ list: async () => [{ name: 'A', score: 1 }], submit: async () => { writes++; } }),
};
function limiterOf(limit) {
    const seen = new Map();
    return { seen, async limit({ key }) {
        seen.set(key, (seen.get(key) || 0) + 1);
        return { success: seen.get(key) <= limit };
    } };
}
const post = (env, ip, body = { game: 'tetris', name: 'Tester', score: 10 }) => worker.fetch(
    new globalThis.Request('https://game-scores.orangely.workers.dev/scores', {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...(ip ? { 'CF-Connecting-IP': ip } : {}) },
        body: JSON.stringify(body),
    }), env);
const get = env => worker.fetch(new globalThis.Request(
    'https://game-scores.orangely.workers.dev/scores?game=tetris', { headers: { Origin: ORIGIN } }), env);

const limiter = limiterOf(2);
const env = { SCORE_BOARDS: boards, SCORE_WRITE_LIMITER: limiter };
assert.equal((await post(env, '192.0.2.1')).status, 200);
assert.equal((await post(env, '192.0.2.1')).status, 200);
const blocked = await post(env, '192.0.2.1');
assert.equal(blocked.status, 429, 'the third write in the window is throttled');
assert.equal(blocked.headers.get('Access-Control-Allow-Origin'), ORIGIN, 'the browser must be able to read a 429');
assert.equal(blocked.headers.get('Retry-After'), '60');
assert.equal(writes, 2, 'a throttled write never reaches the board');
assert.equal((await post(env, '192.0.2.2')).status, 200, 'another caller has its own budget');
assert.equal((await post(env, '192.0.2.3', { game: 'nope' })).status, 400);
assert.equal(limiter.seen.get('192.0.2.3'), 1, 'invalid payloads also spend budget');

for (let i = 0; i < 5; i++) assert.equal((await get(env)).status, 200, 'reads are never throttled');
assert.deepEqual([...limiter.seen.keys()], ['192.0.2.1', '192.0.2.2', '192.0.2.3']);

const errorLog = console.error;
console.error = () => {};
assert.equal((await post({ SCORE_BOARDS: boards }, '192.0.2.1')).status, 200, 'no binding: accept the score');
assert.equal((await post({ SCORE_BOARDS: boards, SCORE_WRITE_LIMITER: { limit: async () => { throw new Error('down'); } } },
    '192.0.2.1')).status, 200, 'limiter outage: accept the score');
console.error = errorLog;

// The deployed budget must cover one full offline-queue replay plus normal play.
const config = JSON.parse(read('Workers/wrangler-game-scores.jsonc').replace(/^\s*\/\/.*$/gm, ''));
const rule = config.ratelimits?.find(item => item.name === 'SCORE_WRITE_LIMITER');
assert.ok(rule, 'the binding the Worker reads must be declared in its deploy config');
const queue = Number(/MAX_ENTRIES = (\d+)/.exec(read('src/platform/scoreboard-pending.js'))[1]);
assert.ok(rule.simple.limit >= queue + 16, `limit ${rule.simple.limit} must exceed the ${queue}-entry retry queue`);
const analytics = JSON.parse(read('Workers/wrangler-games-analytics.jsonc').replace(/^\s*\/\/.*$/gm, ''));
assert.notEqual(rule.namespace_id, analytics.ratelimits[0].namespace_id, 'the two Workers must not share a counter');

// Client half of the contract: 429 is an ordinary failure, so the entry stays queued.
const store = new Map();
globalThis.localStorage = {
    getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: key => { store.delete(key); },
};
globalThis.fetch = async () => new globalThis.Response('Too Many Requests', { status: 429 });
const { submitScoreResult } = await import('../src/platform/scoreboard-submission.js');
const { pendingScoreCount } = await import('../src/platform/scoreboard-pending.js');
const receipt = await submitScoreResult({ game: 'tetris', name: 'Tester', score: 10 }, { journal: true });
assert.equal(receipt.status, 'queued');
assert.equal(pendingScoreCount('tetris'), 1, 'a throttled score waits for the next retry');
console.log('verify-scoreboard-rate-limit: throttle, isolation, fail-open, budget and client retry passed');
