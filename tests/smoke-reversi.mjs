#!/usr/bin/env node
/**
 * smoke-reversi — 翻转棋整局冒烟（真实点击，AI 走真 Worker）
 *   ① 困难档：玩家落子 → AI 应手；搜索期间主线程不冻结
 *   ② 搜索途中退回菜单再开局：旧搜索的结果不落到新棋盘
 *   ③ 人机局跳过回合时说「你 / AI」
 *   ④ 获胜：连胜写盘、提交一次；刷新后连胜仍在；落败归零
 *   ⑤ 复制按钮不丢 SVG；双人模式能轮流落子
 */
import { captureClipboard, checkCopyButton, createSmoke, sleep, text, visible } from './lib/smoke-page.mjs';

const smoke = await createSmoke('smoke-reversi');
const { check } = smoke;
const read = page => page.evaluate(() => {
    const g = window.rvGame;
    return { state: g.state, turn: g.turn, discs: g.board.reduce((n, v) => n + (v ? 1 : 0), 0) };
});
const myTurn = page => page.waitForFunction(() => window.rvGame.turn === 1
    && window.rvGame.state === 'playing' && document.querySelector('.rv-cell.legal'), { timeout: 9000 });
/** 用一盘摆好的终局走真实 gameOver 流程 */
const settle = (page, winner) => page.evaluate(color => {
    const g = window.rvGame;
    g.clearTimeouts();
    g.board.fill(color);
    g.beginTurn();
}, winner);

try {
    const { page, posts } = await smoke.open('reversi.html', { handle: 'rvGame' });
    check(page.workers().length === 0, '① 打开页面不预先占用 Worker');
    await page.click('[data-mode="ai"]');
    await page.click('[data-diff="hard"]');
    await page.click('#rv-btn-play');
    await page.evaluate(() => {
        window.__gap = 0;
        let last = performance.now();
        const tick = now => { window.__gap = Math.max(window.__gap, now - last); last = now; requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
        window.__searches = 0;
        const { pick } = window.rvGame.ai;
        window.rvGame.ai.pick = (...args) => { window.__searches++; return pick(...args); };
    });
    for (let turn = 0; turn < 3; turn++) {
        await myTurn(page);
        await page.click('.rv-cell.legal');
    }
    await myTurn(page);
    const mid = await read(page);
    const load = await page.evaluate(() => ({ gap: Math.round(window.__gap), searches: window.__searches }));
    check(mid.discs === 10 && load.searches === 3, '① 三个回合：玩家与 AI 各落三子', { mid, load });
    check(page.workers().length === 1 && load.gap < 400, '① 搜索在 Worker 里跑，主线程不冻结', { ...load, workers: page.workers().length });

    await page.click('.rv-cell.legal');
    await page.waitForFunction(() => window.__searches === 4, { timeout: 4000 });
    await page.evaluate(() => { window.rvGame.showStart(); });
    await page.click('#rv-btn-play');
    await sleep(2600);
    check((await read(page)).discs === 4, '② 被放弃的搜索不会落到新棋盘', await read(page));

    const pass = await page.evaluate(() => {
        const g = window.rvGame;
        g.clearTimeouts();
        g.board.fill(1);
        g.board[0] = 0; g.board[1] = 1; g.board[2] = 2; // 白可下 0，黑无处可落
        g.turn = 1;
        g.beginTurn();
        return document.getElementById('rv-toast').textContent;
    });
    check(/You/.test(pass) && !/Black/.test(pass), '③ 跳过回合时说 You 而不是 Black', pass);

    await page.evaluate(() => { window.rvGame.newGame(); });
    await settle(page, 1);
    check(await visible(page, '#rv-over'), '④ 终局出现结算');
    await sleep(300);
    const sent = posts.filter(p => p.url.includes('game-scores')).map(p => p.body);
    check(sent.length === 1 && sent[0].score === 1, '④ 获胜提交一次连胜', sent);
    await captureClipboard(page);
    await checkCopyButton(page, check, '#rv-btn-copy');
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.rvGame));
    check(await page.evaluate(() => window.rvGame.streak) === 1 && /1/.test(await text(page, '#rv-streak-line')), '④ 刷新后连胜仍在');
    await page.click('#rv-btn-play');
    await settle(page, 1);
    check(await page.evaluate(() => window.rvGame.streak) === 2, '④ 再胜一局连胜接着涨');
    await page.click('#rv-btn-again');
    await settle(page, 2);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.rvGame));
    check(await page.evaluate(() => window.rvGame.streak) === 0, '④ 落败后连胜归零并写盘');

    await page.click('[data-mode="2p"]');
    await page.click('#rv-btn-play');
    await page.click('.rv-cell.legal');
    await page.waitForFunction(() => window.rvGame.turn === 2 && document.querySelector('.rv-cell.legal'), { timeout: 4000 });
    await page.click('.rv-cell.legal');
    check((await read(page)).discs === 6 && page.workers().length === 0, '⑤ 双人模式轮流落子，不启动 AI', await read(page));
} catch (error) {
    smoke.fail(error);
}
await smoke.done();
