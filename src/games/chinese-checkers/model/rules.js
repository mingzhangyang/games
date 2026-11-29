/**
 * 中国跳棋规则 —— 纯函数，不碰 DOM、不读 storage。
 *
 * 走法：一步走到相邻空孔，或跨过紧邻的一枚棋子（敌我皆可）落到其正后方空孔，
 * 连跳在同一次行棋里可以一直走下去，也可以在任意落点停下。
 * 胜负：己方 10 枚棋子全部进入对面阵营。
 */
import { ADJACENT, CAMPS_HOLES, CAMP_OF, HOLE_COUNT, OPPOSITE, countInCamp } from './board.js';

export const EMPTY = 0;

/** 一步可走的相邻空孔。 */
export function stepTargets(board, from) {
    const out = [];
    for (const to of ADJACENT[from]) {
        if (to >= 0 && board[to] === EMPTY) out.push(to);
    }
    return out;
}

/**
 * 所有连跳落点（BFS）。返回 Map<to, path>，path 是依次落脚的孔，不含起点。
 * 跳过的那枚棋子可以是任意一方；落点必须是空孔。
 *
 * 起点在起跳时已经空了（棋子离开了那儿），所以「跨回自己刚离开的孔」不算合法连跳 ——
 * 不把起点当空孔，BFS 就会凭空多出几手跳不回去的落点，AI 会沿着这条假路径滑到远处。
 */
export function jumpTargets(board, from) {
    const paths = new Map();
    const occupied = index => index !== from && board[index] !== EMPTY;
    const empty = index => index === from || board[index] === EMPTY;
    const queue = [from];
    const seen = new Set([from]);
    const parent = new Map();
    for (let head = 0; head < queue.length; head++) {
        const at = queue[head];
        const dirs = ADJACENT[at];
        for (let d = 0; d < dirs.length; d++) {
            const over = dirs[d];
            if (over < 0 || !occupied(over)) continue;
            const land = ADJACENT[over][d];
            if (land < 0 || !empty(land) || seen.has(land)) continue;
            seen.add(land);
            parent.set(land, at);
            queue.push(land);
            const path = [land];
            let cursor = at;
            while (cursor !== from) {
                path.push(cursor);
                cursor = parent.get(cursor);
            }
            paths.set(land, path.reverse());
        }
    }
    return paths;
}

/** 选中一枚棋子时的全部落点。 */
export function moveOptions(board, from) {
    return { steps: stepTargets(board, from), jumps: jumpTargets(board, from) };
}

/** 该玩家是否还有任何合法行棋（理论上只有满盘死锁才会 false）。 */
export function hasMove(board, player) {
    for (let i = 0; i < HOLE_COUNT; i++) {
        if (board[i] !== player) continue;
        if (stepTargets(board, i).length) return true;
        if (jumpTargets(board, i).size) return true;
    }
    return false;
}

export function hasWon(board, player, targetCamp) {
    return countInCamp(board, targetCamp, player) === CAMPS_HOLES[targetCamp].length;
}

/** 玩家从自身阵营出发要填满的对面阵营。 */
export function targetCampOf(homeCamp) {
    return OPPOSITE[homeCamp];
}

export function campAt(hole) {
    return CAMP_OF[hole];
}

/** 玩家的“到位”进度（0..10），用于 HUD 与结算文案。 */
export function progressInCamp(board, homeCamp, player) {
    return countInCamp(board, OPPOSITE[homeCamp], player);
}

/**
 * 逐个候选走法（AI 与提示共用）：{ from, to, path, hops }。
 * 连跳只保留每个落点最长的路径；一步走法与连跳分开标记。
 */
export function allMoves(board, player) {
    const moves = [];
    for (let from = 0; from < HOLE_COUNT; from++) {
        if (board[from] !== player) continue;
        for (const to of stepTargets(board, from)) {
            moves.push({ from, to, path: [to], hops: 1, jump: false });
        }
        for (const [to, path] of jumpTargets(board, from)) {
            moves.push({ from, to, path, hops: path.length, jump: true });
        }
    }
    return moves;
}
