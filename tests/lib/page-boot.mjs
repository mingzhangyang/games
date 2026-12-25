// 页面启动就绪 + 失败诊断（verify-chrome / verify-stats-drawer 用）。
//
// 背景：这两个校验器在构建产物上偶发过「某次访问的页面脚本整体没生效」——标题、语言、按钮都停在
// 静态 HTML 的状态，没有 pageerror，日志里也看不出原因（docs/traps.md「校验基础设施」）。
//
// 用法：const boot = watchBoot(page);          // 必须在 goto 之前
//       await page.goto(…);
//       await boot.ready(() => 就绪条件);      // 在页面里求值；到时返回 false，不抛错，由断言判失败
//       if (有断言失败) console.log(await boot.report());
//
// 就绪条件只回答「启动代码跑过没有」（用静态 HTML 里没有、只由启动代码写入的东西），不要写成断言的期望值，
// 否则文案错误会被等成超时。
/** 顶栏已由启动代码接管：aria-pressed 只由 bindChrome 写。title / aria-label 不能用，多数页面的静态 HTML 就有。 */
export const chromeBooted = () => !!document.querySelector('[data-chrome="sound"]')?.hasAttribute('aria-pressed');

const TIMEOUT = 5000;
const MAX_FULL_WAITS = 5;   // 整站都起不来时不再逐页等满，避免撞上单步上限、丢掉失败清单
let timeouts = 0;

export function watchBoot(page) {
    const t0 = Date.now();
    const log = [];
    const note = text => log.push(`+${Date.now() - t0}ms ${text}`);
    let booted = null;

    page.on('requestfailed', r => note(`请求失败 ${r.url()} ${r.failure()?.errorText || ''}`));
    page.on('response', r => {
        const sw = r.fromServiceWorker() ? '（经 Service Worker）' : '';
        if (r.status() >= 400) note(`HTTP ${r.status()} ${r.url()}${sw}`);
        else if (r.request().resourceType() === 'script') note(`脚本 ${r.status()} ${r.url()}${sw}`);
    });
    page.on('console', m => { if (m.type() === 'error') note(`console.error ${m.text()}`); });
    page.on('pageerror', e => note(`pageerror ${e.message || e}`));

    return {
        async ready(condition) {
            const timeout = timeouts < MAX_FULL_WAITS ? TIMEOUT : 700;
            booted = await page.waitForFunction(condition, { timeout, polling: 50 }).then(() => true, () => false);
            if (!booted) { timeouts++; note(`等待 ${timeout}ms 仍未就绪`); }
            // 启动代码写完 DOM 后再等两帧，让布局落定
            await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});
            return booted;
        },
        async report() {
            const state = await page.evaluate(() => ({
                url: location.pathname,
                readyState: document.readyState,
                lang: document.documentElement.lang,
                swControlled: !!navigator.serviceWorker?.controller,
                entries: [...document.querySelectorAll('script[type="module"][src]')].map(s => s.src),
            })).catch(e => ({ error: e.message }));
            const lines = [`状态 ${JSON.stringify(state)}`, ...log];
            // 重新 import 入口能分清「没取到」「执行时抛错」「其实正常」。它可能让页面补启动，
            // 所以只在确认没就绪时做，并且要在本次访问的断言都记完之后。
            if (booted === false) for (const src of state.entries || []) {
                const result = await page.evaluate(s => Promise.race([
                    import(s).then(() => '成功', e => `失败：${e}`),
                    new Promise(r => setTimeout(r, 2000, '2s 内没有结果')),
                ]), src).catch(e => `无法求值：${e.message}`);
                lines.push(`重新 import ${src} → ${result}`);
            }
            return lines.map(l => `      ${l}`).join('\n');
        },
    };
}
