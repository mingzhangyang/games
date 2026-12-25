/**
 * Minesweeper 扫雷 — classic logic puzzle
 * 安全首击（首点及其邻域必不为雷）、零值泛洪展开、
 * 和弦快开、长按/右键插旗、三档难度、全球最快通关榜。
 *
 * Vanilla JS, DOM board. No runtime dependencies.
 */

import { ensurePlayerName, setPlayerName } from '../../platform/player.js';
import { createScoreboardResultSession, retryScoreResults } from '../../platform/scoreboard-submission.js';
import { renderEmbeddedScoreResult, resetEmbeddedScoreResult } from '../../platform/scoreboard-result-view.js';
import { getLang, getMuted, setMuted } from '../../platform/site-settings.js';
import { touchCopy } from '../../platform/i18n/touch-copy.js';
import { ICONS } from '../../platform/icons.js';
import { updateMoreGames } from '../../platform/more-games.js';
import {
    loadMinesweeperDifficulty,
    saveMinesweeperDifficulty,
    loadMinesweeperBestTime,
    saveMinesweeperBestTime,
    loadMinesweeperLocalScores,
    saveMinesweeperLocalScores,
} from './storage.js';
import { track } from '../../platform/analytics.js';
import { makeText } from '../../platform/i18n.js';
import { createI18nBinder } from '../../platform/i18n/bindings.js';
import { onReady } from '../../platform/boot.js';
import { bindTopbarClearance } from '../../platform/topbar-clearance.js';
import { mountGameRuntime } from '../../platform/runtime/game-runtime.js';
import { createSfxEngine } from '../../platform/game-sfx.js';
import { shouldHandleGameShortcut } from '../../platform/runtime/game-shortcut-target.js';

/* ────────────────────────── utilities ────────────────────────── */

function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
}

/* ────────────────────────── i18n ────────────────────────── */

const LANGUAGES = makeText({
    en: {
        pageTitle: 'Minesweeper — Classic Logic Puzzle',
        boardLabel: 'Minesweeper board',
        title: 'Minesweeper',
        subtitle: 'Logic\u00a0· Deduction\u00a0· Nerves of steel', // NBSP：只在 · 之后折行
        howto: 'Tap to reveal a square. Numbers show adjacent mines. Right-click / long-press to flag. Clear every safe square without detonating a mine — your first click is always safe!',
        play: 'Play',
        easy: 'Easy', medium: 'Medium', hard: 'Expert',
        flagModeOn: 'Flag mode: ON',
        flagModeOff: 'Flag mode: OFF',
        youWin: 'Cleared!',
        youLose: 'BOOM!',
        newBest: 'New best time!',
        personalBest: 'Personal best',
        noBest: 'No clear yet',
        timeSec: 's',
        leaderboard: 'Fastest Clears',
        loadingScores: 'Loading…',
        noScores: 'No clears yet',
        lbOffline: 'Leaderboard offline',
        lbSubmitting: 'Uploading score…',
        lbSent: 'Score uploaded.',
        lbQueued: 'Saved on this device; upload will retry.',
        lbNotSaved: 'Score was not uploaded or saved on this device.',
        lbLoading: 'Loading rankings…',
        again: 'Play Again',
        copyResult: 'Copy',
        hintDefault: 'Right-click or F to flag · click a number to chord · arrows move',
        hintDefaultTouch: 'Long-press or flag mode to flag · tap a number to chord',
        hintFlagMode: 'Flag mode on — taps place flags',
        mines: 'Mines',
        time: 'Time',
        minesLeft: 'Mines left',
        newGame: 'New game',
        timeElapsed: 'Time',
        flagModeTitle: 'Flag mode',
        pause: 'Pause',
        resume: 'Resume',
        pausedTitle: 'Paused',
        pausedHint: 'Timer stopped — tap to resume',
        submitFail: 'Score upload failed — saved locally',
        home: 'Home',
        shareLine: 'Cleared in',
        shareLost: 'Hit a mine after',
        shareProgress: 'Safe squares',
        cellHidden: 'hidden', cellFlagged: 'flagged', cellMine: 'mine', cellEmpty: 'empty',
        cellLabel: 'Row {r}, column {c}, {state}',
    },
    zh: {
        pageTitle: '扫雷 — 经典逻辑益智游戏',
        boardLabel: '扫雷棋盘',
        title: '扫雷',
        subtitle: '推理 · 演算 · 心跳加速',
        howto: '点击翻开格子，数字表示周围雷数。右键或长按插旗。翻开所有安全格子即获胜——第一次点击永远不会踩雷！',
        play: '开始游戏',
        easy: '简单', medium: '中等', hard: '困难',
        flagModeOn: '插旗模式：开',
        flagModeOff: '插旗模式：关',
        youWin: '通关！',
        youLose: 'Boom！',
        newBest: '新纪录！',
        personalBest: '个人最快',
        noBest: '尚未通关',
        timeSec: '秒',
        leaderboard: '全球最快通关',
        loadingScores: '加载中…',
        noScores: '暂无成绩',
        lbOffline: '榜单离线',
        lbSubmitting: '正在上传成绩…',
        lbSent: '成绩已上传。',
        lbQueued: '成绩已暂存在本设备，稍后重试上传。',
        lbNotSaved: '成绩未上传，也未保存在本设备。',
        lbLoading: '正在加载排名…',
        again: '再来一局',
        copyResult: '复制',
        hintDefault: '右键或 F 插旗 · 点数字快开 · 方向键移动',
        hintDefaultTouch: '长按或用插旗模式插旗 · 点数字快开',
        hintFlagMode: '插旗模式已开启——点击即插旗',
        mines: '剩余雷数',
        time: '用时',
        minesLeft: '剩余地雷',
        newGame: '新游戏',
        timeElapsed: '时间',
        flagModeTitle: '插旗模式',
        pause: '暂停',
        resume: '继续',
        pausedTitle: '已暂停',
        pausedHint: '计时已停止 — 点击任意处继续',
        submitFail: '成绩上传失败——已保存到本地',
        home: '主页',
        shareLine: '用时',
        shareLost: '踩雷，坚持了',
        shareProgress: '已翻安全格',
        cellHidden: '未翻开', cellFlagged: '已插旗', cellMine: '地雷', cellEmpty: '空',
        cellLabel: '第 {r} 行第 {c} 列，{state}',
    }
});

