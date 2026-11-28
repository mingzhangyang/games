// 中国跳棋模型校验：棋盘几何 / 规则 / 胜负 / AI 收敛。
// 用法：node tests/verify-chinese-checkers.mjs
//
// 这里守的三件事实都曾经出过问题：
//   ① 连跳落点必须按「起点已空」的棋盘算，否则会凭空多出跳不回去的落点；
//   ② AI 必须先填营的深处、最后填营口 —— 先占营口会把尖角永久堵死（自对弈卡在 7/10）；
//   ③ AI 还需要反振荡记忆，否则僵持时在两枚棋子之间来回挪，一局永远不终局（卡在 4/10）。
// 所以除了静态断言，最后一项是让三档 AI 各跑完整自对弈，必须在有限手数内真的有一方赢。
import assert from 'node:assert/strict';
import {
    ADJACENT, BOARD_H, BOARD_W, CAMPS, CAMP_OF, CAMPS_HOLES, CAMP_SIZE, CAMP_TIPS, CAMP_TIPS as TIPS,
    DIST_TO_TIP, HOLES, HOLE_COUNT, OPPOSITE, ROW_COUNTS, ROW_Y, STAR_POINTS, countInCamp,
} from '../src/games/chinese-checkers/model/board.js';
import {
    EMPTY, allMoves, hasMove, hasWon, jumpTargets, moveOptions, progressInCamp, stepTargets, targetCampOf,
} from '../src/games/chinese-checkers/model/rules.js';
import { chooseMove, moveSignature } from '../src/games/chinese-checkers/model/ai.js';

