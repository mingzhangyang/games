/**
 * 中国跳棋对局状态机 —— 只负责「棋盘 + 回合 + DOM」，规则与 AI 在 model/ 里。
 *
 * 交互：点自己的棋子选中 → 点高亮落点。
 *   一步走法立刻结束回合；连跳可以在任意落点收手（按「结束回合」，或再点一次刚落的棋子）。
 * 回合结束后统一结算胜负、写入本地战绩，并由 index.js 决定是否提交排行榜。
 */
import { ICONS } from '../../platform/icons.js';
import { createSfxEngine } from '../../platform/game-sfx.js';
import { copyResultText } from '../../platform/result-clipboard.js';
import { track } from '../../platform/analytics.js';
import { bindContextualRestart } from '../../platform/contextual-restart.js';
import {
    BOARD_H, BOARD_W, CAMPS_HOLES, HOLES, HOLE_COUNT, OPPOSITE, STAR_POINTS,
} from './model/board.js';
import { jumpTargets, progressInCamp, stepTargets } from './model/rules.js';
import { chooseMove, moveSignature } from './model/ai.js';
import { LEVELS, loadPrefs, loadRecords, recordResult, savePrefs } from './storage.js';

const HUMAN = 1;
const AI = 2;
const HUMAN_CAMP = 'S';
const AI_CAMP = 'N';
const COLOR_CLASS = { 1: 'ck-piece--red', 2: 'ck-piece--blue' };
const HOP_MS = { human: 165, ai: 140 };

const engine = createSfxEngine();
const Sfx = {
    step() {
        engine.tone({ freq: 360, slideTo: 300, type: 'sine', dur: 0.08, vol: 0.16 });
    },
    jump(index) {
        engine.tone({ freq: 520 + index * 55, slideTo: 620 + index * 55, type: 'triangle', dur: 0.09, vol: 0.13 });
    },
    win() {
        [523, 659, 784, 1046].forEach((freq, i) => {
            engine.tone({ freq, type: 'triangle', dur: 0.17, vol: 0.14, delay: i * 0.1 });
        });
    },
    lose() {
        engine.tone({ freq: 380, slideTo: 120, type: 'sawtooth', dur: 0.5, vol: 0.13 });
    },
    click() {
        engine.tone({ freq: 620, type: 'square', dur: 0.045, vol: 0.05 });
    },
};

const emptyBoard = () => new Int8Array(HOLE_COUNT);

export class CheckersGame {
    constructor({ getText, onResult = () => {}, i18n = null } = {}) {
        this.getText = getText || (() => ({}));
        this.onResult = onResult;
        this.i18n = i18n;

        this.state = 'menu'; this.contextualRestart?.sync();
        this.mode = 'ai';
        this.level = 'medium';
        this.turn = HUMAN;
        this.board = emptyBoard();
        this.moves = [0, 0, 0];
        this.selected = -1;
        this.chain = null;
        this.currentOptions = null;
        this.busy = false;
        this.paused = false;
        this.aiTimer = 0;
        this.toastTimer = 0;
        this.timers = [];
        this.undoStack = [];
        this.streak = 0;
        this.lastResult = null;
        this.pieceEls = new Map();
        // AI 最近走过的「起点→落点」，喂给反振荡记忆（见 model/ai.js）
        this.recent = { [HUMAN]: [], [AI]: [] };

        this.el = {};
        this.collect();
        this.buildBoard();
        this.drawStars();
        this.renderActionLabels();

        const prefs = loadPrefs();
        this.mode = prefs.mode;
        this.level = prefs.level;

        this.bind();
        this.showStart();
    }

    get text() {
        return this.getText() || {};
    }

