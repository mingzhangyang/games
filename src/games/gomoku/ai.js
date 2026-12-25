/**
 * 五子棋 AI —— 纯函数，无 DOM、无全局状态，离线可测（tests/verify-gomoku-ai.mjs）。
 *
 *  - easy / medium：单步启发式（攻防棋形打分），easy 会漏防、会随手下
 *  - hard：五连窗口评估 + 增量更新 + α-β 剪枝
 *
 * 旧的 hard 用「候选点按扫描顺序取前 8 个」代表对手应手，等于只看棋盘左上角的回应，
 * 实测 60 局输给 medium 40 局。现在每一层都按攻防价值排序后再截断。
 */

export const BOARD_SIZE = 15;
export const HUMAN = 1;
export const AI = 2;

const CELLS = BOARD_SIZE * BOARD_SIZE;
const DIRECTIONS = [[0, 1], [1, 0], [1, 1], [1, -1]];

/* ────────────────────────── 单步启发式（easy / medium） ────────────────────────── */

/** 落在 (r,c) 后，沿一个方向能连成的棋形价值（活四 > 冲四 > 活三 …） */
function evaluateLine(board, r, c, dr, dc, player) {
    let count = 0;
    let openEnds = 0;
    for (const sign of [1, -1]) {
        for (let i = 1; ; i++) {
            const cell = board[r + dr * i * sign]?.[c + dc * i * sign];
            if (cell === player) {
                count++;
                continue;
            }
            if (cell === 0) openEnds++;
            break;
        }
    }
    if (count >= 4) return 10000;                    // 成五
    if (count === 3 && openEnds === 2) return 1000;  // 活四
    if (count === 3 && openEnds === 1) return 200;   // 冲四
    if (count === 2 && openEnds === 2) return 100;   // 活三
    if (count === 2 && openEnds === 1) return 20;
    if (count === 1 && openEnds === 2) return 10;
    if (count === 1 && openEnds === 1) return 1;
    return 0;
}

export function evaluatePosition(board, r, c, player) {
    let score = 0;
    for (const [dr, dc] of DIRECTIONS) score += evaluateLine(board, r, c, dr, dc, player);
    return score;
}

/** 距离现有棋子 2 格以内的空点；空盘时只有天元 */
export function candidateMoves(board) {
    const near = new Set();
    let stones = 0;
    for (let r = 0; r < BOARD_SIZE; r++) {
        for (let c = 0; c < BOARD_SIZE; c++) {
            if (board[r][c] === 0) continue;
            stones++;
            for (let dr = -2; dr <= 2; dr++) {
                for (let dc = -2; dc <= 2; dc++) {
                    if (board[r + dr]?.[c + dc] === 0) near.add((r + dr) * BOARD_SIZE + c + dc);
                }
            }
        }
    }
    if (!stones) return [{ r: 7, c: 7 }];
    return [...near].map(cell => ({ r: Math.floor(cell / BOARD_SIZE), c: cell % BOARD_SIZE }));
}

function bestCell(board, player) {
    let best = { r: -1, c: -1, score: -1 };
    for (let r = 0; r < BOARD_SIZE; r++) {
        for (let c = 0; c < BOARD_SIZE; c++) {
            if (board[r][c] !== 0) continue;
            const score = evaluatePosition(board, r, c, player);
            if (score > best.score) best = { r, c, score };
        }
    }
    return best;
}

function heuristicMove(board, difficulty, rng) {
    const easy = difficulty === 'easy';
    const win = bestCell(board, AI);
    if (win.score >= 10000) return win;

    const block = bestCell(board, HUMAN);
    // 简单难度有 20% 的概率漏防
    if (block.score >= 10000 && !(easy && rng() < 0.2)) return block;

    if (easy && rng() < 0.3) {
        const near = candidateMoves(board);
        if (near.length) return near[Math.floor(rng() * near.length)];
    }

    const defenseWeight = easy ? 0.2 : 0.8;
    let bestScore = -1;
    let best = [];
    for (let r = 0; r < BOARD_SIZE; r++) {
        for (let c = 0; c < BOARD_SIZE; c++) {
            if (board[r][c] !== 0) continue;
            const score = evaluatePosition(board, r, c, AI)
                + evaluatePosition(board, r, c, HUMAN) * defenseWeight;
            if (score > bestScore) {
                bestScore = score;
                best = [{ r, c }];
            } else if (score === bestScore) {
                best.push({ r, c });
            }
        }
    }
    return best.length ? best[Math.floor(rng() * best.length)] : null;
}

/* ────────────────────────── 搜索（hard） ────────────────────────── */

// 所有「连续五格」窗口。一个窗口只要混进双方棋子就永远成不了五，价值归零；
// 每个格子最多属于 20 个窗口，所以落子 / 悔子只需增量更新这 20 个。
const WINDOWS = [];
const CELL_WINDOWS = Array.from({ length: CELLS }, () => []);
for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
        for (const [dr, dc] of DIRECTIONS) {
            const endR = r + dr * 4;
            const endC = c + dc * 4;
            if (endR >= BOARD_SIZE || endC < 0 || endC >= BOARD_SIZE) continue;
            const id = WINDOWS.length;
            WINDOWS.push(id);
            for (let i = 0; i < 5; i++) CELL_WINDOWS[(r + dr * i) * BOARD_SIZE + c + dc * i].push(id);
        }
    }
}

