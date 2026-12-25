#!/usr/bin/env node
/**
 * smoke-planet-merge — 星球合成整局冒烟（真实指针 / 键盘）
 *   ① 菜单 → 点「无尽」开局；鼠标悬停即瞄准、点击投放
 *   ② 键盘：方向键瞄准、空格投放；焦点在静音钮上时空格不投放
 *   ③ 连锁倍率得分是整数
 *   ④ 结算：最高分落盘、只向 alltime / daily 两榜各提交一次；结算页切静音不丢战绩行
 *   ⑤ 复制按钮不丢 SVG；再来一局清零；刷新后记录仍在
 *   ⑥ 触屏：拖动瞄准、松手投放（手指移动但未按下不存在）
 */
import { captureClipboard, checkCopyButton, createSmoke, sleep, text, visible } from './lib/smoke-page.mjs';

const smoke = await createSmoke('smoke-planet-merge');
const { check } = smoke;
const read = page => page.evaluate(() => {
    const g = window.planetMergeGame;
    return { state: g.state, aim: g.aimX, bodies: g.bodies.length, score: g.score, can: g.canDrop };
});
const canDrop = page => page.waitForFunction(() => window.planetMergeGame.canDrop, { timeout: 3000 });

try {
    const { page, posts } = await smoke.open('planet-merge.html', { handle: 'planetMergeGame' });
    check(await visible(page, '#pm-start') && !await visible(page, '#pm-over'), '① 开局前只见开始菜单');
    await page.click('#pm-btn-endless');
    check((await read(page)).state === 'playing' && !await visible(page, '#pm-start'), '① 点「无尽」进入对局');

    const box = await (await page.$('#pm-canvas')).boundingBox();
    const at = ratio => [box.x + box.width * ratio, box.y + box.height * 0.3];
    await page.mouse.move(...at(0.25));
    const left = (await read(page)).aim;
    await page.mouse.move(...at(0.75));
    const hover = await read(page);
    check(left < 160 && hover.aim > 260 && hover.bodies === 0, '① 鼠标悬停即瞄准，不投放', { left, hover });
    await page.mouse.click(...at(0.5));
    check((await read(page)).bodies === 1, '① 点击投放一颗');

    await canDrop(page);
    const before = (await read(page)).aim;
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
    const moved = (await read(page)).aim;
    check(moved < before - 20, '② 方向键移动瞄准', { before, moved });
    await page.keyboard.press('Space');
    check((await read(page)).bodies === 2, '② 空格投放');
    await canDrop(page);
    await page.focus('#pm-mute-btn');
    await page.keyboard.press('Space');
    check((await read(page)).bodies === 2, '② 焦点在静音钮上时空格只切静音');
    await page.keyboard.press('Space');

    const gained = await page.evaluate(() => {
        const g = window.planetMergeGame;
        const pair = () => [{ tier: 5, x: 200, y: 300, vx: 0, vy: 0 }, { tier: 5, x: 210, y: 300, vx: 0, vy: 0 }];
        for (let i = 0; i < 4; i++) g.handleMerge(...pair());
        const { score } = g;
        g.endGame();
        return score;
    });
    check(gained > 0 && Number.isInteger(gained), '③ 连锁倍率下得分仍是整数', gained);

    check(await visible(page, '#pm-over'), '④ 结算浮层出现');
    const lines = () => page.$$eval('#pm-over-score, #pm-over-best, #pm-over-max, #pm-over-suns, #pm-over-merges', nodes => nodes.map(n => n.textContent.trim()));
    const shown = await lines();
    check(shown.every(Boolean), '④ 战绩行都有内容', shown);
    await page.click('#pm-mute-btn');
    check(JSON.stringify(await lines()) === JSON.stringify(shown), '④ 结算页切静音不清空战绩', await lines());
    await sleep(300);
    const boards = posts.filter(p => p.url.includes('game-scores')).map(p => p.body);
    check(boards.length === 2 && boards.every(b => b.score === gained) && new Set(boards.map(b => b.game)).size === 2,
        '④ 两个榜各提交一次、分数一致', boards);

    const copied = await captureClipboard(page);
    await checkCopyButton(page, check, '#pm-btn-copy');
    check((await copied()).includes(gained.toLocaleString('en-US')), '⑤ 复制文案含本局得分');
    await page.click('#pm-btn-again');
    const fresh = await read(page);
    check(fresh.state === 'playing' && fresh.score === 0 && fresh.bodies === 0, '⑤ 再来一局：清零重开', fresh);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.planetMergeGame));
    check(await page.evaluate(() => window.planetMergeGame.best) === gained
        && (await text(page, '#pm-best-line')).includes(gained.toLocaleString('en-US')), '⑤ 刷新后最高分仍在');

    const phone = (await smoke.open('planet-merge.html', { handle: 'planetMergeGame', width: 390, height: 664, mobile: true, lang: 'zh' })).page;
    await phone.tap('#pm-btn-endless');
    const field = await (await phone.$('#pm-canvas')).boundingBox();
    const touch = await phone.touchscreen.touchStart(field.x + field.width * 0.3, field.y + field.height * 0.4);
    const start = await read(phone);
    await touch.move(field.x + field.width * 0.7, field.y + field.height * 0.4);
    const dragged = await read(phone);
    await touch.end();
    check(start.bodies === 0 && dragged.bodies === 0 && dragged.aim > start.aim + 100 && (await read(phone)).bodies === 1,
        '⑥ 触屏拖动瞄准、松手投放', { start, dragged });
} catch (error) {
    smoke.fail(error);
}
await smoke.done();