    collect() {
        const ids = [
            'ck-board', 'ck-holes', 'ck-pieces', 'ck-moves', 'ck-home', 'ck-side-dot',
            'ck-turn', 'ck-actions', 'ck-undo', 'ck-end-turn', 'ck-toast', 'ck-live',
            'ck-start', 'ck-start-best', 'ck-play', 'ck-mode-ai', 'ck-mode-2p', 'ck-level-row',
            'ck-level-label',
            'ck-over', 'ck-over-title', 'ck-over-verdict', 'ck-over-score', 'ck-over-note',
            'ck-again', 'ck-menu', 'ck-copy', 'ck-side-records', 'ck-reset-btn',
        ];
        for (const id of ids) {
            const key = id.replace(/^ck-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
            this.el[key] = document.getElementById(id);
        }
    }

    /* ── 棋盘 DOM ── */

    buildBoard() {
        const holes = this.el.holes;
        if (!holes) return;
        holes.textContent = '';
        this.holeEls = new Array(HOLE_COUNT);
        const frag = document.createDocumentFragment();
        for (const hole of HOLES) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ck-hole';
            btn.dataset.hole = String(hole.i);
            btn.tabIndex = -1;
            btn.style.left = `${(hole.nx * 100).toFixed(4)}%`;
            btn.style.top = `${(hole.ny * 100).toFixed(4)}%`;
            frag.appendChild(btn);
            this.holeEls[hole.i] = btn;
        }
        holes.appendChild(frag);
        this.setRoving(0);
        this.refreshAria();
    }

    drawStars() {
        const svg = this.el.board?.querySelector('.ck-star');
        if (!svg) return;
        svg.setAttribute('viewBox', `0 0 ${BOARD_W} ${BOARD_H}`);
        for (const polygon of svg.querySelectorAll('polygon')) {
            polygon.setAttribute('points', STAR_POINTS);
        }
    }

    placePiece(el, holeIndex) {
        const hole = HOLES[holeIndex];
        el.style.left = `${(hole.nx * 100).toFixed(4)}%`;
        el.style.top = `${(hole.ny * 100).toFixed(4)}%`;
    }

    drawPieces() {
        if (!this.el.pieces) return;
        this.el.pieces.textContent = '';
        this.pieceEls.clear();
        const frag = document.createDocumentFragment();
        for (const hole of HOLES) {
            const side = this.board[hole.i];
            if (!side) continue;
            const el = document.createElement('span');
            el.className = `ck-piece ${COLOR_CLASS[side]}`;
            el.dataset.side = String(side);
            this.placePiece(el, hole.i);
            this.pieceEls.set(hole.i, el);
            frag.appendChild(el);
        }
        this.el.pieces.appendChild(frag);
    }

    /* ── 无障碍 ── */

    setRoving(holeIndex) {
        for (let i = 0; i < HOLE_COUNT; i++) {
            if (this.holeEls[i]) this.holeEls[i].tabIndex = i === holeIndex ? 0 : -1;
        }
    }

    holeLabel(holeIndex) {
        const t = this.text;
        const hole = HOLES[holeIndex];
        const side = this.board[holeIndex];
        const parts = [t.holeLabel.replace('{row}', hole.r + 1).replace('{col}', Math.round(hole.x + 7))];
        if (side === HUMAN) parts.push(this.mode === 'ai' ? t.yourMarble : t.redMarble);
        else if (side === AI) parts.push(this.mode === 'ai' ? t.aiMarble : t.blueMarble);
        else parts.push(t.emptyHole);
        if (hole.camp) parts.push(t.campNames[hole.camp]);
        if (holeIndex === this.selected) parts.push(t.selectedHole);
        return parts.join(', ');
    }

    refreshAria() {
        for (let i = 0; i < HOLE_COUNT; i++) {
            const btn = this.holeEls?.[i];
            if (btn) btn.setAttribute('aria-label', this.holeLabel(i));
        }
        if (this.el.board) this.el.board.setAttribute('aria-label', this.text.boardLabel);
    }

    announce(message) {
        if (this.el.live) this.el.live.textContent = message;
    }

    /* ── 语言 ── */

    applyLanguage() {
        this.i18n?.apply();
        this.renderActionLabels();
        this.refreshAria();
        this.renderRecords();
        this.syncPreferences();
        if (this.state === 'playing') this.renderTurn();
        else if (this.state === 'over' && this.lastResult) this.renderResult(this.lastResult);
        this.updateActions();
    }

    /** 图标 + 文案按钮一律走 ICONS（emoji 会把行盒撑高、基线抬高图标）。 */
    renderActionLabels() {
        const t = this.text;
        const paint = (el, icon, label) => {
            if (el) el.innerHTML = `${icon}<span class="ck-btn-text">${label}</span>`;
        };
        paint(this.el.play, ICONS.play, t.play);
        paint(this.el.again, ICONS.retry, t.again);
        paint(this.el.menu, ICONS.home, t.menu);
        paint(this.el.copy, ICONS.copy, t.copyResult);
    }

    /* ── 偏好 ── */

