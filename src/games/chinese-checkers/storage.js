/**
 * 中国跳棋本地存档 —— 只保存跨会话有意义的东西：模式/难度偏好与本机战绩。
 * 所有读写都走共享的版本化存档门面（浏览器私密模式抛错时静默降级）。
 */
import { createGameStorage } from '../../platform/storage/game-storage.js';

const STORE = createGameStorage('chinese-checkers', { version: 1 });
const SLOTS = Object.freeze({ PREFS: 'prefs', RECORDS: 'records' });
export const LEVELS = Object.freeze(['easy', 'medium', 'hard']);

const emptyRecords = () => ({
    easy: { best: 0, wins: 0 },
    medium: { best: 0, wins: 0 },
    hard: { best: 0, wins: 0 },
    streak: 0,
    bestStreak: 0,
});

export function loadPrefs() {
    const raw = STORE.get(SLOTS.PREFS, {}) || {};
    return {
        mode: raw.mode === '2p' ? '2p' : 'ai',
        level: LEVELS.includes(raw.level) ? raw.level : 'medium',
    };
}

export function savePrefs({ mode, level }) {
    return STORE.set(SLOTS.PREFS, { mode: mode === '2p' ? '2p' : 'ai', level });
}

export function loadRecords() {
    const raw = STORE.get(SLOTS.RECORDS, null) || {};
    const records = emptyRecords();
    for (const level of LEVELS) {
        const entry = raw[level] || {};
        records[level] = {
            best: Number.isFinite(entry.best) && entry.best > 0 ? Math.floor(entry.best) : 0,
            wins: Number.isFinite(entry.wins) && entry.wins > 0 ? Math.floor(entry.wins) : 0,
        };
    }
    records.streak = Number.isFinite(raw.streak) && raw.streak > 0 ? Math.floor(raw.streak) : 0;
    records.bestStreak = Number.isFinite(raw.bestStreak) && raw.bestStreak > 0 ? Math.floor(raw.bestStreak) : 0;
    return records;
}

/**
 * 记录一局结果。返回落库后的战绩与这一局刷新的纪录（用于结算面板）。
 */
export function recordResult({ level, won, moves }) {
    const records = loadRecords();
    const entry = records[level];
    const firstWin = won && entry.wins === 0;
    let newBest = false;
    if (won) {
        entry.wins += 1;
        newBest = entry.best > 0 && moves < entry.best;
        if (!entry.best || moves < entry.best) entry.best = moves;
        records.streak += 1;
        records.bestStreak = Math.max(records.bestStreak, records.streak);
    } else {
        records.streak = 0;
    }
    STORE.set(SLOTS.RECORDS, records);
    return { records, newBest, firstWin };
}
