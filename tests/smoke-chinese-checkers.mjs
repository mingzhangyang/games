#!/usr/bin/env node
/**
 * smoke-chinese-checkers — 中国跳棋的真实输入冒烟（需 dist 产物 + Chrome）
 *
 * 走真实输入链（点击 / 键盘），只断言玩家看得见的东西：
 *   ① 开局：菜单可见、121 个孔、20 枚棋子入局、回合与状态条文案、无 pageerror
 *   ② 选子：点自己的棋子出现落点标记；Esc 取消选择
 *   ③ 一步走：点高亮落点 → 步数 +1 → AI 应手 +1 → 回合回到人；撤销把盘面恢复原样
 *   ④ 连跳：棋盘上摆一条隔一枚的斜列 → 一次行棋跨多枚棋子；中途「结束连跳」交回合
 *   ⑤ 排行榜：弹窗打开即暂停、关闭后继续
 *   ⑥ 结算：浮层文案 + 本机战绩写入 + 只提交一次成绩（boardId / 分数 = 步数）+ 连胜
 *   ⑦ 英文 + 浅色：文案无 {占位符}，主题色真的换了
 *   ⑧ 手机（390×664 触屏）：菜单与棋盘都在首屏内、无横向滚动、统计抽屉暂停 / 恢复
 *
 * 用法：node tests/lib/run-smoke-dist.mjs tests/smoke-chinese-checkers.mjs
 */
import puppeteer from 'puppeteer-core';
import { CHROME_PATH, LAUNCH_ARGS } from './lib/browser.mjs';