    syncPreferences() {
        for (const [key, mode] of [['modeAi', 'ai'], ['mode2p', '2p']]) {
            const btn = this.el[key];
            if (!btn) continue;
            btn.classList.toggle('is-active', this.mode === mode);
            btn.setAttribute('aria-pressed', String(this.mode === mode));
        }
        this.el.levelRow?.classList.toggle('hidden', this.mode !== 'ai');
        this.el.levelLabel?.classList.toggle('hidden', this.mode !== 'ai');
        for (const level of LEVELS) {
            const btn = this.el.levelRow?.querySelector(`[data-level="${level}"]`);
            if (!btn) continue;
            btn.classList.toggle('is-active', this.level === level);
            btn.setAttribute('aria-pressed', String(this.level === level));
        }
        const records = loadRecords();
        const entry = records[this.level];
        if (this.el.startBest) {
            const bits = [];
            if (entry.best) bits.push(`${this.text.bestMoves}: ${this.text.movesUsed.replace('{n}', entry.best)}`);
            if (records.streak) bits.push(`${this.text.streak}: ${records.streak}`);
            this.el.startBest.textContent = this.mode === 'ai' ? bits.join('   ·   ') : '';
        }
    }

    /* ── 开局 / 菜单 ── */

    showStart() {
        this.pauseOwnership?.invalidate();
        this.clearTimers();
        this.state = 'menu'; this.contextualRestart?.sync();
        this.busy = false;
        this.selected = -1;
        this.chain = null;
        // 菜单背后直接摆好开局阵型：空盘看起来像没加载完，也看不出这是什么棋
        this.board = emptyBoard();
        for (const i of CAMPS_HOLES[HUMAN_CAMP]) this.board[i] = HUMAN;
        for (const i of CAMPS_HOLES[AI_CAMP]) this.board[i] = AI;
        this.moves = [0, 0, 0];
        this.undoStack = [];
        this.lastResult = null;
        this.recent = { [HUMAN]: [], [AI]: [] };
        this.drawPieces();
        this.el.start?.classList.remove('hidden');
        this.el.over?.classList.add('hidden');
        this.el.actions?.classList.add('hidden');
        this.clearMarks();
        this.updateHud();
        this.renderTurn();
        this.renderRecords();
        this.syncPreferences();
    }

    startGame() {
        // 换了新的一局：抽屉/后台的旧暂停租约不能把这一局也当成「原来在跑的那一局」
        this.pauseOwnership?.invalidate();
        this.clearTimers();
        this.board = emptyBoard();
        for (const i of CAMPS_HOLES[HUMAN_CAMP]) this.board[i] = HUMAN;
        for (const i of CAMPS_HOLES[AI_CAMP]) this.board[i] = AI;
        this.moves = [0, 0, 0];
        this.undoStack = [];
        this.selected = -1;
        this.chain = null;
        this.currentOptions = null;
        this.busy = false;
        this.turn = HUMAN;
        this.state = 'playing'; this.contextualRestart?.sync();
        this.lastResult = null;
        this.recent = { [HUMAN]: [], [AI]: [] };
        this.el.start?.classList.add('hidden');
        this.el.over?.classList.add('hidden');
        this.drawPieces();
        this.setRoving(CAMPS_HOLES[HUMAN_CAMP][0]);
        this.refreshAria();
        this.updateHud();
        this.renderTurn();
        track('chinese-checkers', 'play');
        this.beginTurn();
    }

    beginTurn() {
        if (this.state !== 'playing') return;
        this.busy = false;
        this.selected = -1;
        this.chain = null;
        this.currentOptions = null;
        this.clearMarks();
        this.highlightOwn();
        this.updateHud();
        this.refreshAria();
        this.renderTurn();
        if (this.turn === AI && this.mode === 'ai') this.scheduleAi();
    }

    canHumanAct() {
        return this.mode === 'ai' ? this.turn === HUMAN : true;
    }

    pushUndo() {
        this.undoStack.push({
            board: this.board.slice(),
            moves: this.moves.slice(),
            turn: this.turn,
        });
        if (this.undoStack.length > 12) this.undoStack.shift();
    }

    /* ── 回合结束 ── */