/* ────────────────────────── audio ────────────────────────── */

const sfxEngine = createSfxEngine();

const Sfx = {
    get muted() { return getMuted(); },

    reveal(n) {
        sfxEngine.tone({ freq: 420 + Math.min(n, 6) * 60, type: 'triangle', dur: 0.05, vol: 0.07 });
    },
    flag(on) {
        sfxEngine.tone({ freq: on ? 760 : 520, slideTo: on ? 980 : 380, type: 'square', dur: 0.07, vol: 0.09 });
    },
    chord() {
        sfxEngine.tone({ freq: 500, type: 'triangle', dur: 0.08, vol: 0.1 });
        sfxEngine.tone({ freq: 700, type: 'triangle', dur: 0.08, vol: 0.08, delay: 0.05 });
    },
    boom() {
        sfxEngine.tone({ freq: 160, slideTo: 40, type: 'sawtooth', dur: 0.7, vol: 0.22 });
        sfxEngine.tone({ freq: 90, slideTo: 30, type: 'square', dur: 0.9, vol: 0.16, delay: 0.05 });
    },
    win() {
        [523, 659, 784, 1046].forEach((f, i) => {
            sfxEngine.tone({ freq: f, type: 'triangle', dur: 0.16, vol: 0.14, delay: i * 0.09 });
        });
    },
    click() { sfxEngine.tone({ freq: 640, type: 'square', dur: 0.05, vol: 0.06 }); },
    toggleMuted() {
        const muted = !getMuted();
        setMuted(muted);
        return muted;
    }
};

/* ────────────────────────── config ────────────────────────── */

const DIFFICULTIES = {
    easy:   { cols: 9,  rows: 9,  mines: 10, lb: 'minesweeper-easy' },
    medium: { cols: 16, rows: 16, mines: 40, lb: 'minesweeper-medium' },
    hard:   { cols: 30, rows: 16, mines: 99, lb: 'minesweeper-hard' }
};

const LONG_PRESS_MS = 320;

// 隐藏 / 翻开 / 插旗
const HIDDEN = 0, REVEALED = 1, FLAGGED = 2;

/* ────────────────────────── game ────────────────────────── */

class MinesweeperGame {
    constructor({ i18nBinder = null } = {}) {
        this.i18nBinder = i18nBinder;
        this.copyFeedbackTimer = null;
        this.copyRequestId = 0;
        this.boardEl = document.getElementById('ms-board');
        this.el = {};
        ['ms-mines', 'ms-timer', 'ms-face', 'ms-btn-home', 'ms-mute-btn',
            'ms-counter-mines', 'ms-counter-timer',
            'ms-flagmode', 'ms-hint', 'ms-start', 'ms-title', 'ms-subtitle', 'ms-howto',
            'ms-btn-play', 'ms-best-grid',
            'ms-result', 'ms-result-title', 'ms-result-time', 'ms-result-best',
            'ms-lb-title', 'ms-lb-list', 'ms-lb-status', 'ms-username', 'ms-username-label',
            'ms-btn-again', 'ms-btn-copy', 'ms-btn-close',
            'ms-btn-pause', 'ms-pause-overlay'
        ].forEach(id => {
            const el = document.getElementById(id);
            if (el) this.el[id.replace(/^ms-/, '')] = el;
        });

        this.scoreRunId = 0;
        this.resultSession = createScoreboardResultSession({
            onChange: result => this.renderScoreResult(result),
        });
        this.el['lb-status']?.setAttribute('role', 'status');
        this.diff = this.readSavedDiff();
        this.flagMode = false;
        this.lang = this.readLang();
        this.applyLanguage();

        this.bindUI();
        this.newGame();
        this.showStart();
        window.addEventListener('online', () => {
            if (this.resultSession.getState()) void this.resultSession.refresh();
            else void retryScoreResults();
        });
        void retryScoreResults();
    }

