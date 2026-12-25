#!/usr/bin/env node
/**
 * smoke-minesweeper — 扫雷整局冒烟（真实点击 / 右键 / 键盘 / 触屏长按）
 *   ① 开局首击安全；右键插旗；暂停时插旗与快开都无效
 *   ② 键盘：整盘一个 Tab 停靠点，方向键移动、F 插旗、回车翻开；读屏名称不泄露雷
 *   ③ 踩雷：结算、表情停在 💀、复制文案不冒充「通关」、不提交成绩
 *   ④ 通关：成绩 = 计时牌 = 复制文案，只提交一次，刷新后最佳仍在
 *   ⑤ 触屏长按 + contextmenu 只切换一次旗
 */
import { captureClipboard, createSmoke, sleep, text, visible } from './lib/smoke-page.mjs';

const smoke = await createSmoke('smoke-minesweeper');
const { check } = smoke;
const cell = i => `.ms-cell[data-i="${i}"]`;
const flags = page => page.evaluate(() => window.msGame.flagCount);
const findCell = (page, mine) => page.evaluate(wanted => {
    const g = window.msGame;
    return g.mineGrid.findIndex((value, i) => Boolean(value) === wanted && g.stateGrid[i] === 0);
}, mine);
const scorePosts = posts => posts.filter(p => p.url.includes('game-scores')).map(p => p.body);

