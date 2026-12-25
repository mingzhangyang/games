// 顶栏/页脚槽位契约校验：node tests/verify-chrome.mjs [baseUrl] [--shots <dir>]
// 耗时随注册表页数线性增长（本机 29 页 × 2 视口 × 2 语言 ≈ 120s），并行跑套件时会被
// 通用 180s 上限压到超时 —— 和 verify-stats-drawer 一样显式声明预算。
// verify-all: timeout=300000
//
// 断言（每页 × 移动 390 / 桌面 1280 × zh / en）：
//   ① 顶栏三槽位齐全；右簇通用钮顺序 = stats → pause → sound
//   ② home / sound / pause 的 title 与 aria-label 非空，且随语言变化
//   ③ 页脚在 390 宽下**可见**且 hint 非空；页脚不得再包含 data-chrome 控件或 More nav
//   ④ 游戏页**不得**出现语言钮（2026-09-21 语言切换 UI 收敛到首页 index.html；
//      历史上的「点一次语言钮 UI 必须换语言」断言随 UI 一起移除）
//   ⑤ 点一次静音钮，site_muted 真的翻转（挡住"页面与 chrome 各挂一个 handler
//      导致一次点击切换两次 = 净效果为零"这个最隐蔽的回归）。首屏（开始界面）下
//      先做 elementFromPoint 命中测试，再用 page.mouse 真实点击：element.click()
//      会绕开遮挡 —— reversi / minesweeper 的全屏开始层曾整个盖住顶栏。
//   ⑥ 整轮无 pageerror
//   ⑦ 点一次**顶栏**首页钮，必须真的导航回 index.html。顶栏 home 多为无 href 的
//      <button>，跳转完全依赖 chrome（owns 含 'home'）或页面自绑 —— §② 只查标签，
//      查不出「按钮是死的」。bond-forge / silk-dew 曾双双中招（footer 的 <a> 天然
//      可用，所以用户只见顶栏坏）。每页只测一次、且是本轮最后一个操作（会真的离开页面）。
//   ⑧ 首屏可见的 game overlay 不得再塞一个 Home 链接。顶栏已经提供 Home，
//      两者叠在同一屏会出现 tower-defense / reversi / minesweeper / needle-awn 的重复 Home。
//   ⑨ 全页只能有一个声音开关：顶栏 data-chrome="sound"。开始菜单底部曾各自再挂一颗
//      xx-start-mute（lumen 等 15 页），同一个开关出现两处。按运行时 DOM 计数，
//      运行时插入的副本也逃不掉。
//
// ⚠️ 语言存储键是 site_lang（src/platform/site-settings.js 的 LANG_KEY），不是 'lang'。
//    游戏页只读不写：语言切换入口只在首页，boot 时的 site_lang 决定本页初始语言。
import puppeteer from 'puppeteer-core';
import { CHROME_PATH, LAUNCH_ARGS } from './lib/browser.mjs';
import { keepPage, exitIfNoPages } from './lib/page-filter.mjs';
import { registry } from './lib/registry.mjs';
import { watchBoot } from './lib/page-boot.mjs';

const CHROME = CHROME_PATH;
const args = process.argv.slice(2);
const BASE = args.find(a => a.startsWith('http')) || 'http://127.0.0.1:8899';

// 顶栏契约页 = 挂了 topbar cap 的游戏（tank-battle / math-rain 化外，见 docs/backlog）
const PAGES = registry.withCap('topbar').map(g => g.id).filter(keepPage);
exitIfNoPages(PAGES, 'verify-chrome');
const CANON = ['stats', 'pause', 'sound'];
const COLUMN_MAIN_PAGES = new Set(['gomoku', 'minesweeper', 'reversi']);

// 共享层（bindChrome / createStatsDrawer）在这些钮上消耗的**公共**键，
// 它们的 zh/en 值全站唯一（src/platform/i18n.js 的 COMMON_TEXT）。
//
// ⚠️ 为什么要按语言断死值，而不是只断「文案非空 / 切换后变了」：
//   这两条早就有（下面 §② 的非空 + §④ 的「变了」），但 silk-dew 曾把
//   `getText` 传成 `(k) => t(k)`（共享层要的是 `() => 整表`），于是共享层读到的
//   整表为空、全部退回内置英文兜底 —— 文案非空 ✅、「切换后变了」也 ✅
//   （因为变的是页面自己的 hint/title），全绿。只有把期望值写死，
//   「该是中文却给了英文」才无处可躲。
const EXPECT_LABEL = {
    zh: { sound: '声音' },
    en: { sound: 'Sound' },
};