    /* ── 基础状态 ── */

    readSavedDiff() {
        return loadMinesweeperDifficulty();
    }

    readLang() {
        return getLang();
    }

    get TEXT() { return LANGUAGES[this.lang]; }

    // Copy's icon and text have one writer across i18n, success feedback and timer restore.
    // The active timer is the UI state; never close over an old language table for restore.
    renderCopyButton(copied = false) {
        const button = this.el['btn-copy'];
        if (!button) return;
        const icon = copied ? ICONS.check : ICONS.copy;
        const label = copied ? this.TEXT.copied : this.TEXT.copyResult;
        button.innerHTML = `${icon}<span>${label}</span>`;
    }

    // A new game, a dismissed result, or another Copy attempt supersedes any
    // unfinished clipboard promise as well as any displayed feedback timer.
    // Async continuations may finish, but only the current request may touch UI.
    invalidateCopyFeedback() {
        this.copyRequestId++;
        if (this.copyFeedbackTimer !== null) {
            clearTimeout(this.copyFeedbackTimer);
            this.copyFeedbackTimer = null;
        }
        this.renderCopyButton();
        return this.copyRequestId;
    }

    /* ── 语言 ── */

    applyLanguage() {
        this.i18nBinder?.apply(this.lang);
        // Preserve transient Copied state while relocalizing it; timer restores using current TEXT.
        this.renderCopyButton(this.copyFeedbackTimer !== null);
        if (this.el['btn-pause']) {
            this.refreshPauseUi();
        }

        this.updateFlagModeButton();
        this.updateHint();
        this.cellEls?.forEach((_, i) => this.labelCell(i));
        this.renderBestChips();
        this.renderScoreResult();
        updateMoreGames(this.lang);
    }

    updateHint() {
        if (this.el.hint) {
            this.el.hint.textContent = this.flagMode ? this.TEXT.hintFlagMode : touchCopy(this.TEXT, 'hintDefault');
        }
    }

    updateFlagModeButton() {
        if (this.el.flagmode) this.el.flagmode.classList.toggle('active', this.flagMode);
    }

    /* ── 新局 ── */

    newGame() {
        resetEmbeddedScoreResult(this.resultSession, this.el);
        this.scoreRunId++;
        this.invalidateCopyFeedback();
        const cfg = DIFFICULTIES[this.diff];
        this.cols = cfg.cols;
        this.rows = cfg.rows;
        this.mines = cfg.mines;

        this.total = this.cols * this.rows;
        this.mineGrid = new Uint8Array(this.total);
        this.countGrid = new Uint8Array(this.total);
        this.stateGrid = new Uint8Array(this.total); // HIDDEN | REVEALED | FLAGGED
        this.placed = false;
        this.state = 'idle';       // idle | playing | won | lost
        this.revealedCount = 0;
        this.flagCount = 0;
        this.startTs = 0;
        this.elapsed = 0;
        this.paused = false;
        this.pauseStartTs = 0;
        this.boomIndex = -1;

        this.stopTimer();
        if (this.el['pause-overlay']) this.el['pause-overlay'].classList.add('hidden');
        this.refreshPauseUi();
        this.updateMineCounter();
        this.updateTimerDisplay();
        this.setFace('🙂');
        this.buildBoard();
        this.layoutCells();
    }

