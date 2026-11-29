/**
 * AI 对手 —— 只做一件事：在给定棋盘上挑一个走法。
 *
 * 评估量：
 * ① 静态几何距离场（DIST_TO_TIP，以营尖为源）：这一步把棋子往对面营尖推进了几格。
 *    用营尖而不是整个阵营做源，是为了让「先填深处、最后填营口」有正收益 —— 否则 AI 会
 *    先占住营口，把剩下的棋子永久堵在外面（自对弈卡在 7/10）。
 * ② 连跳的额外奖励（一次行棋多跳几格更划算）、进营加分、已到位的棋子挪出去重罚、
 *    开局先腾空自家营。
 * ③ 反振荡记忆（history）：最近几手走过的「起点→落点」降权。没有它，僵持局面里
 *    AI 会在两枚棋子之间来回挪，一整局都在 4/10 附近打转。
 * 三档难度只改变「在候选里怎么挑」：简单档带噪声并偶尔随一手；中等档在前 8 名里带
 * 小噪声地挑；困难档对前 10 名各看一手对手的最佳回应（浅层极小化）。
 */
import { CAMP_OF, DIST_TO_TIP, HOLE_COUNT, OPPOSITE } from './board.js';
import { allMoves } from './rules.js';

/** 反振荡降权：比任何一手正常收益都重，但只在仍有别的走法时起作用。 */
const REPEAT_PENALTY = 120;
/** 困难档的防守权重；再高就会为了堵对手而自己原地不动（自对弈 600 手不终局）。 */
const DEFENSE = 0.2;

export function moveSignature(move) {
    return move.from * HOLE_COUNT + move.to;
}

function scoreMove(move, { dist, homeCamp, target }) {
    const fromCamp = CAMP_OF[move.from];
    const toCamp = CAMP_OF[move.to];
    const gain = dist[move.from] - dist[move.to];
    let score = gain * 12 + Math.max(0, gain) * Math.max(0, move.hops - 1) * 4;
    if (toCamp === target) score += 16;
    if (fromCamp === target && toCamp !== target) score -= 46; // 已经到位的棋子不该再挪出去
    if (fromCamp === homeCamp && toCamp !== homeCamp) score += 7; // 开局先把自己的营腾空
    return score;
}

function bestScore(board, player, homeCamp) {
    const target = OPPOSITE[homeCamp];
    const dist = DIST_TO_TIP[target];
    let best = 0;
    for (const move of allMoves(board, player)) {
        best = Math.max(best, scoreMove(move, { dist, homeCamp, target }));
    }
    return best;
}

function applied(board, move, player) {
    const next = board.slice();
    next[move.from] = 0;
    next[move.to] = player;
    return next;
}

/** 阵营里离营最远的棋子先动，给随机选点一个稳定的偏好。 */
function evacuationBonus(move, homeCamp) {
    return CAMP_OF[move.from] === homeCamp ? 3 : 0;
}

export function chooseMove(board, player, homeCamp, level = 'medium', random = Math.random, history = []) {
    const home = homeCamp || (player === 1 ? 'S' : 'N');
    const target = OPPOSITE[home];
    const dist = DIST_TO_TIP[target];
    const moves = allMoves(board, player);
    if (!moves.length) return null;

    const recent = new Set(history.slice(-10));
    const scored = moves
        .map(move => {
            const score = scoreMove(move, { dist, homeCamp: home, target });
            return { move, score, value: score - (recent.has(moveSignature(move)) ? REPEAT_PENALTY : 0) };
        })
        .sort((a, b) => b.value - a.value);

    if (level === 'easy') {
        // 在靠前的候选里带噪声地挑，偶尔随一手，避免每次都走同一条固定路线。
        const pool = scored.slice(0, Math.max(3, Math.ceil(scored.length * 0.45)));
        if (random() < 0.1) return scored[Math.floor(random() * scored.length)].move;
        let pick = pool[0];
        for (const candidate of pool) {
            if (candidate.value + random() * 16 > pick.value + random() * 6) pick = candidate;
        }
        return pick.move;
    }

    if (level === 'medium') {
        let pick = scored[0];
        let bestValue = -Infinity;
        for (const candidate of scored.slice(0, 8)) {
            const value = candidate.value + random() * 6 + evacuationBonus(candidate.move, home);
            if (value > bestValue) { bestValue = value; pick = candidate; }
        }
        return pick.move;
    }

    // 困难：前 10 个候选各走一步，再看对手能立刻拿到多少推进。
    const opponent = 3 - player;
    const opponentHome = OPPOSITE[home];
    let best = null;
    let bestValue = -Infinity;
    for (const candidate of scored.slice(0, 10)) {
        const reply = bestScore(applied(board, candidate.move, player), opponent, opponentHome);
        const value = candidate.value - reply * DEFENSE + evacuationBonus(candidate.move, home) * 0.5 + random() * 3;
        if (value > bestValue) { bestValue = value; best = candidate.move; }
    }
    // 找不到任何正收益时仍要动：选最不坏的那手，避免原地卡死。
    return best || scored[scored.length - 1].move;
}
