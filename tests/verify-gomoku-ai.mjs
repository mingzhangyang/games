#!/usr/bin/env node
/**
 * verify-gomoku-ai — 五子棋 AI 的离线回归：战术题 + 固定种子的强度对弈。
 *
 * 起因：旧的「困难」用按扫描顺序截断的 8 个候选代表对手应手，60 局输给「中等」40 局。
 * 只看单步是否「合理」发现不了这种倒挂，必须让两档真的下一场。
 */
import assert from 'node:assert/strict';
import { AI, BOARD_SIZE, HUMAN, chooseMove } from '../src/games/gomoku/ai.js';
import { mulberry32 } from '../src/platform/daily.js';

const empty = () => Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
const setup = (human, ai) => {
    const board = empty();
    for (const [r, c] of human) board[r][c] = HUMAN;
    for (const [r, c] of ai) board[r][c] = AI;
    return board;
};
const isFive = (board, r, c) => [[0, 1], [1, 0], [1, 1], [1, -1]].some(([dr, dc]) => {
    let n = 1;
    for (const s of [1, -1]) {
        for (let i = 1; board[r + dr * i * s]?.[c + dc * i * s] === board[r][c]; i++) n++;
    }
    return n >= 5;
});
const oneOf = (move, cells, label) =>
    assert.ok(cells.some(([r, c]) => move.r === r && move.c === c), `${label}: got (${move.r},${move.c})`);

/* ① 战术题 */
assert.deepEqual(chooseMove(empty(), 'hard'), { r: 7, c: 7 }, 'empty board opens at the centre');

const four = [[7, 4], [7, 5], [7, 6], [7, 7]];
for (const level of ['medium', 'hard']) {
    oneOf(chooseMove(setup([[3, 3], [3, 5], [4, 9], [11, 2]], four), level, () => 0),
        [[7, 3], [7, 8]], `${level} completes its own five`);
    oneOf(chooseMove(setup([...four, [2, 2]], [[7, 3], [6, 5], [8, 6]]), level, () => 0),
        [[7, 8]], `${level} blocks the only cell that stops a five`);
    // 自己能成五时，不去堵对手的四
    oneOf(chooseMove(setup([[2, 4], [2, 5], [2, 6], [2, 7]], four), level, () => 0),
        [[7, 3], [7, 8]], `${level} prefers winning to blocking`);
}
oneOf(chooseMove(setup([[7, 5], [7, 6], [7, 7]], [[3, 3], [10, 10]]), 'hard'),
    [[7, 3], [7, 4], [7, 8], [7, 9]], 'hard answers an open three');

const snapshot = setup([[7, 5], [7, 6]], [[8, 8]]);
const before = JSON.stringify(snapshot);
const first = chooseMove(snapshot, 'hard');
assert.equal(JSON.stringify(snapshot), before, 'the search must not mutate the live board');
assert.deepEqual(chooseMove(snapshot, 'hard'), first, 'hard is deterministic');

const full = empty().map((row, r) => row.map((_, c) => 1 + ((Math.floor(r / 2) + c) % 2)));
assert.equal(chooseMove(full, 'hard'), null, 'a full board has no move');

/* ② 强度：每个开局双方各执先一次，消掉先手优势 */
const swapped = board => board.map(row => row.map(v => (v ? 3 - v : 0)));
let slowest = 0;
function playOut(levels, opening, rng) {
    const board = empty();
    let player = 1;
    for (const [r, c] of opening) {
        board[r][c] = player;
        player = 3 - player;
    }
    for (let n = opening.length; n < BOARD_SIZE * BOARD_SIZE; n++) {
        const level = levels[player - 1];
        const started = performance.now();
        const move = chooseMove(player === AI ? board : swapped(board), level, rng);
        if (level === 'hard') slowest = Math.max(slowest, performance.now() - started);
        assert.ok(move && board[move.r][move.c] === 0, `${level} returned an illegal move`);
        board[move.r][move.c] = player;
        if (isFive(board, move.r, move.c)) return level;
        player = 3 - player;
    }
    return 'draw';
}
function match(strong, weak, pairs, seed) {
    const rng = mulberry32(seed);
    const tally = { [strong]: 0, [weak]: 0, draw: 0 };
    for (let g = 0; g < pairs; g++) {
        const cells = new Set();
        while (cells.size < 3) cells.add((5 + Math.floor(rng() * 5)) * BOARD_SIZE + 5 + Math.floor(rng() * 5));
        const opening = [...cells].map(cell => [Math.floor(cell / BOARD_SIZE), cell % BOARD_SIZE]);
        tally[playOut([strong, weak], opening, rng)]++;
        tally[playOut([weak, strong], opening, rng)]++;
    }
    return tally;
}
const hard = match('hard', 'medium', 20, 20261225);
const medium = match('medium', 'easy', 20, 7);
console.log('hard vs medium', hard, `slowest hard move ${slowest.toFixed(0)}ms`);
console.log('medium vs easy', medium);
assert.ok(hard.hard >= 32, `hard must clearly beat medium (won ${hard.hard}/40)`);
assert.ok(medium.medium >= 26, `medium must clearly beat easy (won ${medium.medium}/40)`);
console.log('verify-gomoku-ai: tactics, determinism and difficulty ordering passed');