let passes = 0;
const fails = [];
function group(name, fn) {
    try {
        fn();
        passes++;
        console.log('  ✓ ' + name);
    } catch (error) {
        fails.push(`${name} —— ${error.message}`);
        console.log('  ✗ ' + name + '  (' + error.message + ')');
    }
}
const mulberry32 = seed => () => {
    seed |= 0; seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const emptyBoard = () => new Uint8Array(HOLE_COUNT);
const startBoard = () => {
    const board = emptyBoard();
    for (const i of CAMPS_HOLES.S) board[i] = 1;
    for (const i of CAMPS_HOLES.N) board[i] = 2;
    return board;
};

/** 参考实现：起跳后起点已空，之后每一步都要跨过一枚棋子（敌我皆可）落到空孔。 */
function referenceJumps(board, from) {
    const occupied = board.slice();
    occupied[from] = EMPTY;
    const found = new Map();
    const seen = new Set([from]);
    const queue = [[from, []]];
    for (let head = 0; head < queue.length; head++) {
        const [at, path] = queue[head];
        for (let d = 0; d < 6; d++) {
            const over = ADJACENT[at][d];
            if (over < 0 || occupied[over] === EMPTY) continue;
            const land = ADJACENT[over][d];
            if (land < 0 || occupied[land] !== EMPTY || seen.has(land)) continue;
            seen.add(land);
            const next = path.concat(land);
            found.set(land, next);
            queue.push([land, next]);
        }
    }
    return found;
}

console.log('中国跳棋 · 模型校验');

group('棋盘：121 孔，17 行长度与断点一致', () => {
    assert.equal(ROW_COUNTS.length, 17);
    assert.deepEqual(ROW_COUNTS, [1, 2, 3, 4, 13, 12, 11, 10, 9, 10, 11, 12, 13, 4, 3, 2, 1]);
    assert.equal(HOLE_COUNT, 121);
    assert.equal(HOLES.length, 121);
    assert.equal(Math.round(BOARD_H * 100) / 100, Math.round((16 * ROW_Y + 1) * 100) / 100);
    assert.equal(BOARD_W, 13);
});

group('棋盘：每行居中、坐标单调、归一化在 0..1', () => {
    let index = 0;
    for (let r = 0; r < ROW_COUNTS.length; r++) {
        const row = HOLES.slice(index, index + ROW_COUNTS[r]);
        index += ROW_COUNTS[r];
        assert.deepEqual(row.map(hole => hole.r), row.map(() => r));
        assert.equal(row.reduce((sum, hole) => sum + hole.x2, 0), 0, `第 ${r} 行没居中`);
        for (let k = 1; k < row.length; k++) assert.equal(row[k].x2 - row[k - 1].x2, 2, `第 ${r} 行孔距不是 2`);
        for (const hole of row) {
            assert.equal(hole.x, hole.x2 / 2);
            assert.equal(hole.y, r * ROW_Y);
            assert.ok(hole.nx > 0 && hole.nx < 1, 'nx 越界');
            assert.ok(hole.ny > 0 && hole.ny < 1, 'ny 越界');
        }
    }
});

group('棋盘：相邻关系对称、几何一致、全盘连通', () => {
    let edges = 0;
    for (let i = 0; i < HOLE_COUNT; i++) {
        assert.equal(ADJACENT[i].length, 6);
        assert.ok(!ADJACENT[i].includes(i), '自己不能当自己的邻居');
        for (const j of ADJACENT[i]) {
            if (j < 0) continue;
            edges++;
            assert.ok(ADJACENT[j].includes(i), `相邻不对称 ${i} → ${j}`);
            const a = HOLES[i];
            const b = HOLES[j];
            if (a.r === b.r) assert.equal(Math.abs(a.x2 - b.x2), 2, '同行相邻应差 2');
            else {
                assert.equal(Math.abs(a.r - b.r), 1, '跨行相邻只能差一行');
                assert.equal(Math.abs(a.x2 - b.x2), 1, '跨行相邻应差 1');
            }
        }
    }
    const degrees = ADJACENT.map(list => list.filter(j => j >= 0).length);
    const histogram = degrees.reduce((acc, d) => ({ ...acc, [d]: (acc[d] || 0) + 1 }), {});
    // 六角格全盘 121 孔：6 个星尖各 2 个邻居，36 个边孔 4 个，6 个凹口 5 个，73 个内孔 6 个
    assert.deepEqual(histogram, { 2: 6, 4: 36, 5: 6, 6: 73 });
    assert.equal(edges / 2, 312, '六角格 121 孔的无向边数应为 312');
    const seen = new Set([0]);
    const queue = [0];
    for (let head = 0; head < queue.length; head++) {
        for (const j of ADJACENT[queue[head]]) {
            if (j < 0 || seen.has(j)) continue;
            seen.add(j);
            queue.push(j);
        }
    }
    assert.equal(seen.size, HOLE_COUNT, '有孔走不到');
});

group('棋盘：六阵营各 10 孔、互不重叠、几何上两两对称', () => {
    assert.equal(CAMPS.length, 6);
    const all = new Set();
    for (const camp of CAMPS) {
        const holes = CAMPS_HOLES[camp];
        assert.equal(holes.length, CAMP_SIZE, `${camp} 不是 10 孔`);
        for (const i of holes) {
            assert.ok(!all.has(i), `${i} 同时属于两个阵营`);
            all.add(i);
            assert.equal(CAMP_OF[i], camp);
        }
        assert.equal(OPPOSITE[OPPOSITE[camp]], camp);
        assert.notEqual(OPPOSITE[camp], camp);
    }
    assert.equal(all.size, 60);
    const center = HOLES.reduce((acc, hole) => [acc[0] + hole.x, acc[1] + hole.y], [0, 0]).map(v => v / HOLE_COUNT);
    assert.ok(Math.abs(center[0]) < 1e-9, '盘面应当左右对称');
    for (const camp of CAMPS) {
        const centroid = holes => holes.reduce((acc, i) => [acc[0] + HOLES[i].x / holes.length, acc[1] + HOLES[i].y / holes.length], [0, 0]);
        const a = centroid(CAMPS_HOLES[camp]);
        const b = centroid(CAMPS_HOLES[OPPOSITE[camp]]);
        assert.ok(Math.abs(a[0] + b[0]) < 1e-9, `${camp} 与对面不是左右镜像`);
        assert.ok(Math.abs((a[1] - center[1]) + (b[1] - center[1])) < 1e-9, `${camp} 与对面不是上下镜像`);
    }
    assert.equal(targetCampOf('S'), 'N');
    assert.equal(targetCampOf('N'), 'S');
});

group('棋盘：营尖取的是离盘心最远的那一孔，距离场以它为零点', () => {
    const centerY = HOLES.reduce((sum, hole) => sum + hole.y, 0) / HOLE_COUNT;
    for (const camp of CAMPS) {
        const tip = CAMP_TIPS[camp];
        const dist = i => HOLES[i].x ** 2 + (HOLES[i].y - centerY) ** 2;
        for (const i of CAMPS_HOLES[camp]) assert.ok(dist(tip) >= dist(i) - 1e-9, `${camp} 的营尖不是最外孔`);
        const field = DIST_TO_TIP[camp];
        assert.equal(field[tip], 0);
        assert.equal(field.filter(v => v >= 0).length, HOLE_COUNT, `${camp} 的距离场没覆盖全盘`);
        // 营内的孔按「离营尖的步数」严格分层：营口一定比营尖远
        const byDepth = new Map();
        for (const i of CAMPS_HOLES[camp]) byDepth.set(field[i], (byDepth.get(field[i]) || 0) + 1);
        assert.ok(byDepth.get(0) >= 1);
        const depths = [...byDepth.keys()].sort((a, b) => a - b);
        assert.ok(depths.length >= 3, `${camp} 营内层次太少`);
        for (let k = 1; k < depths.length; k++) assert.equal(depths[k] - depths[k - 1], 1, '营内层次应连续');
    }
    assert.equal(new Set(CAMPS.map(camp => CAMP_TIPS[camp])).size, 6, '六营的营尖应是六个不同的孔');
    assert.equal(new Set(CAMPS.map(camp => TIPS[camp])).size, 6);
});

group('星形轮廓：12 个顶点、围在 viewBox 内、左右上下对称', () => {
    const points = STAR_POINTS.split(' ').map(pair => pair.split(',').map(Number));
    assert.equal(points.length, 12);
    const xs = points.map(p => p[0]);
    const ys = points.map(p => p[1]);
    for (const x of xs) assert.ok(x >= 0 && x <= BOARD_W, '顶点超出画布宽度');
    for (const y of ys) assert.ok(y >= 0 && y <= BOARD_H, '顶点超出画布高度');
    assert.equal(Math.min(...xs), 0.5, '星形左右各留半格');
    assert.equal(Math.max(...xs), BOARD_W - 0.5, '星形左右各留半格');
    for (const [x, y] of points) assert.ok(points.some(([px, py]) => Math.abs(px - (BOARD_W - x)) < 1e-6 && Math.abs(py - y) < 1e-6), '星形左右不对称');
});

group('规则：一步只能走到相邻空孔', () => {
    const board = startBoard();
    for (let i = 0; i < HOLE_COUNT; i++) {
        const steps = stepTargets(board, i);
        for (const to of steps) {
            assert.ok(ADJACENT[i].includes(to), '一步落点必须是相邻孔');
            assert.equal(board[to], EMPTY, '一步落点必须是空孔');
        }
        assert.equal(steps.length, ADJACENT[i].filter(j => j >= 0 && board[j] === EMPTY).length);
    }
});

group('规则：连跳与参考实现逐盘一致（含起点已空的前提）', () => {
    const random = mulberry32(20261128);
    const boards = [startBoard(), emptyBoard()];
    for (let k = 0; k < 200; k++) {
        const board = emptyBoard();
        const density = 0.2 + random() * 0.55;
        for (let i = 0; i < HOLE_COUNT; i++) board[i] = random() < density ? 1 + Math.floor(random() * 2) : EMPTY;
        boards.push(board);
    }
    let compared = 0;
    for (const board of boards) {
        for (let from = 0; from < HOLE_COUNT; from++) {
            const mine = jumpTargets(board, from);
            const reference = referenceJumps(board, from);
            assert.deepEqual([...mine.keys()].sort((a, b) => a - b), [...reference.keys()].sort((a, b) => a - b), `落点集合不一致 from=${from}`);
            for (const [to, path] of mine) {
                assert.equal(path[path.length - 1], to);
                assert.ok(!path.includes(from), '连跳不能踩回起点');
                assert.equal(new Set(path).size, path.length, '连跳不能重复落脚');
                const occupied = board.slice();
                occupied[from] = EMPTY;
                let at = from;
                for (const land of path) {
                    const near = ADJACENT[at].filter(j => j >= 0 && occupied[j] !== EMPTY);
                    assert.ok(near.length > 0, `第 ${at}→${land} 跳之前没有可跨的棋子`);
                    const straight = near.some(over => ADJACENT[over].includes(land));
                    assert.ok(straight, `${at}→${land} 不是一条直线上的跳`);
                    assert.equal(occupied[land], EMPTY, '落点必须空');
                    occupied[land] = 1;
                    occupied[at] = EMPTY;
                    at = land;
                }
                compared++;
            }
        }
    }
    assert.ok(compared > 2000, `样本太少（${compared}）`);
});

group('规则：能跨自己的棋子，也能借连跳一次走很远', () => {
    const board = emptyBoard();
    const row = HOLES.filter(hole => hole.r === 4).map(hole => hole.i);
    // 第 4 行：隔一枚摆一枚己方棋子（0,1,3,5,7,9），后面全空 —— 从第 0 列应当能一路跳到第 10 列
    for (const column of [0, 1, 3, 5, 7, 9]) board[row[column]] = 1;
    const from = row[0];
    const jumps = jumpTargets(board, from);
    assert.deepEqual([...jumps.keys()].sort((a, b) => a - b), [2, 4, 6, 8, 10].map(column => row[column]), '跨自己人的连跳落点不对');
    assert.equal(jumps.get(row[10]).length, 5, '连跳路径应当是 5 跳');
    assert.ok(!jumps.has(row[1]), '落点被占（自己人）时不能跳');
    // 换成一排紧挨着的棋子，第一枚就无处可跳
    const packed = emptyBoard();
    for (const column of [0, 1, 2]) packed[row[column]] = 1;
    assert.equal(jumpTargets(packed, row[0]).size, 0, '落点被占时不该有连跳');
});

group('规则：连跳落点集合 = moveOptions.jumps，allMoves 只含合法走法', () => {
    const random = mulberry32(77);
    for (let k = 0; k < 30; k++) {
        const test = emptyBoard();
        for (let i = 0; i < HOLE_COUNT; i++) test[i] = random() < 0.42 ? 1 + Math.floor(random() * 2) : EMPTY;
        for (let player = 1; player <= 2; player++) {
            const moves = allMoves(test, player);
            const seen = new Set();
            for (const move of moves) {
                assert.equal(test[move.from], player);
                assert.equal(test[move.to], EMPTY);
                assert.equal(move.path[move.path.length - 1], move.to);
                assert.equal(move.hops, move.path.length);
                assert.ok(!seen.has(`${move.from}:${move.to}`), '同一落点只应出现一次');
                seen.add(`${move.from}:${move.to}`);
                if (move.jump) assert.ok(jumpTargets(test, move.from).has(move.to));
                else assert.ok(stepTargets(test, move.from).includes(move.to));
            }
            for (let from = 0; from < HOLE_COUNT; from++) {
                if (test[from] !== player) continue;
                const options = moveOptions(test, from);
                assert.deepEqual([...options.jumps.keys()].sort((a, b) => a - b), [...jumpTargets(test, from).keys()].sort((a, b) => a - b));
            }
            assert.equal(hasMove(test, player), moves.length > 0);
        }
    }
});

group('胜负：十枚棋子全进对面营才算赢', () => {
    const board = startBoard();
    assert.equal(hasWon(board, 1, 'N'), false);
    assert.equal(countInCamp(board, 'S', 1), 10);
    assert.equal(progressInCamp(board, 'S', 1), 0);
    const target = CAMPS_HOLES.N;
    for (const i of target) board[i] = 1;
    assert.equal(hasWon(board, 1, 'N'), true);
    assert.equal(progressInCamp(board, 'S', 1), 10);
    board[target[0]] = EMPTY;
    assert.equal(hasWon(board, 1, 'N'), false, '缺一枚就不算赢');
    // 把自家营填满不算赢
    const own = startBoard();
    assert.equal(hasWon(own, 1, 'S'), true, 'S 营满员时按 S 为目标应判赢');
    assert.equal(hasWon(own, 1, 'N'), false);
    // 对面营里混进对手的棋子，也不影响自己的达标判定
    const mixed = emptyBoard();
    for (const i of target) mixed[i] = 1;
    mixed[target[0]] = 2;
    assert.equal(hasWon(mixed, 1, 'N'), false);
});

group('AI：三档都只给合法走法（240 个局面）', () => {
    const random = mulberry32(4242);
    for (let k = 0; k < 80; k++) {
        const board = emptyBoard();
        for (let i = 0; i < HOLE_COUNT; i++) board[i] = random() < 0.36 ? 1 + Math.floor(random() * 2) : EMPTY;
        for (const player of [1, 2]) {
            const home = player === 1 ? 'S' : 'N';
            const legal = new Set(allMoves(board, player).map(move => `${move.from}:${move.to}`));
            for (const level of ['easy', 'medium', 'hard']) {
                const move = chooseMove(board, player, home, level, random, []);
                if (!legal.size) { assert.equal(move, null); continue; }
                assert.ok(move, `${level} 没给走法`);
                assert.ok(legal.has(`${move.from}:${move.to}`), `${level} 给了非法走法 ${move.from}→${move.to}`);
                assert.ok(move.path.length >= 1 && move.path.at(-1) === move.to);
            }
        }
    }
});

group('AI：反振荡记忆让重复走法降权', () => {
    const board = startBoard();
    const first = chooseMove(board, 1, 'S', 'hard', mulberry32(9), []);
    assert.ok(first);
    const history = [moveSignature(first)];
    const again = chooseMove(board, 1, 'S', 'hard', mulberry32(9), history);
    assert.ok(again);
    const alternatives = allMoves(board, 1).length;
    if (alternatives > 1) assert.notEqual(`${again.from}:${again.to}`, `${first.from}:${first.to}`, '刚走过的那手应当被降权');
});

group('AI：自对弈必须真的终局（三档各 4 局，700 手上限）', () => {
    for (const level of ['easy', 'medium', 'hard']) {
        for (let game = 0; game < 4; game++) {
            const random = mulberry32(1000 + game * 31 + level.length);
            const board = startBoard();
            const recent = { 1: [], 2: [] };
            let turn = 1;
            let plies = 0;
            let winner = 0;
            while (plies < 700) {
                const home = turn === 1 ? 'S' : 'N';
                const move = chooseMove(board, turn, home, level, random, recent[turn]);
                assert.ok(move, `${level} 第 ${plies} 手没有走法（棋子被堵死）`);
                recent[turn].push(moveSignature(move));
                if (recent[turn].length > 24) recent[turn].shift();
                board[move.from] = EMPTY;
                board[move.to] = turn;
                plies++;
                if (hasWon(board, turn, OPPOSITE[home])) { winner = turn; break; }
                turn = 3 - turn;
            }
            assert.ok(winner, `${level} 第 ${game + 1} 局 700 手仍未分胜负（AI 在原地打转）`);
            assert.ok(plies > 40, `${level} 只用了 ${plies} 手就赢，规则可能漏判`);
        }
    }
});

console.log(`\n${fails.length ? '✗' : '✓'} 通过 ${passes} 组，失败 ${fails.length} 组`);
for (const fail of fails) console.log('  ✗ ' + fail);
process.exit(fails.length ? 1 : 0);