    buildBoard() {
        const frag = document.createDocumentFragment();
        this.boardEl.style.gridTemplateColumns = `repeat(${this.cols}, var(--ms-cell, 30px))`;
        this.boardEl.textContent = '';

        this.cellEls = new Array(this.total);
        for (let i = 0; i < this.total; i++) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ms-cell';
            btn.dataset.i = i;
            btn.setAttribute('role', 'gridcell');
            btn.tabIndex = -1;
            this.cellEls[i] = btn;
            this.labelCell(i);
            frag.appendChild(btn);
        }
        this.setTabStop(Math.floor(this.rows / 2) * this.cols + Math.floor(this.cols / 2));
        this.boardEl.appendChild(frag);
    }

    layoutCells() {
        // 以壳层宽度为基准（board-wrap 是 fit-content，自宽会跟随内容形成死循环）
        const shell = this.boardEl.closest('.ms-shell');
        const gap = 2;
        const avail = (shell ? shell.clientWidth : window.innerWidth) - 32; // 壳内边距 + 余量
        // 桌面大屏允许更大的格子（20px 下限不变，移动端行为不变）
        const maxCell = window.matchMedia('(min-width: 1024px)').matches ? 48 : 40;
        const cell = clamp(Math.floor((avail - (this.cols + 1) * gap) / this.cols), 20, maxCell);
        this.boardEl.style.setProperty('--ms-cell', `${cell}px`);
        this.boardEl.style.setProperty('--ms-gap', `${gap}px`);
    }

    /* ── 布雷（安全首击） ── */

    placeMines(safeIndex) {
        const forbidden = new Set([safeIndex]);
        for (const n of this.neighbors(safeIndex)) forbidden.add(n);

        // 理论上雷数远小于非禁区格子数；极端情况下退化为只避开首击格
        if (this.total - forbidden.size < this.mines) {
            forbidden.clear();
            forbidden.add(safeIndex);
        }

        const candidates = [];
        for (let i = 0; i < this.total; i++) {
            if (!forbidden.has(i)) candidates.push(i);
        }
        // Fisher–Yates 部分洗牌取前 mines 个
        for (let i = 0; i < this.mines; i++) {
            const j = i + Math.floor(Math.random() * (candidates.length - i));
            [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
            this.mineGrid[candidates[i]] = 1;
        }

        for (let i = 0; i < this.total; i++) {
            if (this.mineGrid[i]) continue;
            let c = 0;
            for (const n of this.neighbors(i)) c += this.mineGrid[n];
            this.countGrid[i] = c;
        }
        this.placed = true;
    }

    *neighbors(i) {
        const x = i % this.cols;
        const y = (i / this.cols) | 0;
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx, ny = y + dy;
                if (nx >= 0 && nx < this.cols && ny >= 0 && ny < this.rows) {
                    yield ny * this.cols + nx;
                }
            }
        }
    }

    /* ── 交互 ── */

    handleReveal(i) {
        if (this.state === 'won' || this.state === 'lost' || this.paused) return;
        if (this.stateGrid[i] === FLAGGED || this.stateGrid[i] === REVEALED) return;

        if (!this.placed) {
            this.placeMines(i);
            this.state = 'playing';
            track('minesweeper', 'play');
            this.startTs = performance.now();
            this.startTimer();
        }

        if (this.mineGrid[i]) {
            this.lose(i);
            return;
        }
        this.floodReveal(i);
        this.afterAction();
    }

    handleChord(i) {
        if ((this.state !== 'playing' && this.state !== 'idle') || this.paused) return;
        if (this.stateGrid[i] !== REVEALED || this.countGrid[i] === 0) return;

        let flags = 0;
        const targets = [];
        for (const n of this.neighbors(i)) {
            if (this.stateGrid[n] === FLAGGED) flags++;
            else if (this.stateGrid[n] === HIDDEN) targets.push(n);
        }
        if (flags !== this.countGrid[i] || targets.length === 0) return;

        Sfx.chord();
        let hitMine = -1;
        for (const n of targets) {
            if (this.mineGrid[n]) { hitMine = n; break; }
        }
        if (hitMine >= 0) {
            this.lose(hitMine);
            return;
        }
        for (const n of targets) {
            if (this.stateGrid[n] === HIDDEN) this.floodReveal(n);
        }
        this.afterAction();
    }

    toggleFlag(i) {
        if (this.state === 'won' || this.state === 'lost' || this.paused) return;
        if (this.stateGrid[i] === REVEALED) return;
        if (this.stateGrid[i] === FLAGGED) {
            this.stateGrid[i] = HIDDEN;
            this.flagCount--;
        } else {
            this.stateGrid[i] = FLAGGED;
            this.flagCount++;
        }
        Sfx.flag(this.stateGrid[i] === FLAGGED);
        this.renderCell(i);
        this.updateMineCounter();
    }

    /* ── 泛洪展开（迭代式，防栈溢出） ── */

    floodReveal(start) {
        const queue = [start];
        while (queue.length) {
            const i = queue.pop();
            if (this.stateGrid[i] !== HIDDEN || this.mineGrid[i]) continue;
            this.stateGrid[i] = REVEALED;
            this.revealedCount++;
            this.renderCell(i);
            if (this.countGrid[i] === 0) {
                for (const n of this.neighbors(i)) queue.push(n);
            }
        }
        Sfx.reveal(this.countGrid[start]);
    }

    afterAction() {
        if (this.revealedCount === this.total - this.mines) {
            this.win();
        }
    }

    /* ── 胜负 ── */

    win() {
        this.state = 'won';
        this.stopTimer();
        // 剩余雷自动插旗
        for (let i = 0; i < this.total; i++) {
            if (this.mineGrid[i] && this.stateGrid[i] !== FLAGGED) {
                this.stateGrid[i] = FLAGGED;
                this.flagCount++;
                this.renderCell(i);
            }
        }
        this.updateMineCounter();
        this.setFace('😎');
        Sfx.win();
        this.finishGame(true);
    }

    lose(boomIndex) {
        this.state = 'lost';
        this.boomIndex = boomIndex;
        this.stopTimer();
        this.setFace('💀');
        Sfx.boom();
        for (let i = 0; i < this.total; i++) {
            if (this.mineGrid[i] && this.stateGrid[i] !== FLAGGED) this.renderCell(i);
            if (!this.mineGrid[i] && this.stateGrid[i] === FLAGGED) {
                const el = this.cellEls[i];
                if (el) el.classList.add('wrong-flag');
            }
        }
        this.finishGame(false);
    }

    async finishGame(won) {
        // The gameplay state may already be 'won' on the first callback.
        if (this.finishedRunId === this.scoreRunId) return;
        this.finishedRunId = this.scoreRunId;
        const seconds = Math.max(1, Math.round((performance.now() - this.startTs) / 1000));
        this.elapsed = seconds;
        this.updateTimerDisplay(); // 计时牌停在与成绩同一个数上（走表时是向下取整）

        track('minesweeper', 'finish');

        let isBest = false;
        if (won) {
            const prev = loadMinesweeperBestTime(this.diff);
            if (!prev || seconds < prev) {
                saveMinesweeperBestTime(this.diff, seconds);
                isBest = true;
            }
        }
        this.showResult(won, seconds, isBest);
        if (won) {
            this.recordLocalScore(seconds);
            this.renderLocalScores();
            void this.resultSession.publish({
                runId: this.scoreRunId, date: null,
                game: DIFFICULTIES[this.diff].lb,
                name: ensurePlayerName() || 'Anonymous', score: seconds,
            });
        }
        this.renderBestChips();
    }

    /* ── 计时器 ── */

    startTimer() {
        this.timerId = setInterval(() => this.updateTimerDisplay(), 250);
    }

    stopTimer() {
        if (this.timerId) {
            clearInterval(this.timerId);
            this.timerId = null;
        }
    }

    /* 暂停/恢复：通过平移 startTs 补偿，真实用时公式保持不变 */
    setPaused(paused) {
        if (paused === this.paused) return;
        if (paused && this.state !== 'playing') return;
        this.paused = paused;
        if (paused) {
            this.pauseStartTs = performance.now();
        } else if (this.pauseStartTs) {
            this.startTs += performance.now() - this.pauseStartTs;
            this.pauseStartTs = 0;
        }
        if (this.el['pause-overlay']) this.el['pause-overlay'].classList.toggle('hidden', !paused);
        this.refreshPauseUi();
        this.updateTimerDisplay();
    }

    togglePause() {
        if (this.state !== 'playing') return;
        this.setPaused(!this.paused);
        Sfx.click();
    }

    refreshPauseUi() {
        const t = this.TEXT;
        if (this.el['btn-pause']) {
            this.el['btn-pause'].innerHTML = this.paused
                ? '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>'
                : '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4.5" height="16" rx="1.2"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.2"/></svg>';
            this.el['btn-pause'].title = this.paused ? t.resume : t.pause;
            this.el['btn-pause'].setAttribute('aria-label', this.paused ? t.resume : t.pause);
        }
    }

    updateTimerDisplay() {
        let secs;
        if (this.paused && this.pauseStartTs) {
            secs = Math.floor((this.pauseStartTs - this.startTs) / 1000);
        } else if (this.state === 'playing' || this.state === 'idle') {
            secs = this.placed ? Math.floor((performance.now() - this.startTs) / 1000) : 0;
        } else {
            secs = this.elapsed;
        }
        if (this.el.timer) this.el.timer.textContent = String(clamp(secs, 0, 999)).padStart(3, '0');
    }

    updateMineCounter() {
        const left = this.mines - this.flagCount;
        if (this.el.mines) this.el.mines.textContent = String(clamp(left, -99, 999)).padStart(3, '0');
    }

    setFace(face) {
        if (this.el.face) this.el.face.textContent = face;
    }

    /** 对局尚未结束（含首击前） */
    isLive() {
        return this.state === 'idle' || this.state === 'playing';
    }

    /* ── 键盘焦点：整盘只占一个 Tab 停靠点，方向键在盘内移动 ── */

    setTabStop(i) {
        if (this.cellEls[this.tabStop]) this.cellEls[this.tabStop].tabIndex = -1;
        this.tabStop = i;
        if (this.cellEls[i]) this.cellEls[i].tabIndex = 0;
    }

    focusCell(i) {
        this.setTabStop(i);
        this.cellEls[i]?.focus();
    }

    /* ── 渲染单个格子 ── */

    renderCell(i) {
        this.paintCell(i);
        this.labelCell(i);
    }

    /** 读屏名称只含已公开的信息：未翻开的格子绝不透露有没有雷 */
    labelCell(i) {
        const t = this.TEXT;
        const shown = this.stateGrid[i];
        let state = t.cellHidden;
        if (shown === REVEALED) state = this.countGrid[i] ? String(this.countGrid[i]) : t.cellEmpty;
        else if (shown === FLAGGED) state = t.cellFlagged;
        else if (this.state === 'lost' && this.mineGrid[i]) state = t.cellMine;
        this.cellEls[i]?.setAttribute('aria-label', t.cellLabel
            .replace('{r}', Math.floor(i / this.cols) + 1).replace('{c}', i % this.cols + 1).replace('{state}', state));
    }

    paintCell(i) {
        const el = this.cellEls[i];
        if (!el) return;
        const st = this.stateGrid[i];
        el.className = 'ms-cell';

        if (st === REVEALED) {
            el.classList.add('revealed');
            const n = this.countGrid[i];
            if (n > 0) {
                el.classList.add(`n${n}`);
                el.textContent = String(n);
            } else {
                el.textContent = '';
            }
            return;
        }

        if (st === FLAGGED) {
            el.classList.add('flagged');
            el.textContent = '🚩';
            if (this.state === 'lost' && !this.mineGrid[i]) el.classList.add('wrong-flag');
            return;
        }
        if (this.mineGrid[i] && this.state === 'lost') {
            el.classList.add(i === this.boomIndex ? 'boom' : 'mine-shown');
            el.textContent = '💣';
            return;
        }
        el.textContent = '';
    }

    /* ── 结算浮层 ── */

    showResult(won, seconds, isBest) {
        const t = this.TEXT;
        if (this.el['result-title']) {
            this.el['result-title'].textContent = won ? t.youWin : t.youLose;
            this.el['result-title'].classList.toggle('win', won);
            this.el['result-title'].classList.toggle('lose', !won);
        }
        if (this.el['result-time']) {
            this.el['result-time'].textContent = won ? `${seconds}${t.timeSec}` : '💥';
        }
        if (this.el['result-best']) {
            if (won) {
                const best = loadMinesweeperBestTime(this.diff);
                this.el['result-best'].textContent = isBest ? `🌟 ${t.newBest}` : `${t.personalBest}: ${best}${t.timeSec}`;
            } else {
                this.el['result-best'].textContent = '';
            }
        }
        if (this.el.username) this.el.username.value = ensurePlayerName() || '';
        if (this.el.result) this.el.result.classList.remove('hidden');
        if (won) {
            this.lbTabGame = DIFFICULTIES[this.diff].lb;
            this.renderLocalScores();
        } else if (this.el['lb-list']) {
            this.el['lb-list'].textContent = '';
            if (this.el['lb-status']) this.el['lb-status'].textContent = '';
        }
    }

    hideResult() {
        resetEmbeddedScoreResult(this.resultSession, this.el);
        this.invalidateCopyFeedback();
        if (this.el.result) this.el.result.classList.add('hidden');
        Sfx.click();
    }

    /* ── 排行榜 ── */

    localScores() {
        return loadMinesweeperLocalScores(this.diff);
    }

    recordLocalScore(seconds) {
        const local = this.localScores();
        local.push({ name: ensurePlayerName() || 'Anonymous', score: seconds });
        local.sort((a, b) => a.score - b.score);
        saveMinesweeperLocalScores(this.diff, local.slice(0, 30));
    }

    renderLocalScores() {
        this.renderBoard(this.localScores().slice(0, 10));
    }

    renderBoard(rows) {
        const list = this.el['lb-list'];
        if (!list) return;
        list.replaceChildren();
        if (!rows.length) {
            const empty = document.createElement('div');
            empty.className = 'ms-lb-empty game-lb-empty';
            empty.textContent = this.TEXT.noScores;
            list.appendChild(empty);
            return;
        }
        rows.slice(0, 10).forEach((entry, i) => list.appendChild(this.buildLbRow(i, entry)));
    }

    renderScoreResult(result = this.resultSession?.getState()) {
        renderEmbeddedScoreResult({
            result, el: this.el, text: key => this.TEXT[key],
            renderBoard: rows => this.renderBoard(rows),
            readLocalBoard: () => this.localScores().slice(0, 10),
        });
    }

    buildLbRow(rank, entry) {
        const row = document.createElement('div');
        row.className = 'ms-lb-row game-lb-row' + (rank < 3 ? ` ms-lb-top${rank + 1}` : '');
        const rankEl = document.createElement('span');
        rankEl.className = 'ms-lb-rank game-lb-rank';
        rankEl.textContent = `${rank + 1}.`;
        const nameEl = document.createElement('span');
        nameEl.className = 'ms-lb-name game-lb-name';
        nameEl.textContent = entry.name; // textContent 防注入
        const scoreEl = document.createElement('span');
        scoreEl.className = 'ms-lb-score game-lb-score';
        scoreEl.textContent = `${entry.score}s`;
        row.append(rankEl, nameEl, scoreEl);
        return row;
    }



    /* ── 开始界面 ── */

    showStart() {
        if (this.el.start) this.el.start.classList.remove('hidden');
        this.renderBestChips();
    }

    hideStart() {
        if (this.el.start) this.el.start.classList.add('hidden');
        Sfx.click();
    }

    renderBestChips() {
        const grid = this.el['best-grid'];
        if (!grid) return;
        grid.textContent = '';
        const t = this.TEXT;
        for (const d of ['easy', 'medium', 'hard']) {
            const chip = document.createElement('span');
            chip.className = 'ms-best-chip';
            chip.textContent = `${t[d]} `;
            const best = loadMinesweeperBestTime(d);
            const b = document.createElement('b');
            b.textContent = best ? `${best}${t.timeSec}` : '—';
            chip.appendChild(b);
            grid.appendChild(chip);
        }
    }

    /* ── 复制成绩 ── */

    async copyResult() {
        const requestId = this.invalidateCopyFeedback();
        const t = this.TEXT;
        const best = loadMinesweeperBestTime(this.diff);
        const outcome = this.state === 'lost'
            ? `💥 ${t.shareLost} ${this.elapsed}${t.timeSec} · ${t.shareProgress} ${this.revealedCount}/${this.total - this.mines}`
            : `${t.shareLine}: ${this.elapsed}${t.timeSec}`;
        const bestLine = best ? `\n${t.personalBest}: ${best}${t.timeSec}` : '';
        const text = `💣 ${t.title} · ${t[this.diff]}\n${outcome}${bestLine}\nhttps://games.orangely.xyz/minesweeper.html`;
        let ok = false;
        try {
            await navigator.clipboard.writeText(text);
            ok = true;
        } catch (e) {
            // Never run the fallback for a copy request superseded by a new game.
            if (requestId !== this.copyRequestId) return;
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.cssText = 'position:fixed;opacity:0;left:-999px;top:-999px;';
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand('copy');
                ta.remove();
            } catch (e2) {
                ok = false;
            }
        }
        // A pending clipboard operation may settle long after Again/Close/difficulty
        // change or after a newer Copy request has superseded this one.
        if (requestId !== this.copyRequestId) return;
        this.renderCopyButton(ok);
        if (ok) {
            this.copyFeedbackTimer = setTimeout(() => {
                if (requestId !== this.copyRequestId) return;
                this.copyFeedbackTimer = null;
                this.renderCopyButton(); // restore in the current language
            }, 1600);
        }
    }

    /* ── 事件绑定 ── */

    bindUI() {
        let pressTimer = null;
        let pressFired = false;
        let touchPress = false; // 最近一次按下是否来自触屏

        const clearPress = () => {
            if (pressTimer) {
                clearTimeout(pressTimer);
                pressTimer = null;
            }
        };

        const longPressFlag = (i) => {
            clearPress();
            pressFired = true;
            this.toggleFlag(i);
            if (navigator.vibrate) {
                try { navigator.vibrate(30); } catch (err) { /* ignore */ }
            }
        };

        // 指针按下：经典“惊讶脸” + 长按计时
        this.boardEl.addEventListener('pointerdown', (e) => {
            const cell = e.target.closest('.ms-cell');
            if (!cell) return;
            pressFired = false;
            touchPress = e.pointerType === 'touch';
            clearPress();
            if (touchPress) {
                const i = Number(cell.dataset.i);
                pressTimer = setTimeout(() => longPressFlag(i), LONG_PRESS_MS);
            }
            if (this.isLive()) this.setFace('😮');
        });
        for (const type of ['pointerup', 'pointerleave', 'pointercancel']) {
            this.boardEl.addEventListener(type, () => {
                clearPress();
                if (this.isLive()) this.setFace('🙂');
            });
        }

        // 主点击：翻格 / 和弦 / 插旗模式
        this.boardEl.addEventListener('click', (e) => {
            const cell = e.target.closest('.ms-cell');
            if (!cell) return;
            if (pressFired) { pressFired = false; return; } // 长按已处理
            const i = Number(cell.dataset.i);
            if (this.flagMode && this.stateGrid[i] !== REVEALED) {
                this.toggleFlag(i);
                return;
            }
            if (this.stateGrid[i] === REVEALED) {
                this.handleChord(i);
            } else {
                this.handleReveal(i);
            }
        });

        // 右键插旗
        this.boardEl.addEventListener('contextmenu', (e) => {
            const cell = e.target.closest('.ms-cell');
            if (!cell) return;
            e.preventDefault();
            const i = Number(cell.dataset.i);
            if (!touchPress) this.toggleFlag(i);
            // 触屏长按时部分浏览器也会派发 contextmenu：同一次长按只切换一次旗
            else if (!pressFired) longPressFlag(i);
        });

        // 键盘：方向键在格子间移动焦点，F 插旗；回车 / 空格走按钮原生 click
        this.boardEl.addEventListener('keydown', (e) => {
            const cell = e.target.closest('.ms-cell');
            if (!cell || e.altKey || e.ctrlKey || e.metaKey) return;
            const i = Number(cell.dataset.i);
            touchPress = false;
            pressFired = false;
            if (e.key === 'f' || e.key === 'F') {
                if (!e.repeat) this.toggleFlag(i);
            } else {
                const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] || [0, 0];
                if (!dx && !dy) return;
                const x = clamp(i % this.cols + dx, 0, this.cols - 1);
                const y = clamp(Math.floor(i / this.cols) + dy, 0, this.rows - 1);
                this.focusCell(y * this.cols + x);
            }
            e.preventDefault();
        });
        this.boardEl.addEventListener('focusin', (e) => {
            const cell = e.target.closest('.ms-cell');
            if (cell) this.setTabStop(Number(cell.dataset.i));
        });

        // 难度切换
        document.getElementById('ms-diff-row').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-diff]');
            if (!btn) return;
            const diff = btn.dataset.diff;
            if (diff === this.diff) return;
            this.diff = diff;
            saveMinesweeperDifficulty(diff);
            document.querySelectorAll('.ms-diff').forEach(b => b.classList.toggle('active', b.dataset.diff === diff));
            Sfx.click();
            this.newGame();
        });

        if (this.el.face) this.el.face.addEventListener('click', () => { Sfx.click(); this.newGame(); });
        if (this.el.flagmode) this.el.flagmode.addEventListener('click', () => {
            this.flagMode = !this.flagMode;
            Sfx.click();
            this.updateFlagModeButton();
            this.updateHint();
        });

        if (this.el['btn-play']) this.el['btn-play'].addEventListener('click', () => {
            this.newGame();
            this.hideStart();
        });
        if (this.el['btn-home']) this.el['btn-home'].addEventListener('click', () => { window.location.href = 'index.html'; });
        if (this.el['btn-again']) this.el['btn-again'].addEventListener('click', () => {
            this.hideResult();
            this.newGame();
        });
        if (this.el['btn-close']) this.el['btn-close'].addEventListener('click', () => this.hideResult());
        // 点击遮罩空白处关闭结算弹窗
        if (this.el.result) this.el.result.addEventListener('click', (e) => {
            if (e.target === this.el.result) this.hideResult();
        });
        if (this.el['btn-copy']) this.el['btn-copy'].addEventListener('click', () => this.copyResult());

        this.el['btn-pause']?.addEventListener('click', () => this.togglePause());
        // 遮罩写着「点击任意处继续」；切后台自动暂停后，这也是最顺手的恢复入口
        this.el['pause-overlay']?.addEventListener('click', () => { if (this.paused) this.togglePause(); });
        document.addEventListener('keydown', (e) => {
            if ((e.key === 'p' || e.key === 'P') && !e.repeat && shouldHandleGameShortcut(e, document.body)) this.togglePause();
        });

        // ⚠️ 键是 'mute-btn'（id 去掉 ms- 前缀），写成 this.el.mute 会永远是 undefined，
        //    顶栏静音钮因此从未绑上过 —— tests/verify-chrome.mjs 的"点一次必须翻转"断言抓到的。
        if (this.el['mute-btn']) this.el['mute-btn'].addEventListener('click', () => this.toggleMute());

        if (this.el.username) {
            this.el.username.addEventListener('change', () => {
                setPlayerName(this.el.username.value);
                this.el.username.value = ensurePlayerName();
            });
            this.el.username.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') this.el.username.blur();
            });
        }

        window.addEventListener('resize', () => this.layoutCells());
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                // 切后台自动暂停，计时公平（返回页面点击遮罩或暂停键继续）
                if (this.state === 'playing' && !this.paused) this.setPaused(true);
            } else if (this.state === 'playing') {
                this.updateTimerDisplay();
            }
        });

        window.addEventListener('site-settings:changed', () => {
            this.lang = this.readLang();
            this.applyLanguage();
        });
    }

    toggleMute() {
        const muted = Sfx.toggleMuted();
        const icon = muted ? ICONS.soundOff : ICONS.soundOn;
        if (this.el['mute-btn']) this.el['mute-btn'].innerHTML = icon;
        if (!muted) Sfx.click();
    }
}

