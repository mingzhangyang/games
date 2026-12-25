// 「顶部 Stats 钮 + 底部抽屉」快速冒烟测试：覆盖注册表 `drawer` cap 的全部页面，
// Tetris 除外（其抽屉由 verify-tetris-drawer 承担，见下方 AUGMENT 的 exempt）。
// 用法：node tests/verify-stats-drawer.mjs <baseUrl> [outDir]
//
// 耗时随抽屉页数线性增长：每页移动端 + 桌面两轮，等抽屉 / 暂停动画的固定间隔约 11s，
// 本脚本实际跑 16 页 ≈ 175s。PR #134 的 CI 上已是 179.6s / 180s 默认上限，任何一次加载变慢都会
// 被 verify-all 判超时（124）。这里显式声明本项预算，而不是让它压着通用上限。
// verify-all: timeout=300000
import puppeteer from 'puppeteer-core';
import { CHROME_PATH, LAUNCH_ARGS } from './lib/browser.mjs';
import { watchBoot } from './lib/page-boot.mjs';
import { keepPage, exitIfNoPages } from './lib/page-filter.mjs';
import { registry } from './lib/registry.mjs';
import { mkdirSync } from 'node:fs';

const EXE = CHROME_PATH;
const BASE = process.argv[2] || 'http://127.0.0.1:8899';
const OUT = process.argv[3] || '';
if (OUT) mkdirSync(OUT, { recursive: true });

// 抽屉页清单 = 挂 drawer cap 的游戏（tetris 的抽屉由 verify-tetris-drawer.mjs 专检，
// 其启动路径与共享契约不同，不进本表的 AUGMENT）。
// pre 前缀来自注册表；gameVar / runningExpr / startMethod 是本脚本自己的测试数据，不进注册表。
const MIGRATED_DRAWERS = new Set([
    'planet-merge', 'hoop-shot', 'gravity-slingshot', 'sword-flight',
    'lumen', 'circuit', 'silk-dew', 'bond-forge', 'echo-cave',
    'crystal-bloom', 'flame-verse', 'ripple-duet',
]);
const MANUAL_FOREGROUND = new Set(['planet-merge', 'hoop-shot', 'sword-flight']);

const AUGMENT = {
    'planet-merge':      { gameVar: 'planetMergeGame', runningExpr: 'g.state === "playing"', startMethod: 'startGame' },
    'hoop-shot':         { gameVar: 'hoopShotGame',    runningExpr: 'g.state === "playing"', startMethod: 'startGame' },
    'needle-awn':        { gameVar: 'gameEngine',      runningExpr: 'g.state === "playing"', startMethod: 'startLevel', startArgs: [1] },
    'gravity-slingshot': { gameVar: 'gdGame',          runningExpr: '!g.isPaused && g.phase !== "menu"', startMethod: 'startLevelMode', startArgs: [0] },
    'sword-flight':      { gameVar: 'game',            runningExpr: 'g.isPlaying && !g.isPaused', startMethod: 'startFlight', startArgs: ['endless'] },
    'lumen':             { gameVar: 'lmGame',          runningExpr: 'g.state === "playing" && !g.isPaused', startMethod: 'startLevel', startArgs: [0] },
    'circuit':           { gameVar: 'ccGame',          runningExpr: 'g.state === "playing" && !g.isPaused', startMethod: 'startLevel', startArgs: [0] },
    'silk-dew':          { gameVar: 'sdGame',          runningExpr: 'g.state === "playing" && !g.isPaused', startMethod: 'startLevel', startArgs: [0] },
    'bond-forge':        { gameVar: 'bfGame',          runningExpr: 'g.state === "playing" && !g.isPaused', startMethod: 'startLevel', startArgs: [0] },
    'echo-cave':         { gameVar: 'ecGame',          runningExpr: 'g.state === "playing" && !g.isPaused', startMethod: 'startLevel', startArgs: [0] },
    'crystal-bloom':     { gameVar: 'cbGame',          runningExpr: 'g.state === "playing" && !g.isPaused', startMethod: 'startLevel', startArgs: [0] },
    'flame-verse':       { gameVar: 'fvGame',          runningExpr: 'g.state === "playing" && !g.isPaused', startMethod: 'startLevel', startArgs: [0] },
    'ripple-duet':       { gameVar: 'rdGame',          runningExpr: 'g.state === "playing" && !g.isPaused', startMethod: 'startLevel', startArgs: [0] },
    'carrot-pull':       { gameVar: 'cpGame',          runningExpr: 'g.isRunning()', startMethod: 'start' },
    'shadow-loom':       { gameVar: 'slGame',          runningExpr: 'g.isRunning()', startMethod: 'startLevel', startArgs: [0] },
    'chinese-checkers':  { gameVar: 'ckGame',          runningExpr: 'g.isRunning()', startMethod: 'startGame' },
};
// ⚠ 曾经这里写的是 `.filter(g => AUGMENT[g.id])` —— 手工表静默收窄注册表：
// 新游戏挂了 drawer cap 却忘了补 AUGMENT，校验器当它不存在，抽屉没接也全绿。
// 现在缺条目直接抛错。tetris 是唯一豁免，理由见上。
registry.assertCovered({ cap: 'drawer', covered: Object.keys(AUGMENT), exempt: ['tetris'], label: 'AUGMENT' });
const PAGES = registry.withCap('drawer')
    .filter(g => AUGMENT[g.id] && keepPage(g.id))
    .map(g => ({ name: g.id, pre: g.prefix, ...AUGMENT[g.id] }));