    finishTurn() {
        if (this.state !== 'playing') return;
        const player = this.turn;
        this.moves[player] += 1;
        this.selected = -1;
        this.chain = null;
        this.currentOptions = null;
        this.busy = false;
        this.clearMarks();
        this.updateHud();
        if (this.hasWon(player)) {
            this.finishGame(player);
            return;
        }
        this.turn = player === HUMAN ? AI : HUMAN;
        this.beginTurn();
    }

    hasWon(player) {
        const camp = player === HUMAN ? HUMAN_CAMP : AI_CAMP;
        const target = OPPOSITE[camp];
        return progressInCamp(this.board, camp, player) === CAMPS_HOLES[target].length;
    }

    finishGame(player) {
        this.state = 'over'; this.contextualRestart?.sync();
        this.busy = false;
        this.clearTimers();
        this.el.actions?.classList.add('hidden');
        const won = this.mode === 'ai' ? player === HUMAN : true;
        const moves = this.mode === 'ai' ? this.moves[HUMAN] : this.moves[player];
        track('chinese-checkers', 'finish');

        let outcome = { records: loadRecords(), newBest: false, firstWin: false };
        if (this.mode === 'ai') {
            outcome = recordResult({ level: this.level, won, moves: this.moves[HUMAN] });
            this.streak = outcome.records.streak;
        }
        this.lastResult = { player, won, moves, ...outcome };
        if (won) Sfx.win(); else Sfx.lose();
        this.renderResult(this.lastResult);
        this.renderRecords();
        this.syncPreferences();
        this.updateHud();
        if (this.el.turn) this.el.turn.textContent = this.text.gameOver;
        this.el.over?.classList.remove('hidden');
        this.announce(`${this.text.gameOver} ${this.el.overVerdict?.textContent || ''}`);
        if (this.mode === 'ai' && won) this.onResult({ level: this.level, moves: this.moves[HUMAN] });
    }

    renderResult(result) {
        const t = this.text;
        const { won, moves, newBest } = result;
        if (this.el.overTitle) this.el.overTitle.textContent = t.gameOver;
        if (this.el.overVerdict) {
            if (this.mode === 'ai') this.el.overVerdict.textContent = won ? t.winYou : t.winAI;
            else this.el.overVerdict.textContent = result.player === HUMAN ? t.winRed : t.winBlue;
        }
        if (this.el.overScore) this.el.overScore.textContent = t.movesUsed.replace('{n}', moves);
        if (this.el.overNote) {
            const records = loadRecords();
            const best = records[this.level]?.best;
            const bits = [];
            if (newBest) bits.push(t.newBest);
            if (best) bits.push(`${t.bestMoves}: ${t.movesUsed.replace('{n}', best)}`);
            if (this.mode === 'ai' && records.streak) bits.push(`${t.streak}: ${records.streak}`);
            this.el.overNote.textContent = this.mode === 'ai' ? bits.join('   ·   ') : '';
        }
        if (this.el.copy) this.el.copy.innerHTML = `${ICONS.copy}<span>${t.copyResult}</span>`;
    }

    /* ── 选子 / 落点 ── */

    clearMarks() {
        for (let i = 0; i < HOLE_COUNT; i++) {
            this.holeEls?.[i]?.classList.remove('is-selected', 'is-step', 'is-jump', 'is-last', 'is-own', 'is-target');
        }
    }

    highlightOwn() {
        for (let i = 0; i < HOLE_COUNT; i++) {
            if (this.board[i] === this.turn && this.holeEls[i]) this.holeEls[i].classList.add('is-own');
        }
    }

    paintOptions() {
        this.clearMarks();
        if (this.selected < 0) return;
        const steps = stepTargets(this.board, this.selected);
        const jumps = jumpTargets(this.board, this.selected);
        this.currentOptions = { steps, jumps };
        this.holeEls[this.selected]?.classList.add('is-selected');
        for (const hole of steps) this.holeEls[hole].classList.add('is-step', 'is-target');
        for (const hole of jumps.keys()) this.holeEls[hole].classList.add('is-jump', 'is-target');
    }

