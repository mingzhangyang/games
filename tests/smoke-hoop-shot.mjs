#!/usr/bin/env node
/**
 * smoke-hoop-shot — 街机投篮整局冒烟（真实拖拽甩投）
 *   ① 开局 → 按瞄准解甩投命中：得分、连击、换筐后新球就位
 *   ② 得分粒子从筐口中心迸出（左右两种朝向）
 *   ③ 投失 → 结算：最高分落盘、只提交一次；复制按钮不丢 SVG
 *   ④ 上一局遗留的换筐计时器不影响新一局
 *   ⑤ 再来一局清零；刷新后记录仍在
 */
import { captureClipboard, checkCopyButton, createSmoke, sleep, text, visible } from './lib/smoke-page.mjs';

const smoke = await createSmoke('smoke-hoop-shot');
const { check } = smoke;
const read = page => page.evaluate(() => {
    const g = window.hoopShotGame;
    return { state: g.state, score: g.score, streak: g.streak, ready: g.ballReady, hasBall: Boolean(g.ball) };
});

/** 用页面自己的物理扫一遍甩投，取命中区间最宽处的中点（世界坐标拖拽向量） */
const solveShot = page => page.evaluate(() => {
    const g = window.hoopShotGame;
    let made = false;
    g.onScore = () => { made = true; };
    g.onMiss = () => { g.ball = null; };
    const hits = (dx, dy) => {
        made = false;
        g.ball = null;
        g.flick(dx, dy);
        for (let step = 0; step < 600 && g.ball && !made; step++) g.physicsStep(1 / 120);
        return made;
    };
    let best = null;
    for (let dy = -170; dy >= -260; dy -= 6) {
        for (let dx = -140, run = 0; dx <= 141; dx++) {
            if (hits(dx, dy)) { run++; continue; }
            if (run > (best?.run ?? 0)) best = { run, dx: dx - 1 - (run - 1) / 2, dy };
            run = 0;
        }
    }
    delete g.onScore;
    delete g.onMiss;
    Object.assign(g, { ball: null, ballReady: true, launched: false });
    return best;
});

async function fling(page, { dx, dy }) {
    const map = await page.evaluate(() => {
        const r = document.getElementById('hs-canvas').getBoundingClientRect();
        return { x: r.x, y: r.y, k: r.width / 420, w: r.width, h: r.height };
    });
    const from = [map.x + map.w / 2, map.y + map.h * 0.8];
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + dx * map.k, from[1] + dy * map.k, { steps: 4 });
    await page.mouse.up();
}

try {
    const { page, posts } = await smoke.open('hoop-shot.html', { handle: 'hoopShotGame' });
    check(await visible(page, '#hs-start'), '① 开始菜单可见');
    await page.click('#hs-btn-play');
    check((await read(page)).state === 'playing', '① 开局');

    const shot = await solveShot(page);
    check(Boolean(shot), '① 首个篮筐存在可命中的甩投', shot);
    await fling(page, shot);
    await page.waitForFunction(() => window.hoopShotGame.score > 0 || window.hoopShotGame.state === 'gameover', { timeout: 6000 });
    const scored = await read(page);
    check(scored.score > 0 && scored.streak === 1 && scored.state === 'playing', '① 真实甩投命中并得分', scored);
    await page.waitForFunction(() => window.hoopShotGame.ballReady && !window.hoopShotGame.settling, { timeout: 5000 });

    const centred = await page.evaluate(() => {
        const g = window.hoopShotGame;
        const flip = g.hoopFlip;
        const out = [false, true].map(value => {
            g.hoopFlip = value;
            g.particles = [];
            g.spawnScoreParticles();
            return g.particles.every(p => Math.abs(p.x - (g.rimLeft + g.rimRight) / 2) < 0.01);
        });
        g.hoopFlip = flip;
        g.particles = [];
        return out;
    });
    check(centred.every(Boolean), '② 左右朝向的得分粒子都从筐口中心迸出', centred);

    await fling(page, { dx: 0, dy: -60 }); // 力道不足，必失
    await page.waitForFunction(() => window.hoopShotGame.state === 'gameover', { timeout: 8000 });
    check(await visible(page, '#hs-over') && Number(await text(page, '#hs-over-score')) === scored.score, '③ 投失即结算，分数一致');
    await sleep(300);
    const sent = posts.filter(p => p.url.includes('game-scores')).map(p => p.body);
    check(sent.length === 1 && sent[0].game === 'hoop-shot' && sent[0].score === scored.score, '③ 只提交一次成绩', sent);
    await captureClipboard(page);
    await checkCopyButton(page, check, '#hs-btn-copy');

    const stale = await page.evaluate(async () => {
        const g = window.hoopShotGame;
        g.startGame();
        g.ball = { x: 100, y: 200, vx: 0, vy: 1, rimTouched: true };
        g.onScore(g.ball);              // 排下上一局的换筐计时器
        g.goHome();
        g.startGame();
        g.flick(0, -300);
        const mine = g.ball;
        g.stopLoop();
        await new Promise(resolve => setTimeout(resolve, 1500));
        const kept = g.ball === mine;
        g.ball = null; g.ballReady = true;
        g.ensureLoop();
        return kept;
    });
    check(stale, '④ 上一局的换筐计时器不会收走新一局在飞的球');

    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.hoopShotGame));
    check(await page.evaluate(() => window.hoopShotGame.best) === scored.score, '⑤ 刷新后最高分仍在');
    await page.click('#hs-btn-play');
    const fresh = await read(page);
    check(fresh.score === 0 && fresh.ready && fresh.state === 'playing', '⑤ 新一局从零开始', fresh);
} catch (error) {
    smoke.fail(error);
}
await smoke.done();
