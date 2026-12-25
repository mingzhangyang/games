#!/usr/bin/env node
/**
 * smoke-word-daily — 每日猜词整局冒烟（真实键入）
 *   ① 猜一词 → 刷新：进度还在；首页 Daily Hub 的完成键不提前写入
 *   ② 翻牌途中换到成语模式：不污染成语题；换回来仍接着原局面
 *   ③ 猜中 → 结算只上报一次，mode 是 Worker 认得的 en-5；刷新后保持已完成
 *   ④ 最后一手提交后立刻关页：重开时补上结算
 *   ⑤ 断签：统计面板显示当前连胜（0），不是存档里的旧值
 */
import { appears, createSmoke, sleep, text, visible } from './lib/smoke-page.mjs';

const smoke = await createSmoke('smoke-word-daily');
const { check } = smoke;
const seenHelp = { wd_lang_mode: 'en' };
const read = page => page.evaluate(() => {
    const g = window.wordDailyGame;
    return { rows: g.rows.map(r => r.word), status: g.status, mode: g.langMode, answer: g.answer };
});
const dailyKeys = page => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('wd_daily_')));
const settled = page => page.waitForFunction(() => !window.wordDailyGame.revealing, { timeout: 6000 });
const reopen = async page => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.wordDailyGame));
};
async function openGame(storage = {}) {
    const session = await smoke.open('word-daily.html', { handle: 'wordDailyGame', storage: { ...seenHelp, ...storage } });
    if (await visible(session.page, '#wd-help-modal')) await session.page.click('#wd-help-close');
    return session;
}
async function guess(page, word) {
    await page.click('#wd-input', { clickCount: 3 });
    await page.type('#wd-input', word);
    await page.keyboard.press('Enter');
}
const wrongWord = page => page.evaluate(() => ['crane', 'slate', 'about'].find(w => w !== window.wordDailyGame.answer));

try {
    const { page, posts } = await openGame();
    const first = await wrongWord(page);
    await guess(page, first);
    await settled(page);
    await reopen(page);
    const restored = await read(page);
    check(restored.status === 'playing' && restored.rows.join() === first, '① 刷新后接着猜', restored);
    check(await page.$eval('#wd-board', (board, word) => board.textContent.replace(/\s/g, '').toLowerCase().startsWith(word), first), '① 已猜的一行画回棋盘');
    check((await dailyKeys(page)).length === 0, '① 未完成时不写 wd_daily_*', await dailyKeys(page));

    const second = await page.evaluate(used => ['crane', 'slate', 'about', 'money'].find(w => w !== window.wordDailyGame.answer && w !== used), first);
    await guess(page, second);
    await page.click('#wd-btn-lang');
    await sleep(2200);
    const zh = await read(page);
    check(await visible(page, '#wd-btn-lang') && await visible(page, '#wd-btn-practice') && !await visible(page, '#wd-diff-dd'),
        '② 成语模式仍能切回单词 / 进练习，只隐藏字母数选择器');
    check(zh.mode === 'zh' && zh.rows.length === 0 && zh.status === 'playing', '② 翻牌途中换模式，成语题保持干净', zh);
    await page.click('#wd-btn-lang');
    const back = await read(page);
    check(back.rows.join() === `${first},${second}` && back.status === 'playing', '② 换回单词模式接着原局面', back);

    await guess(page, back.answer);
    await page.waitForFunction(() => window.wordDailyGame.status === 'won', { timeout: 6000 });
    await sleep(200);
    const reports = posts.filter(p => p.url.includes('word-daily-stats')).map(p => p.body);
    check(reports.length === 1 && reports[0].mode === 'en-5' && reports[0].win === true && reports[0].rows === 3, '③ 只上报一次，mode=en-5', reports);
    check((await dailyKeys(page)).length > 0, '③ 完成后写入 wd_daily_*');
    await reopen(page);
    check((await read(page)).status === 'won' && await appears(page, '#wd-end-panel'), '③ 刷新后保持已完成');
    await page.click('#wd-btn-stats');
    check(await text(page, '#wd-st-cur') === '1', '③ 连胜显示 1', await text(page, '#wd-st-cur'));

    const cut = await openGame();
    const { answer } = await read(cut.page);
    await guess(cut.page, answer);
    await reopen(cut.page);
    const late = await read(cut.page);
    await sleep(200);
    check(late.status === 'won' && late.rows.length === 1 && (await dailyKeys(cut.page)).length > 0, '④ 翻牌途中关页，重开补上结算', late);
    check(cut.posts.filter(p => p.url.includes('word-daily-stats')).length === 1, '④ 补结算也只上报一次');

    const lapsed = await openGame({
        wd_history_en: JSON.stringify({ '2026-01-02': 3 }),
        wd_stats_en: JSON.stringify({ played: 5, wins: 5, curStreak: 5, maxStreak: 5, dist: [0, 0, 5, 0, 0, 0] }),
    });
    await lapsed.page.click('#wd-btn-stats');
    check(await text(lapsed.page, '#wd-st-cur') === '0' && await text(lapsed.page, '#wd-st-max') === '5',
        '⑤ 断签后当前连胜为 0，最高连胜保留', [await text(lapsed.page, '#wd-st-cur'), await text(lapsed.page, '#wd-st-max')]);
} catch (error) {
    smoke.fail(error);
}
await smoke.done();