    onHoleActivate(holeIndex) {
        if (this.state !== 'playing' || this.busy || this.paused) return;
        if (this.mode === 'ai' && this.turn === AI) return;
        const side = this.board[holeIndex];

        if (this.chain) {
            if (holeIndex === this.selected) { this.finishTurn(); return; }
            if (this.currentOptions?.jumps.has(holeIndex)) this.playJump(holeIndex);
            return;
        }
        if (this.selected >= 0 && this.currentOptions) {
            if (this.currentOptions.steps.includes(holeIndex)) { this.playStep(holeIndex); return; }
            if (this.currentOptions.jumps.has(holeIndex)) { this.playJump(holeIndex); return; }
        }
        if (side === this.turn) {
            this.selected = holeIndex;
            this.paintOptions();
            this.refreshAria();
            this.renderTurn();
            this.updateActions();
            Sfx.click();
            return;
        }
        this.selected = -1;
        this.currentOptions = null;
        this.clearMarks();
        this.highlightOwn();
        this.renderTurn();
        this.updateActions();
    }

    playStep(to) {
        const from = this.selected;
        const player = this.turn;
        this.pushUndo();
        this.busy = true;
        this.board[to] = player;
        this.board[from] = 0;
        Sfx.step();
        this.selected = -1;
        this.currentOptions = null;
        this.clearMarks();
        this.animateMove(from, to, [to], 'human', () => {
            this.markLast(to);
            this.finishTurn();
        });
    }

    playJump(to) {
        const from = this.selected;
        const player = this.turn;
        const path = this.currentOptions.jumps.get(to);
        // 连跳中途不再入栈：一次行棋只留一个「行棋前」的快照
        if (!this.chain) this.pushUndo();
        this.busy = true;
        this.board[to] = player;
        this.board[from] = 0;
        this.clearMarks();
        this.animateMove(from, to, path, 'human', () => {
            this.markLast(to);
            this.selected = to;
            const next = jumpTargets(this.board, to);
            this.currentOptions = { steps: [], jumps: next };
            this.chain = { from, at: to };
            this.busy = false;
            if (!next.size) { this.finishTurn(); return; }
            this.holeEls[to]?.classList.add('is-selected');
            for (const hole of next.keys()) this.holeEls[hole].classList.add('is-jump', 'is-target');
            this.refreshAria();
            this.renderTurn();
            this.updateActions();
            this.announce(this.text.chainHint);
        });
    }

    /** 棋子沿 path 逐跳滑动；元素身份不变，靠 left/top 过渡产生位移。 */
    animateMove(from, to, path, speed, done) {
        const el = this.pieceEls.get(from);
        this.pieceEls.delete(from);
        this.pieceEls.set(to, el);
        if (!el) { done(); return; }
        const step = HOP_MS[speed] || HOP_MS.human;
        const hops = path.length;
        path.forEach((hole, index) => {
            const timer = setTimeout(() => {
                this.placePiece(el, hole);
                Sfx.jump(index);
            }, step * index);
            this.timers.push(timer);
        });
        this.timers.push(setTimeout(() => {
            done();
        }, step * Math.max(0, hops - 1) + 90));
    }

    markLast(holeIndex) {
        this.clearMarks();
        this.holeEls[holeIndex]?.classList.add('is-last');
    }

    /* ── AI ── */

    scheduleAi() {
        this.clearAiTimer();
        this.aiTimer = setTimeout(() => this.aiTurn(), 430);
    }

    aiTurn() {
        if (this.state !== 'playing' || this.turn !== AI || this.busy) return;
        if (this.paused) { this.scheduleAi(); return; }
        const history = this.recent[AI];
        const move = chooseMove(this.board, AI, AI_CAMP, this.level, Math.random, history);
        if (!move) { this.finishTurn(); return; }
        history.push(moveSignature(move));
        if (history.length > 24) history.shift();
        this.busy = true;
        this.board[move.to] = AI;
        this.board[move.from] = 0;
        this.animateMove(move.from, move.to, move.path, 'ai', () => {
            this.markLast(move.to);
            this.finishTurn();
        });
    }

    /* ── 撤销 / 结束连跳 ── */

    undo() {
        if (this.state !== 'playing' || this.busy || this.paused) return;
        if (!this.undoStack.length) return;
        if (this.mode === 'ai' && this.turn === AI) return;
        this.clearAiTimer();
        const snapshot = this.undoStack.pop();
        this.board = snapshot.board.slice();
        this.moves = snapshot.moves.slice();
        this.turn = snapshot.turn;
        this.selected = -1;
        this.chain = null;
        this.currentOptions = null;
        this.busy = false;
        this.drawPieces();
        this.clearMarks();
        this.refreshAria();
        this.beginTurn();
        Sfx.click();
    }

    endChain() {
        if (!this.chain || this.busy) return;
        this.finishTurn();
    }