exitIfNoPages(PAGES, 'verify-stats-drawer');

const MOBILE = { width: 390, height: 844, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const DESKTOP = { width: 1280, height: 900, deviceScaleFactor: 1, hasTouch: false };

// ── 单页超时 + 总预算 ──
//
// 这个校验器要跑 10 个页面 × （移动端 1 次 + 桌面端 1 次 + 2 种语言）≈ 40 次导航，
// 每次 networkidle2 都可能被 analytics / service worker 的长连接拖住。曾经的实测：
// 前 5 页全绿，第 6 页 goto 一直不返回，最终 net::ERR_CONNECTION_REFUSED（服务端早已
// 被外层硬超时杀掉），**剩下 5 页一条断言都没跑**，而退出码只有 1 —— 看起来像"某页
// 抽屉坏了"，实际是整轮截断。加两道闸：
//   1. 每次 goto 单独限时，超时归为"该页失败"而不是拖死整轮；
//   2. 总预算封顶，超了就明确报告"未跑完"，避免把截断读成通过。
const NAV_TIMEOUT = Number(process.env.STATS_NAV_TIMEOUT || 25000);
const DEADLINE = Date.now() + Number(process.env.STATS_DEADLINE_MS || 300000);

// ⚠️ waitUntil 用 domcontentloaded（与 verify-chrome 一致），不用 networkidle2：
// sword-flight 是唯一外链 Google Fonts 的页面，字体的跨域请求恰好横跨 load 事件时，
// networkidle2 的空闲判定会被卡死（CDP 层 inflight=0 也不返回），25s 超时炸整轮 ——
// 正是上面注释里"前 5 页全绿，第 6 页不返回"的那个坑的真实成因之一。
// dcl 后先等启动完成（tests/lib/page-boot.mjs），再留时间让布局落定，不依赖网络空闲语义。
const gotoPage = async (page, url) => {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
};

// 返回 true 表示预算已耗尽，调用方应立即收尾
const budgetGone = (label) => {
    if (Date.now() < DEADLINE) return false;
    fails.push(`总预算耗尽，未跑完（停在 ${label}）`);
    return true;
};

const fails = [];
const check = (ok, label, detail) => {
    if (!ok) fails.push(`${label}${detail ? ' — ' + detail : ''}`);
    console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? '  (' + detail + ')' : ''}`);
};

// 本地已知噪声（与业务无关）：analytics / sw-register / 分数 API 的 CORS
const IGNORABLE = [
    /analytics\.js/, /sw-register\.js/, /manifest/i, /CORS/i,
    /game-scores\.orangely/, /ERR_FAILED/,
    /Failed to load resource: the server responded with a status of 404/,
];
const isNoise = (m) => IGNORABLE.some(re => re.test(m));

// 抽屉标题只由 createStatsDrawer 写入（静态 HTML 是空的），有了它就说明启动代码跑过了
const drawerBooted = () => !!document.querySelector('.game-drawer-title')?.textContent.trim();
// 某次访问有断言失败时，附上它的加载记录
const explain = async (boot, failsBefore) => {
    if (fails.length > failsBefore) console.log(`      加载记录：\n${await boot.report()}`);
};

const domClick = (page, sel) => page.$eval(sel, el => el.click());

const browser = await puppeteer.launch({
    executablePath: EXE, headless: 'new', args: LAUNCH_ARGS,
});

for (const P of PAGES) {
    // 预算是每轮开头查一次：已经超时就别再开新页，直接把"没跑完"写进失败清单。
    // 若在这里静默 break，剩下的页面会以"零断言"混过去，正是上面注释里那个坑。
    if (budgetGone(P.name)) break;

    console.log(`\n════════ ${P.name} ════════`);

    // ── 移动端 ──
    const page = await browser.newPage();
    const boot = watchBoot(page);
    const failsBefore = fails.length;
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewport(MOBILE);
    try {
        await gotoPage(page, `${BASE}/${P.name}.html`);
    } catch (e) {
        check(false, '页面导航失败，跳过该页（不拖死整轮）', String(e.message).split('\n')[0]);
        await page.close().catch(() => {});
        continue;
    }
    await boot.ready(drawerBooted);
    await new Promise(r => setTimeout(r, 900));   // 首屏动画与画布布局落定

    const ids = {
        drawer: `${P.pre}StatsDrawer`,
        body: `${P.pre}StatsDrawerBody`,
        toggle: `${P.pre}StatsToggle`,
        close: `${P.pre}StatsClose`,
        panels: `${P.pre}StatsPanels`,
    };

    const s = await page.evaluate((ids) => {
        const box = (el) => { const r = el.getBoundingClientRect(); return { w: +r.width.toFixed(1), h: +r.height.toFixed(1), y: +r.y.toFixed(1), bottom: +r.bottom.toFixed(1) }; };
        const drawer = document.getElementById(ids.drawer);
        const toggle = document.getElementById(ids.toggle);
        const panels = document.getElementById(ids.panels);
        const sidebar = document.querySelector('.game-sidebar');
        const body = document.getElementById(ids.body);
        // 热区：读 ::after 外扩
        let hit = null;
        if (toggle) {
            const af = getComputedStyle(toggle, '::after');
            const inset = af.inset || `${af.top} ${af.right} ${af.bottom} ${af.left}`;
            hit = inset;
        }
        return {
            drawerExists: !!drawer,
            drawerHidden: drawer ? drawer.hasAttribute('hidden') : null,
            drawerDisplay: drawer ? getComputedStyle(drawer).display : null,
            toggleExists: !!toggle,
            toggleVisible: toggle ? getComputedStyle(toggle).display !== 'none' : false,
            toggleBox: toggle ? box(toggle) : null,
            toggleSvgCount: toggle ? toggle.querySelectorAll('svg').length : 0,
            toggleText: toggle ? toggle.textContent.trim() : null,
            toggleLabel: toggle ? toggle.getAttribute('aria-label') : null,
            toggleExpanded: toggle ? toggle.getAttribute('aria-expanded') : null,
            hitInset: hit,
            panelsParent: panels ? (panels.parentElement && panels.parentElement.id) : null,
            panelsCardCount: panels ? panels.querySelectorAll('.game-side-card').length : 0,
            sidebarDisplay: sidebar ? getComputedStyle(sidebar).display : null,
            sidebarHasPanels: sidebar ? !!sidebar.querySelector('[id$="StatsPanels"]') : null,
            bodyExists: !!body,
            bodyOverflowX: getComputedStyle(document.body).overflowX,
            bodyOverflowY: getComputedStyle(document.body).overflowY,
            titleText: (document.getElementById(ids.drawer + 'Title') || {}).textContent ?? null,
        };
    }, ids);

    check(s.drawerExists, '抽屉骨架存在');
    check(s.toggleExists, 'Stats 钮存在');
    check(s.toggleVisible, '移动端 Stats 钮可见', `display=${s.toggleVisible}`);
    check(s.toggleSvgCount === 1, 'Stats 钮是图标钮（有 1 个 inline SVG）', `svg=${s.toggleSvgCount}`);
    check((s.toggleText || '') === '', 'Stats 钮无文字子节点', JSON.stringify(s.toggleText));
    check(!!s.toggleLabel, 'Stats 钮有 aria-label', `label=${s.toggleLabel}`);
    check(s.toggleBox && s.toggleBox.w >= 36 && s.toggleBox.h >= 36,
        'Stats 钮触控尺寸 ≥36px', s.toggleBox ? `${s.toggleBox.w}×${s.toggleBox.h}` : '-');
    check(s.sidebarDisplay === 'none', '窄屏侧栏已让位（display:none）', `display=${s.sidebarDisplay}`);
    check(s.panelsParent === ids.body, '面板已挂载到抽屉内容区', `parent=${s.panelsParent}`);
    check(s.panelsCardCount > 0, '抽屉里确有面板卡片', `cards=${s.panelsCardCount}`);
    check(s.drawerHidden === true, '未打开时抽屉是 hidden');
    // User double-taps or hits Escape before the opening animation's first
    // frame: stale rAF must never re-add drawer-locked after close().
    const quick = await page.evaluate(async ids => {
        const toggle = document.getElementById(ids.toggle);
        const close = document.getElementById(ids.close);
        const drawer = document.getElementById(ids.drawer);
        toggle.click();
        close.click();
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        return {
            hidden: drawer.hidden,
            expanded: toggle.getAttribute('aria-expanded'),
            opening: drawer.classList.contains('is-open'),
            locked: document.body.classList.contains('drawer-locked'),
        };
    }, ids);
    check(quick.hidden && quick.expanded === 'false' && !quick.opening && !quick.locked,
        '立即开关抽屉不会被延迟动画重新打开/锁住页面', JSON.stringify(quick));
    check(!!s.titleText, '抽屉标题已渲染（非空）', `title=${JSON.stringify(s.titleText)}`);
    check(await page.evaluate((ids) => {
        const panels = document.getElementById(ids.panels);
        if (!panels) return false;
        const inPanels = panels.querySelectorAll('.game-side-card').length;
        // 抽屉 body 内不得出现 panels 之外的复制卡
        const body = document.getElementById(ids.body);
        const inBody = body ? body.querySelectorAll('.game-side-card').length : -1;
        // 侧栏内 panels 外不得残留面板卡（P3 的更多游戏导航卡含 .more-games，合法除外）
        //
        // ⚠️ 注意这个断言在**窄屏**下的口径：搬迁节点 #<pre>StatsPanels 已被 JS 移进
        //    抽屉，而 `.game-sidebar` 整体是 display:none（body.has-stats-drawer 隐藏它）。
        //    也就是说，留在侧栏里的「桌面专属卡」（bond-forge 的元素小抄卡就是这么放的，
        //    理由见 bond-forge.html 里的注释：放进去会与抽屉里的内容重复）**是惰性的**，
        //    既不渲染也不可交互。把它判成"重复卡"是假阳性。
        //
        //    真正要抓的缺陷是「同一个卡片被复制成两份，两份都可见」——
        //    所以只统计**实际渲染**的游离卡。用户看得见的重复才是 bug。
        const sidebar = document.querySelector('.game-sidebar');
        const rendered = (el) => {
            if (el.closest('[hidden]')) return false;
            for (let n = el; n && n !== document.body; n = n.parentElement) {
                if (getComputedStyle(n).display === 'none') return false;
            }
            return true;
        };
        const stray = sidebar
            ? [...sidebar.querySelectorAll('.game-side-card')]
                .filter(c => !panels.contains(c) && !c.querySelector('.more-games') && rendered(c)).length
            : -1;
        return inBody === inPanels && stray === 0;
    }, ids), '面板卡片没有重复（原地搬移而非复制）');

    // 远点不得命中 Stats 钮（防隐形全页命中层）
    const far = await page.evaluate((ids) => {
        const t = document.getElementById(ids.toggle);
        if (!t) return null;
        const r = t.getBoundingClientRect();
        const below = document.elementFromPoint(r.x + r.width / 2, r.y + r.height + 40);
        const left = document.elementFromPoint(Math.max(2, r.x - 100), r.y + r.height / 2);
        const idOf = (el) => el ? (el.id || el.className || el.tagName) : null;
        return { below: idOf(below), left: idOf(left) };
    }, ids);
    check(far && far.below !== ids.toggle && far.left !== ids.toggle,
        'Stats 钮的远点不命中自己（无隐形全页命中层）',
        `下40=${far && far.below} 左100=${far && far.left}`);

    await page.screenshot({ path: OUT ? `${OUT}/${P.name}-mobile.png` : undefined });

    // 真实点击打开
    await domClick(page, `#${ids.toggle}`);
    await new Promise(r => setTimeout(r, 700));
    const opened = await page.evaluate((ids) => {
        const d = document.getElementById(ids.drawer);
        const p = d.querySelector('.game-drawer-panel');
        const r = p.getBoundingClientRect();
        return {
            hidden: d.hasAttribute('hidden'),
            isOpen: d.classList.contains('is-open'),
            opacity: +getComputedStyle(d).opacity,
            panelBottom: +r.bottom.toFixed(1),
            panelTop: +r.top.toFixed(1),
            vh: window.innerHeight,
            locked: document.body.classList.contains('drawer-locked'),
            bodyPos: getComputedStyle(document.body).position,
            bodyOverflowX: getComputedStyle(document.body).overflowX,
            bodyOverflowY: getComputedStyle(document.body).overflowY,
            expanded: document.getElementById(ids.toggle).getAttribute('aria-expanded'),
            role: p.getAttribute('role'),
            ariaModal: p.getAttribute('aria-modal'),
            panelMaxH: +getComputedStyle(p).maxHeight.replace('px', ''),
            focusInside: d.contains(document.activeElement),
        };
    }, ids);

    check(!opened.hidden && opened.isOpen, '点击后抽屉呈现并带 .is-open');
    check(opened.opacity > 0.9, '遮罩已淡入', `opacity=${opened.opacity}`);
    check(opened.panelBottom <= opened.vh + 1 && opened.panelTop < opened.vh,
        '面板已滑入视口', `top=${opened.panelTop} bottom=${opened.panelBottom} vh=${opened.vh}`);
    check(opened.panelMaxH > 0 && opened.panelMaxH <= opened.vh * 0.92,
        '面板高度上限约 90dvh', `maxH=${opened.panelMaxH} vh=${opened.vh}`);
    check(opened.locked, '背景滚动已锁（body.drawer-locked）');
    check(opened.bodyOverflowX === 'hidden' && opened.bodyOverflowY === 'hidden',
        '锁滚动规则已赢得 computed cascade（overflow-x/y:hidden）',
        `x=${opened.bodyOverflowX} y=${opened.bodyOverflowY}`);
    check(opened.bodyPos !== 'fixed', '锁滚动没有把 body 变成 position:fixed', opened.bodyPos);
    check(opened.expanded === 'true', 'Stats 钮 aria-expanded=true');
    check(opened.role === 'dialog' && opened.ariaModal === 'true', '面板 role=dialog / aria-modal=true');
    check(opened.focusInside, '打开后焦点进入抽屉');

    await page.screenshot({ path: OUT ? `${OUT}/${P.name}-drawer.png` : undefined });

    // 三条关闭路径
    await page.keyboard.press('Escape');
    await new Promise(r => setTimeout(r, 450));
    let cl = await page.evaluate((ids) => ({
        open: document.getElementById(ids.drawer).classList.contains('is-open'),
        locked: document.body.classList.contains('drawer-locked'),
        bodyOverflowX: getComputedStyle(document.body).overflowX,
        bodyOverflowY: getComputedStyle(document.body).overflowY,
        expanded: document.getElementById(ids.toggle).getAttribute('aria-expanded'),
    }), ids);
    check(!cl.open && !cl.locked && cl.expanded === 'false', 'Esc 可关闭抽屉并解锁滚动');
    check(cl.bodyOverflowX === s.bodyOverflowX && cl.bodyOverflowY === s.bodyOverflowY,
        '关闭后恢复打开前的 computed overflow',
        `before=${s.bodyOverflowX}/${s.bodyOverflowY} after=${cl.bodyOverflowX}/${cl.bodyOverflowY}`);

    await domClick(page, `#${ids.toggle}`);
    await new Promise(r => setTimeout(r, 500));
    await domClick(page, `#${ids.close}`);
    await new Promise(r => setTimeout(r, 450));
    cl = await page.evaluate((ids) => document.getElementById(ids.drawer).classList.contains('is-open'), ids);
    check(cl === false, '关闭钮可关闭抽屉');

    await domClick(page, `#${ids.toggle}`);
    await new Promise(r => setTimeout(r, 500));
    await page.mouse.click(195, 60);   // 遮罩区域（面板之外）
    await new Promise(r => setTimeout(r, 450));
    cl = await page.evaluate((ids) => document.getElementById(ids.drawer).classList.contains('is-open'), ids);
    check(cl === false, '点遮罩可关闭抽屉');

    if (P.name === 'planet-merge') {
        // Old close completion (timer/transitionend) must not hide a drawer
        // reopened during the 320 ms exit animation.
        await domClick(page, `#${ids.toggle}`);
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        await domClick(page, `#${ids.close}`);
        await domClick(page, `#${ids.toggle}`);
        await new Promise(r => setTimeout(r, 380));
        const reopened = await page.evaluate(ids => ({
            hidden: document.getElementById(ids.drawer).hidden,
            opening: document.getElementById(ids.drawer).classList.contains('is-open'),
            locked: document.body.classList.contains('drawer-locked'),
            expanded: document.getElementById(ids.toggle).getAttribute('aria-expanded'),
        }), ids);
        check(!reopened.hidden && reopened.opening && reopened.locked && reopened.expanded === 'true',
            '关闭动画中重新打开，旧的关闭回调不会隐藏新抽屉', JSON.stringify(reopened));
        await domClick(page, `#${ids.close}`);
        await new Promise(r => setTimeout(r, 350));
    }

    const realErr = errors.filter(e => !isNoise(e));
    check(realErr.length === 0, '无 JS 运行时错误', realErr.slice(0, 2).join(' | ') || 'none');

    // ── 强制暂停 ──
    // 用户明确的硬要求：抽屉打开时游戏必须暂停。各页暂停机制不同，所以：
    //   ① 用该页自己的"开始游戏"按钮真正开一局（不能靠改状态——那测的是假象）；
    //   ② 断言 stopExpr（模拟已停）而非仅看标志位。
    const started = await page.evaluate(({ gameVar, startMethod, startArgs }) => {
        const g = window[gameVar];
        if (!g) return { ok: false, why: 'no game instance' };
        // 先试该页声明的真实入口，再退回到常见命名
        const cands = [startMethod, 'startGame', 'start', 'play', 'beginGame']
            .filter(Boolean);
        for (const m of cands) {
            if (typeof g[m] === 'function') {
                try {
                    g[m](...(startArgs || []));
                    return { ok: true, via: m };
                } catch (e) { /* 换下一个 */ }
            }
        }
        return { ok: false, why: `no start method (tried ${cands.join('/')})` };
    }, P).catch(() => ({ ok: false, why: 'eval failed' }));

    if (started.ok) {
        await new Promise(r => setTimeout(r, 400));
        const running = await page.evaluate(({ gameVar, runningExpr }) => {
            const g = window[gameVar];
             
            return new Function('g', `return (${runningExpr});`)(g);
        }, P);
        check(running, `开局后游戏在跑（为暂停断言建立基线）`, `via=${started.via}`);

        if (running) {
            await domClick(page, `#${ids.toggle}`);
            await new Promise(r => setTimeout(r, 600));
            const afterOpen = await page.evaluate(({ gameVar, runningExpr }) => {
                const g = window[gameVar];
                 
                return new Function('g', `return (${runningExpr});`)(g);
            }, P);
            check(afterOpen === false, '打开抽屉后游戏被强制暂停');

            // 关闭后应恢复（因为这次暂停是抽屉造成的）
            await domClick(page, `#${ids.close}`);
            await new Promise(r => setTimeout(r, 600));
            const afterClose = await page.evaluate(({ gameVar, runningExpr }) => {
                const g = window[gameVar];
                 
                return new Function('g', `return (${runningExpr});`)(g);
            }, P);
            check(afterClose === true, '关闭抽屉后恢复「因抽屉而暂停」的那一次（游戏继续）');

            // 反向：玩家自己先暂停 → 开抽屉 → 关抽屉，不得被偷偷继续
            const userPaused = await page.evaluate(({ gameVar }) => {
                const g = window[gameVar];
                if (typeof g.pauseQuiet === 'function') { g.pauseQuiet(); return true; }
                return false;
            }, P);
            if (userPaused) {
                await new Promise(r => setTimeout(r, 300));
                await domClick(page, `#${ids.toggle}`);
                await new Promise(r => setTimeout(r, 500));
                await domClick(page, `#${ids.close}`);
                await new Promise(r => setTimeout(r, 600));
                const stillPaused = await page.evaluate(({ gameVar, runningExpr }) => {
                    const g = window[gameVar];
                     
                    return new Function('g', `return (${runningExpr});`)(g);
                }, P);
                check(stillPaused === false,
                    '用户先手动暂停时，开合抽屉不会误恢复对局');
            }
        }

        if (running && MIGRATED_DRAWERS.has(P.name)) {
            // Exercise the real game start method and drawer controls.
            // A hidden tab owns its own lease even after the drawer is closed.
            const startAgain = () => page.evaluate(({ gameVar, startMethod, startArgs }) => {
                window[gameVar][startMethod](...(startArgs || []));
            }, P);
            const stillRunning = () => page.evaluate(({ gameVar, runningExpr }) =>
                new Function('g', 'return (' + runningExpr + ');')(window[gameVar]), P);
            const setHidden = value => page.evaluate(hidden => {
                Object.defineProperty(document, 'hidden', {
                    configurable: true,
                    get: () => hidden,
                });
                document.dispatchEvent(new Event('visibilitychange'));
            }, value);

            await startAgain();
            check(await stillRunning(), '新一轮真实开局可以运行');
            await domClick(page, '#' + ids.toggle);
            check(!await stillRunning(), '抽屉暂停新一轮');
            await setHidden(true);
            await domClick(page, '#' + ids.close);
            check(!await stillRunning(), '抽屉先关、页面仍隐藏时不得自动恢复');
            await setHidden(false);
            const manual = MANUAL_FOREGROUND.has(P.name);
            check((await stillRunning()) === !manual,
                '前台恢复遵循游戏声明的策略', P.name);
            if (manual) {
                const pauseOverlay = P.name === 'planet-merge' ? 'pm-pause'
                    : P.name === 'hoop-shot' ? 'hs-pause' : 'sf-overlay-pause';
                check(await page.evaluate(id =>
                    !document.getElementById(id).classList.contains('hidden'), pauseOverlay),
                '手动恢复游戏保留可见暂停入口');
                await page.evaluate(({ gameVar, name }) => {
                    const g = window[gameVar];
                    if (name === 'sword-flight') g.resumeGame();
                    else g.togglePause();
                }, { gameVar: P.gameVar, name: P.name });
            }
            check(await stillRunning(), '前台游戏可继续操作');
            await domClick(page, '#' + ids.toggle);
            await startAgain();
            check(!await stillRunning(), '抽屉打开时新对局不得在后台运行');
            await domClick(page, '#' + ids.close);
            check(!await stillRunning(), '旧抽屉释放不能恢复新对局');
        }
    } else {
        console.log(`  · 跳过强制暂停断言：${started.why}`);
    }

    await explain(boot, failsBefore);

    // ── 桌面端 ──
    const d = await browser.newPage();
    const dBoot = watchBoot(d);
    const dFailsBefore = fails.length;
    const dErr = [];
    d.on('pageerror', e => dErr.push(e.message));
    await d.setViewport(DESKTOP);
    try {
        await gotoPage(d, `${BASE}/${P.name}.html`);
    } catch (e) {
        check(false, '桌面端导航失败，跳过该页（不拖死整轮）', String(e.message).split('\n')[0]);
        await page.close().catch(() => {});
        await d.close().catch(() => {});
        continue;
    }
    await dBoot.ready(drawerBooted);
    await new Promise(r => setTimeout(r, 800));   // 首屏动画与侧栏布局落定
    const ds = await d.evaluate((ids) => {
        const drawer = document.getElementById(ids.drawer);
        const toggle = document.getElementById(ids.toggle);
        const sidebar = document.querySelector('.game-sidebar');
        return {
            drawerDisplay: drawer ? getComputedStyle(drawer).display : null,
            toggleDisplay: toggle ? getComputedStyle(toggle).display : null,
            sidebarDisplay: sidebar ? getComputedStyle(sidebar).display : null,
            sidebarHasPanels: sidebar ? !!sidebar.querySelector('[id$="StatsPanels"]') : null,
        };
    }, ids);
    check(ds.drawerDisplay === 'none', '桌面端抽屉不呈现', `display=${ds.drawerDisplay}`);
    check(ds.toggleDisplay === 'none', '桌面端 Stats 钮隐藏', `display=${ds.toggleDisplay}`);
    check(ds.sidebarDisplay === 'flex', '桌面端侧栏常驻', `display=${ds.sidebarDisplay}`);
    check(ds.sidebarHasPanels, '桌面端面板回到侧栏');
    const dRealErr = dErr.filter(e => !isNoise(e));
    check(dRealErr.length === 0, '桌面端无 JS 运行时错误', dRealErr.slice(0, 2).join(' | ') || 'none');

    await d.screenshot({ path: OUT ? `${OUT}/${P.name}-desktop.png` : undefined });
    await explain(dBoot, dFailsBefore);
    await page.close();
    await d.close();

    // ── i18n：Stats / 关闭 的文案必须随语言切换 ──
    //
    // 这条断言是补上的：add-drawer-i18n.py 曾经只写了 `stats` 键、漏了 `close`，
    // 于是关闭钮在中英文下都退回 fallback 的 'Close'，而上面所有几何/可点击性断言
    // 全部照常通过 —— 文案类的缺陷只有专门断言文案才抓得到。
    //
    // ⚠️ 存储键是 src/platform/site-settings.js 的 LANG_KEY = 'site_lang'；写成 'lang' 会让页面
    // 一直走 navigator.language 默认值，于是"zh 不生效"变成彻头彻尾的假象。
    const WANT = {
        zh: { stats: '数据统计', close: '关闭' },
        en: { stats: 'Stats', close: 'Close' },
    };
    for (const lang of ['zh', 'en']) {
        const lp = await browser.newPage();
        const boot = watchBoot(lp);
        const failsBefore = fails.length;
        await lp.setViewport(MOBILE);
        await lp.evaluateOnNewDocument((l) => { try { localStorage.setItem('site_lang', l); } catch (e) {} }, lang);
        await lp.goto(`${BASE}/${P.name}.html`, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
        await boot.ready(drawerBooted);
        const ls = await lp.evaluate(() => {
            const t = document.querySelector('[id$="StatsToggle"]');
            const c = document.querySelector('.game-drawer-close');
            const title = document.querySelector('.game-drawer-title');
            return {
                stats: t && t.getAttribute('aria-label'),
                close: c && c.getAttribute('aria-label'),
                title: title && title.textContent,
            };
        });
        const w = WANT[lang];
        check(ls.stats === w.stats && ls.close === w.close && ls.title === w.stats,
            `[${lang}] Stats/关闭/标题 文案已本地化`,
            `stats=${ls.stats} close=${ls.close} title=${ls.title}`);
        await explain(boot, failsBefore);
        await lp.close();
    }
}

await browser.close();

console.log('\n' + '─'.repeat(62));
if (fails.length) {
    console.log(`失败 ${fails.length} 项：`);
    fails.forEach(f => console.log('  ✗ ' + f));
    process.exit(1);
} else {
    console.log('全部通过');
}