try {
    const { page, posts } = await smoke.open('minesweeper.html', { handle: 'msGame' });
    await page.click('#ms-btn-play');
    await page.click(cell(40));
    const opened = await page.evaluate(() => ({ state: window.msGame.state, n: window.msGame.revealedCount, placed: window.msGame.placed }));
    check(opened.placed && opened.n >= 9 && opened.state !== 'lost', '① 首击安全并展开一片', opened);

    const mine = await findCell(page, true);
    await page.click(cell(mine), { button: 'right' });
    check(await flags(page) === 1 && await text(page, cell(mine)) === '🚩', '① 右键插旗');
    await page.click('#ms-btn-pause');
    check(await visible(page, '#ms-pause-overlay'), '① 暂停浮层出现');
    const paused = await page.evaluate(i => {
        const g = window.msGame;
        const before = [g.flagCount, g.revealedCount];
        g.toggleFlag(i);
        g.stateGrid.forEach((state, c) => { if (state === 1) g.handleChord(c); });
        return before[0] === g.flagCount && before[1] === g.revealedCount && g.state === 'playing';
    }, mine);
    check(paused, '① 暂停时插旗与快开都无效');
    await page.click('#ms-btn-pause');
    check(!await visible(page, '#ms-pause-overlay'), '① 再点暂停钮继续');
    const hide = hidden => page.evaluate(value => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
        document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await hide(true);
    await hide(false);
    check(await visible(page, '#ms-pause-overlay'), '① 切后台回来停在暂停遮罩');
    await page.click('#ms-pause-overlay');
    check(await page.evaluate(() => !window.msGame.paused) && !await visible(page, '#ms-pause-overlay'), '① 点遮罩继续，不会卡死');
    await page.keyboard.press('p');
    const byKey = await visible(page, '#ms-pause-overlay');
    await page.keyboard.press('p');
    check(byKey && !await visible(page, '#ms-pause-overlay'), '① P 键暂停 / 继续');

    const stops = await page.$$eval('.ms-cell', nodes => nodes.filter(n => n.tabIndex === 0).length);
    check(stops === 1, '② 整盘只有一个 Tab 停靠点', stops);
    await page.focus(cell(mine));
    await page.keyboard.press('f');
    check(await flags(page) === 0, '② F 取消插旗');
    const names = await page.evaluate(() => {
        const g = window.msGame;
        const labelOf = wanted => g.cellEls.filter((_, i) => g.stateGrid[i] === 0 && Boolean(g.mineGrid[i]) === wanted)
            .map(el => el.getAttribute('aria-label').split(',').pop().trim());
        return { mines: [...new Set(labelOf(true))], safe: [...new Set(labelOf(false))] };
    });
    check(names.mines.length === 1 && String(names.mines) === String(names.safe), '② 未翻开的格子读屏名称一致，不泄露雷', names);
    await page.focus(cell(40));
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    const cols = await page.evaluate(() => window.msGame.cols);
    check(await page.evaluate(() => Number(document.activeElement.dataset.i)) === 41 + cols, '② 方向键在盘内移动焦点');
    const safe = await findCell(page, false);
    const revealed = await page.evaluate(() => window.msGame.revealedCount);
    await page.focus(cell(safe));
    await page.keyboard.press('Enter');
    check(await page.evaluate(() => window.msGame.revealedCount) > revealed, '② 回车翻开');

    const copied = await captureClipboard(page);
    if (await page.evaluate(() => window.msGame.state) === 'playing') {
        await page.click(cell(await findCell(page, true)));
    }
    check(await visible(page, '#ms-result') && await text(page, '#ms-face') === '💀', '③ 踩雷即结算，表情停在 💀');
    await page.click('#ms-btn-copy');
    await page.waitForFunction(() => window.__copied.length > 0);
    const lost = await copied();
    check(!/Cleared in/.test(lost) && /Hit a mine/.test(lost) && !/best: 0/i.test(lost), '③ 失败的复制文案不冒充通关', lost);
    await page.click('#ms-btn-close');
    const box = await (await page.$(cell(0))).boundingBox();
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.mouse.down();
    const pressed = await text(page, '#ms-face');
    await page.mouse.up();
    check(pressed === '💀', '③ 结束后再点棋盘表情不变', pressed);
    await sleep(200);
    check(scorePosts(posts).length === 0, '③ 踩雷不提交成绩');

    await page.click('#ms-face');
    await page.click(cell(40));
    await page.evaluate(() => { window.msGame.startTs -= 12_700; }); // 12.7s：向下取整与四舍五入不同
    for (let guard = 0; guard < 80; guard++) {
        if (await page.evaluate(() => window.msGame.state) !== 'playing') break;
        await page.click(cell(await findCell(page, false)));
    }
    const won = await page.evaluate(() => ({ state: window.msGame.state, elapsed: window.msGame.elapsed, timer: document.getElementById('ms-timer').textContent }));
    check(won.state === 'won' && Number(won.timer) === won.elapsed, '④ 逐格点开通关，计时牌与成绩一致', won);
    await sleep(300);
    const sent = scorePosts(posts);
    check(sent.length === 1 && sent[0].score === won.elapsed, '④ 只提交一次成绩', sent);
    await page.click('#ms-btn-copy');
    await page.waitForFunction(() => window.__copied.length > 1);
    check((await copied()).includes(`Cleared in: ${won.elapsed}s`), '④ 通关文案含用时', await copied());
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.msGame));
    check(await page.evaluate(best => document.body.textContent.includes(`${best}s`), won.elapsed), '④ 刷新后最佳用时仍在');

    const phone = (await smoke.open('minesweeper.html', { handle: 'msGame', width: 390, height: 664, mobile: true, lang: 'zh' })).page;
    await phone.tap('#ms-btn-play');
    const target = await (await phone.$(cell(10))).boundingBox();
    const touch = await phone.touchscreen.touchStart(target.x + target.width / 2, target.y + target.height / 2);
    await sleep(420);
    // 真机在长按约 500ms 时会再派发一次 contextmenu，无头浏览器不会：在这里补上
    await phone.$eval(cell(10), node => node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    const held = await flags(phone);
    await touch.end();
    await sleep(80);
    check(held === 1 && await flags(phone) === 1 && await phone.evaluate(() => window.msGame.revealedCount) === 0,
        '⑤ 触屏长按只插一面旗，松手不翻开', { held });
} catch (error) {
    smoke.fail(error);
}
await smoke.done();