    canUndo() {
        if (this.state !== 'playing' || this.busy || this.chain) return false;
        if (this.mode === 'ai' && this.turn === AI) return false;
        return this.undoStack.length > 0;
    }

    updateActions() {
        if (!this.el.actions) return;
        const chaining = Boolean(this.chain) && this.state === 'playing';
        const canUndo = this.canUndo();
        this.el.actions.classList.toggle('hidden', !chaining && !canUndo);
        this.el.endTurn?.classList.toggle('hidden', !chaining);
        if (this.el.undo) {
            this.el.undo.classList.toggle('hidden', !canUndo);
            this.el.undo.disabled = !canUndo;
        }
    }

    /* ── HUD / 文案 ── */

    updateHud() {
        const side = this.mode === 'ai' ? HUMAN : this.turn;
        const camp = side === HUMAN ? HUMAN_CAMP : AI_CAMP;
        const target = OPPOSITE[camp];
        if (this.el.moves) this.el.moves.textContent = String(this.moves[side]);
        if (this.el.home) {
            this.el.home.textContent = `${progressInCamp(this.board, camp, side)}/${CAMPS_HOLES[target].length}`;
        }
        this.el.sideDot?.classList.toggle('is-blue', side === AI);
        this.updateActions();
    }

    renderTurn() {
        if (!this.el.turn) return;
        const t = this.text;
        let message = '';
        if (this.state === 'playing') {
            if (this.chain) message = t.chainHint;
            else if (this.mode === 'ai') message = this.turn === HUMAN ? (this.selected >= 0 ? t.yourTurn : t.selectPiece) : t.aiTurn;
            else message = this.selected >= 0 ? t.selectPiece : (this.turn === HUMAN ? t.redTurn : t.blueTurn);
        } else if (this.state === 'over') {
            message = t.gameOver;
        }
        this.el.turn.textContent = message;
        this.el.turn.classList.toggle('is-thinking', this.state === 'playing' && this.mode === 'ai' && this.turn === AI);
    }