const fails = [];
const diagnostics = [];
const warns = [];
const homeTested = new Set();   // §⑦ 每页只测一次（与视口/语言无关）
const fail = (p, vp, lang, msg) => fails.push(`${p} @${vp}/${lang}: ${msg}`);

const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: LAUNCH_ARGS,
});

for (const vp of [{ tag: 'M390', w: 390, h: 844 }, { tag: 'D1280', w: 1280, h: 900 }]) {
    for (const lang of ['zh', 'en']) {
        for (const name of PAGES) {
            const page = await browser.newPage();
            await page.setViewport({ width: vp.w, height: vp.h });
            const errs = [];
            const boot = watchBoot(page);
            const failsBefore = fails.length;
            page.on('pageerror', e => errs.push(String(e.message || e).split('\n')[0]));
            await page.evaluateOnNewDocument(l => {
                try {
                    localStorage.setItem('site_lang', l);
                    localStorage.setItem('site_muted', '0');
                } catch (e) { /* 隐私模式 */ }
            }, lang);

            try {
                // 这个契约只检查 DOM/运行时标签；外部字体、统计上报和 service worker
                // 不应让页面加载状态把校验拖到超时。
                await page.goto(`${BASE}/${name}.html`, { waitUntil: 'domcontentloaded', timeout: 25000 });
            } catch {
                fail(name, vp.tag, lang, '页面加载超时');
                await page.close();
                continue;
            }
            // 顶栏 title 只由 bindChrome 写入（静态 HTML 没有），有了它就说明启动代码跑过了
            await boot.ready(() => !!document.querySelector('[data-chrome="sound"]')?.title
                && !!document.querySelector('.game-footer-hint')?.textContent.trim());

            if (errs.length) fail(name, vp.tag, lang, `pageerror: ${errs.join(' | ')}`);

            /* ── ①②③ 结构与标签 ── */
            const snap = await page.evaluate(() => {
                const header = document.querySelector('.game-topbar');
                const actions = header && header.querySelector('.game-topbar-group:last-of-type, [class*="topbar-actions"]');
                const roleOf = n => n.getAttribute('data-chrome');
                const label = n => ({
                    role: roleOf(n),
                    title: (n.getAttribute('title') || '').trim(),
                    aria: (n.getAttribute('aria-label') || '').trim(),
                    text: (n.textContent || '').trim(),
                });
                const footer = document.querySelector('.game-footer');
                const hint = document.querySelector('.game-footer .game-footer-hint');
                const vis = el => {
                    if (!el) return false;
                    const cs = getComputedStyle(el);
                    const r = el.getBoundingClientRect();
                    return cs.display !== 'none' && cs.visibility !== 'hidden' && r.height > 0;
                };
                return {
                    hasLead: !!(header && header.querySelector('[class*="topbar-lead"], .game-topbar-group')),
                    hasCenter: !!(header && header.querySelector('.game-topbar-center')),
                    hasActions: !!actions,
                    h1Count: document.querySelectorAll('h1').length,
                    mainCount: document.querySelectorAll('main').length,
                    gameMainCount: document.querySelectorAll('main.game-main').length,
                    mainContainsStage: Boolean(document.querySelector('main.game-main .game-stage')),
                    mainDirection: (() => { const main = document.querySelector('main.game-main'); return main ? getComputedStyle(main).flexDirection : null; })(),
                    gomokuCanvasWidth: (() => { const canvas = document.querySelector('#gameBoard'); return canvas ? canvas.getBoundingClientRect().width : null; })(),
                    rightRoles: actions ? Array.from(actions.querySelectorAll('[data-chrome]')).map(roleOf) : [],
                    chrome: Array.from(document.querySelectorAll('[data-chrome]')).map(label),
                    footerVisible: vis(footer),
                    hintText: hint ? (hint.textContent || '').trim() : null,
                    footerControlCount: footer ? footer.querySelectorAll('[data-chrome]').length : 0,
                    footerMoreNavCount: footer ? footer.querySelectorAll('.game-footer-nav').length : 0,
                    htmlLang: document.documentElement.lang,
                    docTitle: document.title,
                    muted: (() => { try { return localStorage.getItem('site_muted'); } catch (e) { return null; } })(),
                    soundControls: Array.from(document.querySelectorAll('button, [role="button"], [role="switch"]'))
                        .filter(n => n.getAttribute('data-chrome') === 'sound'
                            || /(^|-)(mute|sound)(-|$)/i.test(n.id || '')
                            || /^(sound|mute|unmute|声音|静音|取消静音)$/i.test((n.getAttribute('aria-label') || '').trim()))
                        .map(n => n.getAttribute('data-chrome') === 'sound' ? 'topbar' : (n.id || n.className || n.tagName)),
                    visibleOverlayHomeCount: Array.from(document.querySelectorAll('.game-overlay a[href="index.html"]'))
                        .filter(vis).length,
                };
            });

            if (!snap.hasLead) fail(name, vp.tag, lang, '顶栏缺左簇');
            if (!snap.hasCenter) fail(name, vp.tag, lang, '顶栏缺中槽 .game-topbar-center');
            if (!snap.hasActions) fail(name, vp.tag, lang, '顶栏缺右簇');
            if (snap.h1Count < 1) fail(name, vp.tag, lang, '页面缺 <h1>（语义标题，可为 .sr-only 视觉隐藏）');

            // Standard and immersive game pages use one semantic main with a stage.
            if (snap.mainCount !== 1)
                fail(name, vp.tag, lang, `页面有 ${snap.mainCount} 个 <main>，契约要求单一`);
            if (snap.gameMainCount !== 1)
                fail(name, vp.tag, lang, `页面有 ${snap.gameMainCount} 个 main.game-main，契约要求一个`);
            if (!snap.mainContainsStage)
                fail(name, vp.tag, lang, 'main.game-main 缺少 .game-stage（页面骨架契约）');
            if (vp.w >= 1024 && COLUMN_MAIN_PAGES.has(name) && snap.mainDirection !== 'column')
                fail(name, vp.tag, lang, `页面 main 方向为 ${snap.mainDirection}，宽屏下应保持纵向`);
            if (name === 'gomoku' && vp.w >= 1024 && (snap.gomokuCanvasWidth ?? 0) < 500)
                fail(name, vp.tag, lang, `桌面棋盘宽度仅 ${snap.gomokuCanvasWidth}px，纵向预算应保留至少 500px`);

            const canonSeen = snap.rightRoles.filter(r => CANON.includes(r));
            const expect = CANON.filter(c => canonSeen.includes(c));
            if (canonSeen.join(',') !== expect.join(','))
                fail(name, vp.tag, lang, `右簇顺序 ${canonSeen.join(',')} ≠ 契约 ${expect.join(',')}`);

            for (const c of snap.chrome) {
                if (!c.title) fail(name, vp.tag, lang, `data-chrome="${c.role}" 缺 title`);
                if (!c.aria) fail(name, vp.tag, lang, `data-chrome="${c.role}" 缺 aria-label`);
            }

            /* ── ②b 共享文案必须真的本地化（不是只「非空」）──
               sound 来自 src/platform/i18n.js 的 COMMON_TEXT；刻意不把 home 断死，
               因为 needle-awn / sword-flight 等页有自己的 Home 文案。 */
            const want = EXPECT_LABEL[lang];
            const labelOf = role => (snap.chrome.find(c => c.role === role) || {}).aria || '';
            const soundLabel = labelOf('sound');
            // 静音态下文案会换成 soundOffLabel（'Unmute' / '取消静音'），两种情况都接受
            if (soundLabel && soundLabel !== want.sound && !/Unmute|取消静音/.test(soundLabel))
                fail(name, vp.tag, lang, `静音钮文案未本地化：期望「${want.sound}」，实得「${soundLabel}」（共享层 getText 是否返回整表？）`);

            // ④ 负向断言：游戏页不允许再有语言钮（入口收敛到首页，2026-09-21）
            if (snap.chrome.some(c => c.role === 'lang'))
                fail(name, vp.tag, lang, '游戏页出现了语言钮（data-chrome="lang"，2026-09-21 已收敛到首页）');
            if (!snap.chrome.some(c => c.role === 'sound'))
                fail(name, vp.tag, lang, '没有静音钮');

            if (!snap.footerVisible) fail(name, vp.tag, lang, '页脚不可见');
            if (!snap.hintText) fail(name, vp.tag, lang, '页脚提示为空');
            if (snap.footerControlCount !== 0)
                fail(name, vp.tag, lang, `页脚仍有 ${snap.footerControlCount} 个 data-chrome 控件（Footer 应只保留 hint）`);
            if (snap.footerMoreNavCount !== 0)
                fail(name, vp.tag, lang, `页脚仍有 ${snap.footerMoreNavCount} 个 .game-footer-nav`);
            if (snap.visibleOverlayHomeCount > 0)
                fail(name, vp.tag, lang, `首屏 overlay 内还有 ${snap.visibleOverlayHomeCount} 个 Home 链接，会与顶栏 Home 重复`);
            if (snap.soundControls.length !== 1 || snap.soundControls[0] !== 'topbar')
                fail(name, vp.tag, lang, `声音开关应只有顶栏一个，实际 ${snap.soundControls.length} 个：${snap.soundControls.join(', ')}`);
            if (snap.htmlLang && !snap.htmlLang.startsWith(lang))
                warns.push(`${name} @${vp.tag}/${lang}: <html lang="${snap.htmlLang}">`);

            /* ── ⑤ 静音钮：一次点击必须真的翻转（双绑会净效果为零） ── */
            const getMuted = () => page.evaluate(() => { try { return localStorage.getItem('site_muted'); } catch (e) { return null; } });
            const soundHit = await page.evaluate(() => {
                const btn = document.querySelector('[data-chrome="sound"]');
                if (!btn) return { skip: true };
                const rc = btn.getBoundingClientRect();
                const x = rc.left + rc.width / 2, y = rc.top + rc.height / 2;
                const hit = document.elementFromPoint(x, y);
                const ok = !!hit && (hit === btn || btn.contains(hit));
                return { x, y, ok, blocker: ok ? null : (hit ? (hit.id || String(hit.className) || hit.tagName) : 'null') };
            });
            if (!soundHit.skip) {
                if (!soundHit.ok) {
                    fail(name, vp.tag, lang, `首屏顶栏静音钮被 ${soundHit.blocker} 挡住，指针点不到`);
                } else {
                    const before = await getMuted();
                    await page.mouse.click(soundHit.x, soundHit.y);
                    const after = await getMuted();
                    if (before === after)
                        fail(name, vp.tag, lang, `静音钮点击无效（site_muted 仍为 ${after}）—— 多半是页面与 chrome 双绑，一次点击切了两次`);
                }
            }

            // 诊断要在 ⑦ 之前取：点首页钮会离开本页
            if (fails.length > failsBefore)
                diagnostics.push(`${name} @${vp.tag}/${lang}\n${await boot.report()}`);

            /* ── ⑦ 顶栏首页钮：点击必须真的导航回 index.html ──
               编程式 click（element.click()）只验证「监听器接没接」，绕开命中测试 ——
               遮挡类问题归 verify-button-icons 的几何断言，两处口径互补。
               必须是本轮最后一个操作：点击会真的离开本页。 */
            if (!homeTested.has(name)) {
                homeTested.add(name);
                const nav = page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => null);
                const clicked = await page.evaluate(() => {
                    const btn = document.querySelector('.game-topbar [data-chrome="home"]');
                    if (!btn) return false;
                    btn.click();
                    return true;
                });
                await nav;
                if (!clicked) fail(name, vp.tag, lang, '顶栏没有首页钮（.game-topbar [data-chrome="home"] 不存在）');
                else {
                    const landed = new URL(page.url()).pathname;
                    if (!/index\.html$/.test(landed))
                        fail(name, vp.tag, lang, `顶栏首页钮点击无效（仍停在 ${landed}）—— topbar home 是无 href 的 <button> 且 chrome owns 漏了 'home'、页面也没自绑？`);
                }
            }

            await page.close();
        }
    }
}

await browser.close();

if (warns.length) {
    console.log(`\n提醒 ${warns.length} 条：`);
    warns.forEach(w => console.log('  · ' + w));
}
if (fails.length) {
    console.log(`\n✗ ${fails.length} 项失败：`);
    fails.forEach(f => console.log('  ✗ ' + f));
    if (diagnostics.length) console.log('\n失败页面的加载记录：');
    diagnostics.slice(0, 5).forEach(d => console.log('  · ' + d));
    if (diagnostics.length > 5) console.log(`  · 其余 ${diagnostics.length - 5} 次访问的记录略`);
    process.exit(1);
}
console.log(`\n✓ 全部通过（${PAGES.length} 页 × 2 视口 × 2 语言）`);