const WINDOW_VALUE = [0, 1, 14, 130, 1300, 0];   // 窗口内同色子数 → 局面价值
const ATTACK_VALUE = [1, 8, 60, 700, 100000];    // 在该窗口再落一子的价值（走法排序）
const WIN = 10000000;
const SEARCH_WIDTH = [12, 10, 8, 6];             // 每层保留的候选数；层数 = 搜索深度

class SearchBoard {
    constructor(board) {
        this.cells = new Int8Array(CELLS);
        this.counts = [null, new Uint8Array(WINDOWS.length), new Uint8Array(WINDOWS.length)];
        this.value = [0, 0, 0];
        this.fours = [0, 0, 0];   // 只差一子成五的窗口数
        this.near = new Uint8Array(CELLS);
        for (let r = 0; r < BOARD_SIZE; r++) {
            for (let c = 0; c < BOARD_SIZE; c++) {
                if (board[r][c]) this.play(r * BOARD_SIZE + c, board[r][c]);
            }
        }
    }

    /** 返回这一手是否成五 */
    play(cell, player) {
        this.cells[cell] = player;
        this.touchNear(cell, 1);
        return this.update(cell, player, 1);
    }

    undo(cell) {
        const player = this.cells[cell];
        this.cells[cell] = 0;
        this.touchNear(cell, -1);
        this.update(cell, player, -1);
    }

    update(cell, player, delta) {
        const other = 3 - player;
        const mine = this.counts[player];
        const theirs = this.counts[other];
        let five = false;
        for (const w of CELL_WINDOWS[cell]) {
            const before = mine[w];
            const after = before + delta;
            mine[w] = after;
            if (theirs[w] === 0) {
                this.value[player] += WINDOW_VALUE[after] - WINDOW_VALUE[before];
                this.fours[player] += (after === 4) - (before === 4);
                if (after === 5) five = true;
            } else if (delta > 0 ? before === 0 : after === 0) {
                // 己方第一子进入（或最后一子离开）对方独占的窗口：堵死 / 归还它的价值
                this.value[other] -= delta * WINDOW_VALUE[theirs[w]];
                if (theirs[w] === 4) this.fours[other] -= delta;
            }
        }
        return five;
    }

    touchNear(cell, delta) {
        const r = Math.floor(cell / BOARD_SIZE);
        const c = cell % BOARD_SIZE;
        for (let y = Math.max(0, r - 2); y <= Math.min(BOARD_SIZE - 1, r + 2); y++) {
            for (let x = Math.max(0, c - 2); x <= Math.min(BOARD_SIZE - 1, c + 2); x++) {
                this.near[y * BOARD_SIZE + x] += delta;
            }
        }
    }

    /** 按攻防价值排序的候选点；进攻略优先于防守 */
    ordered(player, width) {
        const mine = this.counts[player];
        const theirs = this.counts[3 - player];
        const moves = [];
        for (let cell = 0; cell < CELLS; cell++) {
            if (this.cells[cell] || !this.near[cell]) continue;
            let score = 0;
            for (const w of CELL_WINDOWS[cell]) {
                if (theirs[w] === 0) score += ATTACK_VALUE[mine[w]] * 1.1;
                if (mine[w] === 0) score += ATTACK_VALUE[theirs[w]];
            }
            moves.push({ cell, score });
        }
        moves.sort((a, b) => b.score - a.score || a.cell - b.cell);
        return moves.slice(0, width);
    }
}

/** negamax：返回对 player（即将行棋方）而言的分值 */
function search(state, player, ply, alpha, beta) {
    const other = 3 - player;
    if (state.fours[player] > 0) return WIN - ply;      // 己方下一手成五
    if (ply >= SEARCH_WIDTH.length) {
        // 先手权值一点余量：轮到谁走，谁的棋形就更有用
        return state.value[player] * 1.15 - state.value[other];
    }
    let best = -Infinity;
    for (const { cell } of state.ordered(player, SEARCH_WIDTH[ply])) {
        state.play(cell, player);
        const score = -search(state, other, ply + 1, -beta, -alpha);
        state.undo(cell);
        if (score > best) best = score;
        if (best > alpha) alpha = best;
        if (alpha >= beta) break;
    }
    return best === -Infinity ? 0 : best;               // 无处可落 = 和棋
}

function searchMove(board) {
    const state = new SearchBoard(board);
    const root = state.cells.some(Boolean)
        ? state.ordered(AI, SEARCH_WIDTH[0])
        : [{ cell: 7 * BOARD_SIZE + 7 }];
    let best = null;
    let alpha = -Infinity;
    for (const { cell } of root) {
        const five = state.play(cell, AI);
        const score = five ? WIN : -search(state, HUMAN, 1, -Infinity, -alpha);
        state.undo(cell);
        if (!best || score > alpha) {
            best = cell;
            alpha = score;
        }
        if (five) break;
    }
    return best === null ? null : { r: Math.floor(best / BOARD_SIZE), c: best % BOARD_SIZE };
}

/**
 * 替 AI（白方 = 2）选一手。board 是 15×15 的二维数组，不会被修改。
 * 棋盘下满时返回 null。
 */
export function chooseMove(board, difficulty = 'medium', rng = Math.random) {
    const move = difficulty === 'hard' ? searchMove(board) : heuristicMove(board, difficulty, rng);
    // hard 的候选只取棋子周围两格；极端情况下（周围全满）退回启发式扫全盘
    const picked = move || heuristicMove(board, 'medium', rng);
    return picked ? { r: picked.r, c: picked.c } : null;
}