    showToast(message) {
        const toast = this.el.toast;
        if (!toast) return;
        toast.textContent = message;
        toast.classList.remove('hidden');
        clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => toast.classList.add('hidden'), 1600);
    }

    /* ── 战绩侧栏 ── */

    renderRecords() {
        const list = this.el.sideRecords;
        if (!list) return;
        list.replaceChildren();
        const records = loadRecords();
        const t = this.text;
        const rows = LEVELS.map(level => ({
            label: t[level],
            value: records[level].best ? t.movesUsed.replace('{n}', records[level].best) : '—',
        }));
        rows.push({ label: t.streak, value: String(records.streak) });
        rows.push({ label: t.bestStreak, value: String(records.bestStreak) });
        for (const row of rows) {
            const line = document.createElement('div');
            line.className = 'ck-record';
            const label = document.createElement('span');
            label.className = 'ck-record-label';
            label.textContent = row.label;
            const value = document.createElement('b');
            value.className = 'ck-record-value';
            value.textContent = row.value;
            line.append(label, value);
            list.append(line);
        }
    }

    /* ── 事件 ── */

    bind() {
        this.el.holes?.addEventListener('click', event => {
            const btn = event.target.closest('.ck-hole');
            if (!btn) return;
            this.onHoleActivate(Number(btn.dataset.hole));
        });

        this.el.holes?.addEventListener('keydown', event => {
            const btn = event.target.closest('.ck-hole');
            if (!btn) return;
            const index = Number(btn.dataset.hole);
            const hole = HOLES[index];
            let next = -1;
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                const rowHoles = HOLES.filter(h => h.r === hole.r);
                const at = rowHoles.findIndex(h => h.i === index);
                next = rowHoles[at + (event.key === 'ArrowLeft' ? -1 : 1)]?.i ?? -1;
            } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                const targetRow = hole.r + (event.key === 'ArrowUp' ? -1 : 1);
                let bestDelta = 1.2;
                for (const candidate of HOLES) {
                    if (candidate.r !== targetRow) continue;
                    const delta = Math.abs(candidate.x - hole.x);
                    if (delta < bestDelta) { bestDelta = delta; next = candidate.i; }
                }
            } else if (event.key === 'Home' || event.key === 'End') {
                const rowHoles = HOLES.filter(h => h.r === hole.r);
                next = (event.key === 'Home' ? rowHoles[0] : rowHoles[rowHoles.length - 1]).i;
            }
            if (next < 0) return;
            event.preventDefault();
            this.setRoving(next);
            this.holeEls[next].focus();
        });

        this.el.holes?.addEventListener('focusin', event => {
            const btn = event.target.closest('.ck-hole');
            if (btn) this.setRoving(Number(btn.dataset.hole));
        });

        this.el.play?.addEventListener('click', () => {
            savePrefs({ mode: this.mode, level: this.level });
            this.startGame();
        });
        this.el.modeAi?.addEventListener('click', () => this.setMode('ai'));
        this.el.mode2p?.addEventListener('click', () => this.setMode('2p'));
        this.el.levelRow?.addEventListener('click', event => {
            const btn = event.target.closest('[data-level]');
            if (!btn) return;
            this.level = btn.dataset.level;
            savePrefs({ mode: this.mode, level: this.level });
            this.syncPreferences();
            this.renderRecords();
            Sfx.click();
        });
        this.el.endTurn?.addEventListener('click', () => this.endChain());
        this.el.undo?.addEventListener('click', () => this.undo());
        this.el.again?.addEventListener('click', () => { Sfx.click(); this.startGame(); });

        // 顶栏「重开」只在行棋中可用；首步动画及未结束的连跳已有撤销快照，
        // 即使步数还没增加，也属于需要确认的进度。
        this.contextualRestart = bindContextualRestart({
            button: this.el.resetBtn,
            active: () => this.state === 'playing' && !this.paused,
            hasProgress: () => this.moves[1] + this.moves[2] > 0 || this.undoStack.length > 0,
            restart: () => { Sfx.click(); this.startGame(); },
            purpose: 'retry',
        });
        this.el.menu?.addEventListener('click', () => { Sfx.click(); this.showStart(); });
        this.el.copy?.addEventListener('click', () => this.copyResult());

        document.addEventListener('keydown', event => {
            if (this.state !== 'playing' || this.paused) return;
            if (event.key === 'Escape') {
                if (this.chain) { this.endChain(); return; }
                if (this.selected >= 0) {
                    this.selected = -1;
                    this.currentOptions = null;
                    this.clearMarks();
                    this.highlightOwn();
                    this.refreshAria();
                    this.renderTurn();
                    this.updateActions();
                }
            }
        });
    }

    setMode(mode) {
        this.mode = mode === '2p' ? '2p' : 'ai';
        savePrefs({ mode: this.mode, level: this.level });
        this.syncPreferences();
        this.renderTurn();
        Sfx.click();
    }

    /* ── 复制成绩 ── */

    async copyResult() {
        const t = this.text;
        const result = this.lastResult;
        if (!result) return;
        const mode = this.mode === 'ai' ? `${t.modeAI} · ${t[this.level]}` : t.mode2P;
        const text = `🔴 ${t.title} (${mode})\n${t.movesUsed.replace('{n}', result.moves)}\nhttps://games.orangely.xyz/chinese-checkers.html`;
        const ok = await copyResultText(text);
        if (!this.el.copy) return;
        const original = `${ICONS.copy}<span>${t.copyResult}</span>`;
        this.el.copy.innerHTML = `${ICONS.check}<span>${ok ? t.copied : t.copyFailed}</span>`;
        setTimeout(() => {
            if (this.el.copy) this.el.copy.innerHTML = original;
        }, 1600);
    }

    /* ── 生命周期 ── */

    /** 真正在跑：暂停（抽屉 / 切后台 / 排行榜弹窗）期间不算跑。 */
    isRunning() {
        return this.state === 'playing' && !this.paused;
    }

    pauseQuiet() {
        this.paused = true;
        // 抽屉/后台暂停期间顶栏重开按钮要让位（与其它游戏的暂停租约一致）
        this.contextualRestart?.sync();
    }

    resumeQuiet() {
        this.paused = false;
        this.contextualRestart?.sync();
        if (this.state === 'playing' && this.turn === AI && this.mode === 'ai' && !this.busy) {
            this.scheduleAi();
        }
    }

    clearAiTimer() {
        if (this.aiTimer) clearTimeout(this.aiTimer);
        this.aiTimer = 0;
    }

    clearTimers() {
        this.clearAiTimer();
        for (const timer of this.timers) clearTimeout(timer);
        this.timers = [];
        clearTimeout(this.toastTimer);
    }
}