/* ────────────────────────── boot ────────────────────────── */

onReady(() => {
    const i18nBinder = createI18nBinder({ getLang, tables: LANGUAGES });
    i18nBinder.apply();
    bindTopbarClearance(); // 全屏开始层从顶栏下沿排起，顶栏声音 / Home 始终可点
    const game = new MinesweeperGame({ i18nBinder });
    window.msGame = game; // 调试/测试句柄
    // 初始静音按钮状态
    const icon = Sfx.muted ? ICONS.soundOff : ICONS.soundOn;
    if (game.el['mute-btn']) game.el['mute-btn'].innerHTML = icon;
    // 初始难度高亮
    document.querySelectorAll('.ms-diff').forEach(b => b.classList.toggle('active', b.dataset.diff === game.diff));
});

/* ── 顶栏通用控件：Home · Sound ──
   槽位结构见 css/layout.css 的契约，行为统一由 src/platform/game-chrome.js 接管。
   owns 默认只含 more：静音钮在本页早就有自己的 handler（还要顺带做
   SFX 初始化之类的页面私事），chrome 再挂一个就会一次点击切换两次 = 净效果为零。 */
onReady(() => {
    const getText = () => LANGUAGES[getLang()] || LANGUAGES.en;
    window.minesweeperRuntime = mountGameRuntime({
        self: 'minesweeper.html',
        game: window.msGame,
        analyticsPlaying: g => g.state === 'playing' && !g.paused,
        frame: false,
        chrome: {
            getText,
            labels: { pause: () => (LANGUAGES[getLang()] || {}).pause },
        },
    });
});