const BASE = process.argv.find(arg => arg.startsWith('http')) || 'http://127.0.0.1:8899';
const passes = [];
const fails = [];
const check = (ok, label, detail = '') => {
    if (ok) passes.push(label);
    else fails.push(`${label}${detail ? ' —— ' + detail : ''}`);
    console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? '  (' + detail + ')' : ''}`);
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const PLACEHOLDER = /\{\w+\}/;

const browser = await puppeteer.launch({ executablePath: CHROME_PATH, headless: 'new', args: LAUNCH_ARGS });

async function open({ width = 1280, height = 900, mobile = false, lang = 'zh', theme = 'dark', scores = null } = {}) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(String(error.message || error).split('\n')[0]));
    page.on('console', message => {
        if (message.type() !== 'error') return;
        const text = message.text().split('\n')[0];
        if (/sw-register|analytics\.js|favicon|404|Failed to load resource|ERR_/i.test(text)) return;
        errors.push('console: ' + text);
    });
    if (scores) {
        await page.setRequestInterception(true);
        page.on('request', request => {
            const url = request.url();
            if (!url.startsWith('https://game-scores.orangely.workers.dev/')) { void request.continue(); return; }
            if (request.method() === 'POST') scores.posts.push(JSON.parse(request.postData() || '{}'));
            else scores.gets.push(new URL(url).searchParams.get('game'));
            void request.respond({
                status: 200,
                contentType: 'application/json',
                headers: {
                    'access-control-allow-origin': '*',
                    'access-control-allow-methods': 'GET,POST,OPTIONS',
                    'access-control-allow-headers': 'Content-Type',
                },
                body: request.method() === 'POST' ? '{"ok":true}' : '[]',
            });
        });
    }
    await page.setViewport({ width, height, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile });
    await page.setBypassServiceWorker(true);
    await page.evaluateOnNewDocument((l, t) => {
        try {
            localStorage.clear();
            localStorage.setItem('site_lang', l);
            localStorage.setItem('site_theme', t);
            localStorage.setItem('site_muted', '1');
        } catch { /* 隐私模式 */ }
        window.__tracked = [];
        Object.defineProperty(window, 'hubTrack', {
            configurable: true,
            get: () => (game, event) => window.__tracked.push(`${game}:${event}`),
            set: () => {},
        });
    }, lang, theme);
    await page.goto(`${BASE}/chinese-checkers.html`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => !!window.ckGame?.el?.board, { timeout: 15000 });
    return { page, errors };
}

const snapshot = page => page.evaluate(() => {
    const visible = id => {
        const node = document.getElementById(id);
        return Boolean(node) && !node.classList.contains('hidden');
    };
    const game = window.ckGame;
    return {
        state: game.state,
        turn: game.turn,
        moves: game.moves.slice(),
        level: game.level,
        mode: game.mode,
        pieces: document.querySelectorAll('.ck-piece').length,
        own: document.querySelectorAll('.ck-hole.is-own').length,
        marks: {
            step: document.querySelectorAll('.ck-hole.is-step').length,
            jump: document.querySelectorAll('.ck-hole.is-jump').length,
            selected: document.querySelectorAll('.ck-hole.is-selected').length,
        },
        turnText: document.querySelector('#ck-turn').textContent.trim(),
        status: document.querySelector('#ck-stage-status').innerText.replace(/\s+/g, '|'),
        start: visible('ck-start'),
        over: visible('ck-over'),
        endTurn: visible('ck-end-turn'),
        undo: visible('ck-undo'),
        chain: Boolean(game.chain),
        focused: document.activeElement?.dataset?.hole ?? null,
    };
});

const holes = page => page.$$('.ck-hole');

/** 点第 index 个孔（DOM 顺序 = 孔序号）。 */
const tapHole = (page, index) => page.evaluate(i => {
    document.querySelectorAll('.ck-hole')[i].click();
}, index);

const waitIdle = page => page.waitForFunction(() => !window.ckGame.busy, { timeout: 8000 });

try {
    /* ① 开局菜单 */
    const scores = { posts: [], gets: [] };
    const desk = await open({ scores });
    const boot = await snapshot(desk.page);
    check(boot.start && boot.pieces === 20, '菜单背后摆好开局阵型（20 枚棋子）', `pieces=${boot.pieces}`);
    check((await holes(desk.page)).length === 121, '棋盘是 121 孔六角星');
    check(await desk.page.evaluate(() => document.querySelectorAll('.ck-hole[aria-label]').length === 121), '每个孔都有读屏标签');
    check(await desk.page.evaluate(() => !document.querySelector('#ck-start').classList.contains('hidden')
        && document.querySelector('#ck-start').querySelector('.ck-menu') !== null), '菜单是一张浮起来的卡');

    /* ② 开始对局 + 选子 + Esc */
    await desk.page.click('#ck-play');
    await sleep(250);
    let state = await snapshot(desk.page);
    check(state.state === 'playing' && state.start === false, '点开始对局进入 playing', state.state);
    check(state.pieces === 20 && state.own === 10, '双方各 10 枚入局，己方 10 枚高亮', `pieces=${state.pieces} own=${state.own}`);
    check(state.turnText.length > 0 && !PLACEHOLDER.test(state.turnText), '回合提示没有 {占位符}', state.turnText);
    check(/0/.test(state.status) && state.status.includes('10'), '状态条显示步数与到位数', state.status);

    const firstOwn = await desk.page.evaluate(() => document.querySelector('.ck-hole.is-own').dataset.hole);
    await tapHole(desk.page, Number(firstOwn));
    state = await snapshot(desk.page);
    check(state.marks.selected === 1 && state.marks.step >= 1, '点自己的棋子高亮可走的一步', `step=${state.marks.step}`);

    await desk.page.keyboard.press('Escape');
    state = await snapshot(desk.page);
    check(state.marks.selected === 0 && state.marks.step === 0, 'Esc 取消选择');

    /* ③ 一步走 + AI 应手 + 撤销 */
    const before = await desk.page.evaluate(() => Array.from(window.ckGame.board));
    await tapHole(desk.page, Number(firstOwn));
    const stepTarget = await desk.page.evaluate(() => document.querySelector('.ck-hole.is-step').dataset.hole);
    await tapHole(desk.page, Number(stepTarget));
    await sleep(300);
    state = await snapshot(desk.page);
    check(state.moves[1] === 1, '点落点后己方步数 +1', `moves=${state.moves.join(',')}`);
    await desk.page.waitForFunction(() => window.ckGame.moves[2] === 1, { timeout: 8000 });
    await waitIdle(desk.page);
    state = await snapshot(desk.page);
    check(state.moves[2] === 1 && state.turn === 1, 'AI 应手并把回合交回来', `moves=${state.moves.join(',')} turn=${state.turn}`);
    check(state.undo === true, 'AI 应手后撤销按钮可用');
    check(state.own === 10, '回合开始时己方 10 枚重新高亮', `own=${state.own}`);

    await desk.page.click('#ck-undo');
    await sleep(200);
    const undone = await desk.page.evaluate(() => Array.from(window.ckGame.board));
    state = await snapshot(desk.page);
    check(undone.every((value, index) => value === before[index]), '撤销把盘面恢复到开局原样');
    check(state.moves[1] === 0 && state.moves[2] === 0, '撤销同时清掉步数', `moves=${state.moves.join(',')}`);

    /* ④ 连跳：隔一枚摆一条横列，验证一次行棋跨多枚 + 结束连跳 */
    const chainStart = await desk.page.evaluate(() => {
        const game = window.ckGame;
        const board = new Uint8Array(121);
        // 第 4 行从 10 起：10,11 占 → 12 空 → 13 占 → 14 空 → 15 占 → 16 空 …
        for (const i of [10, 11, 13, 15]) board[i] = 1;
        game.board = board;
        game.turn = 1;
        game.state = 'playing';
        game.selected = -1;
        game.chain = null;
        game.currentOptions = null;
        game.busy = false;
        game.moves = [0, 0, 0];
        game.drawPieces();
        game.clearMarks();
        game.highlightOwn();
        game.updateActions();
        game.renderTurn();
        return true;
    });
    check(chainStart, '摆好一条可连跳的横列');
    await tapHole(desk.page, 10);
    state = await snapshot(desk.page);
    check(state.marks.jump >= 3, '连跳落点一次性全部标出来', `jump=${state.marks.jump}`);
    await tapHole(desk.page, 12);
    await desk.page.waitForFunction(() => window.ckGame.chain || !window.ckGame.busy, { timeout: 8000 });
    await waitIdle(desk.page);
    state = await snapshot(desk.page);
    const landed = await desk.page.evaluate(() => window.ckGame.board[12] === 1 && window.ckGame.board[10] === 0);
    check(landed && state.chain, '跳到中途落点后进入连跳状态', `chain=${state.chain}`);
    check(state.endTurn === true, '连跳中显示「结束连跳」按钮');
    await desk.page.click('#ck-end-turn');
    await desk.page.waitForFunction(() => window.ckGame.turn === 2, { timeout: 5000 });
    state = await snapshot(desk.page);
    check(state.chain === false && state.turn === 2, '结束连跳后交回合');
    await waitIdle(desk.page);
    state = await snapshot(desk.page);
    check(state.moves[1] === 1, '一次连跳只算一步', `moves=${state.moves.join(',')}`);

    /* ⑤ 排行榜弹窗暂停 / 恢复 */
    await desk.page.evaluate(() => window.ckGame.startGame());
    await sleep(200);
    await desk.page.click('#ck-leaderboard-btn');
    await desk.page.waitForFunction(() => document.querySelector('dialog[data-scoreboard-dialog]')?.open, { timeout: 8000 });
    check(await desk.page.evaluate(() => window.ckGame.paused === true), '排行榜弹窗打开时暂停');
    await desk.page.evaluate(() => document.querySelector('dialog[data-scoreboard-dialog]').close());
    await desk.page.waitForFunction(() => !document.querySelector('dialog[data-scoreboard-dialog]').open, { timeout: 5000 });
    await sleep(200);
    check(await desk.page.evaluate(() => window.ckGame.paused === false), '关闭弹窗后继续');

    /* ⑥ 结算：本机战绩 + 成绩提交 + 连胜 */
    const finish = await desk.page.evaluate(() => {
        const game = window.ckGame;
        game.moves = [0, 7, 7];
        game.finishGame(1);
        return {
            over: !document.querySelector('#ck-over').classList.contains('hidden'),
            verdict: document.querySelector('#ck-over-verdict').textContent.trim(),
            score: document.querySelector('#ck-over-score').textContent.trim(),
            note: document.querySelector('#ck-over-note').textContent.trim(),
            copyIcon: document.querySelector('#ck-copy').innerHTML.includes('<svg'),
            state: game.state,
            records: JSON.parse(localStorage.getItem('game:chinese-checkers:v1:records') || 'null'),
        };
    });
    check(finish.over && finish.state === 'over', '结算浮层出现', finish.state);
    check(finish.verdict.length > 0 && !PLACEHOLDER.test(finish.verdict + finish.note), '结算文案完整', `${finish.verdict} / ${finish.note}`);
    check(/7/.test(finish.score), '结算显示步数', finish.score);
    check(finish.copyIcon, '复制成绩按钮带图标');
    check(finish.records?.medium?.wins === 1 && finish.records?.medium?.best === 7 && finish.records?.streak === 1,
        '本机战绩写入（中等 1 胜、最佳 7 步、连胜 1）', JSON.stringify(finish.records));
    await desk.page.waitForFunction(() => document.querySelector('dialog[data-scoreboard-dialog]')?.open === false, { timeout: 8000 }).catch(() => {});
    await sleep(800);
    check(scores.posts.length === 1, '赢了之后只提交一次成绩', `posts=${scores.posts.length}`);
    const post = scores.posts[0] || {};
    check(/chinese-checkers-medium/.test(JSON.stringify(post)), '成绩提交到中等难度榜', JSON.stringify(post).slice(0, 160));
    check(JSON.stringify(post).includes('7'), '分数 = 步数', JSON.stringify(post).slice(0, 160));
    check(await desk.page.evaluate(() => {
        const again = window.ckGame.startGame();
        void again;
        return window.ckGame.moves.every(value => value === 0) && window.ckGame.state === 'playing';
    }), '再来一局回到干净的 playing');
    check(desk.errors.length === 0, '桌面全程无 pageerror', desk.errors.join(' | '));

    /* ⑦ 英文 + 浅色 */
    const en = await open({ lang: 'en', theme: 'light' });
    await en.page.click('#ck-play');
    await sleep(250);
    const enState = await snapshot(en.page);
    const enText = await en.page.evaluate(() => ({
        brand: document.querySelector('.ck-brand').textContent.trim(),
        turn: document.querySelector('#ck-turn').textContent.trim(),
        howto: document.querySelector('#ck-hint').textContent.trim(),
        theme: document.documentElement.dataset.theme,
        bg: getComputedStyle(document.body).backgroundImage,
    }));
    check(/[a-z]/i.test(enState.turnText) && !PLACEHOLDER.test(enState.turnText + enText.howto), '英文文案完整无占位符', enState.turnText);
    check(/[a-z]/i.test(enText.howto) && enText.brand.length > 0, '英文提示与标题已切换', enText.howto.slice(0, 40));
    check(enText.theme === 'light' && /gradient/.test(enText.bg), '浅色主题生效', enText.theme);
    check(en.errors.length === 0, '英文浅色页面无 pageerror', en.errors.join(' | '));
    await en.page.close();

    /* ⑧ 手机端 */
    const mobile = await open({ width: 390, height: 664, mobile: true });
    const mobMenu = await mobile.page.evaluate(() => {
        const menu = document.querySelector('#ck-start .ck-menu').getBoundingClientRect();
        const board = document.querySelector('.ck-board').getBoundingClientRect();
        return {
            overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            menuInView: menu.top >= 0 && menu.left >= 0 && menu.right <= window.innerWidth,
            boardWidth: Math.round(board.width),
            hole: Math.round(document.querySelectorAll('.ck-hole')[60].getBoundingClientRect().width),
        };
    });
    check(mobMenu.overflowX === 0, '手机没有横向滚动', `overflowX=${mobMenu.overflowX}`);
    check(mobMenu.menuInView, '手机菜单整卡在视口内');
    await mobile.page.tap('#ck-play');
    await sleep(300);
    const mobPlay = await snapshot(mobile.page);
    check(mobPlay.pieces === 20 && mobPlay.own === 10, '手机开局正常', `pieces=${mobPlay.pieces}`);
    check(mobMenu.hole >= 20, '手机孔位够大（≥20px）', `${mobMenu.hole}px`);
    const firstMobileOwn = await mobile.page.evaluate(() => document.querySelector('.ck-hole.is-own').dataset.hole);
    await tapHole(mobile.page, Number(firstMobileOwn));
    const mobileTarget = await mobile.page.evaluate(() => document.querySelector('.ck-hole.is-step')?.dataset.hole ?? null);
    check(mobileTarget !== null, '手机点棋子后出现可走落点');
    if (mobileTarget !== null) {
        await tapHole(mobile.page, Number(mobileTarget));
        await mobile.page.waitForFunction(() => window.ckGame.moves[1] === 1, { timeout: 5000 });
        check(true, '手机点落点完成行棋');
        await waitIdle(mobile.page);
    }
    // 手机顶栏把统计按钮收进「更多」里，用 DOM 点击触发（按钮本身已在溢出菜单中）
    await mobile.page.evaluate(() => document.querySelector('#ckStatsToggle').click());
    await mobile.page.waitForFunction(() => document.querySelector('#ckStatsToggle').getAttribute('aria-expanded') === 'true', { timeout: 5000 }).catch(() => {});
    check(await mobile.page.evaluate(() => window.ckGame.paused === true), '统计抽屉打开时暂停');
    await mobile.page.keyboard.press('Escape');
    await sleep(300);
    check(await mobile.page.evaluate(() => window.ckGame.paused === false), 'Esc 关闭抽屉后继续');
    check(mobile.errors.length === 0, '手机端无 pageerror', mobile.errors.join(' | '));
    await mobile.page.close();
} catch (error) {
    fails.push('执行中断 —— ' + String(error.message || error).split('\n')[0]);
    console.log('  ✗ 执行中断  (' + String(error.message || error).split('\n')[0] + ')');
} finally {
    await browser.close();
}

console.log(`\n${fails.length ? '✗' : '✓'} 中国跳棋冒烟：通过 ${passes.length} 项，失败 ${fails.length} 项`);
for (const fail of fails) console.log('  ✗ ' + fail);
process.exit(fails.length ? 1 : 0);
