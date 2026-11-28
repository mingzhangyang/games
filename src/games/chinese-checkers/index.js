import { onReady } from '../../platform/boot.js';
import { createI18nBinder } from '../../platform/i18n/bindings.js';
import { getLang } from '../../platform/site-settings.js';
import { ICONS } from '../../platform/icons.js';
import { mountGameRuntime } from '../../platform/runtime/game-runtime.js';
import { bindDrawerPauseOwnership } from '../../platform/runtime/pause-ownership.js';
import { mountScoreboardDialog } from '../../platform/scoreboard-dialog.js';
import { LANGUAGES } from './i18n.js';
import { CheckersGame } from './runtime.js';
import { LEVELS } from './storage.js';

export { CheckersGame } from './runtime.js';
export { HOLES, HOLE_COUNT } from './model/board.js';

const BOARD_KEYS = {
    easy: 'chinese-checkers-easy',
    medium: 'chinese-checkers-medium',
    hard: 'chinese-checkers-hard',
};

onReady(() => {
    const getText = () => LANGUAGES[getLang()] || LANGUAGES.en;
    const i18n = createI18nBinder({ getLang, tables: LANGUAGES });
    i18n.apply();

    let game = null;
    const scoreboard = mountScoreboardDialog({
        boards: LEVELS.map(level => ({
            id: level,
            key: BOARD_KEYS[level],
            label: { en: LANGUAGES.en[`${level}Board`], zh: LANGUAGES.zh[`${level}Board`] },
            description: { en: LANGUAGES.en.boardDesc, zh: LANGUAGES.zh.boardDesc },
        })),
        triggers: [{ selector: '#ck-leaderboard-btn', icon: true }],
        onOpen: () => game?.pauseQuiet(),
        onClose: () => game?.resumeQuiet(),
    });

    game = new CheckersGame({
        getText,
        i18n,
        onResult: ({ level, moves }) => { void scoreboard.submit({ boardId: level, score: moves }); },
    });
    window.ckGame = game;

    const interruptions = bindDrawerPauseOwnership(game, {
        // 只恢复「本来在跑、被这次中断暂停下来的」那一局
        canResume: current => current.state === 'playing' && current.paused,
        autoResumeOnForeground: true,
    });

    window.ckRuntime = mountGameRuntime({
        self: 'chinese-checkers.html',
        game,
        frame: {},
        more: '#ckSideMore',
        drawer: {
            idPrefix: 'ck',
            onAcquire: interruptions.onAcquire,
            onRelease: interruptions.onRelease,
            isBusy: () => game.isRunning(),
            ICONS,
            getText,
        },
        chrome: { owns: ['home', 'sound'], getText },
    });

    window.addEventListener('site-settings:changed', () => game.applyLanguage());
});
