// 入口模块没加载成功时，页面必须自动刷新一次并恢复：node tests/verify-module-recovery.mjs [baseUrl]
//
// 实现在 public/theme-boot.js；背景见 docs/traps.md「校验基础设施」。
//   ① 首次访问掐断一个共享依赖 → 刷新一次后正常启动
//   ② 依赖一直取不到 → 只刷新一次，不循环
//   ③ 模块取到了但执行时抛错（代码 bug）→ 不刷新
import puppeteer from 'puppeteer-core';
import { CHROME_PATH, LAUNCH_ARGS } from './lib/browser.mjs';
import { chromeBooted } from './lib/page-boot.mjs';
import { keepPage, exitIfNoPages } from './lib/page-filter.mjs';

const BASE = process.argv.slice(2).find(a => a.startsWith('http')) || 'http://127.0.0.1:8899';
const PAGES = ['flame-verse', 'magnetic-garden', 'tetris'].filter(keepPage);
exitIfNoPages(PAGES, 'verify-module-recovery');

// 源码 /src/platform/boot.js；构建产物 /assets/js/boot-<hash>.js
const DEPENDENCY = /\/boot(-[\w-]+)?\.js$/;

let failed = 0;
const check = (ok, label, detail) => {
    if (!ok) failed++;
    console.log(`  ${ok ? '✓' : '✗'} ${label}（${detail}）`);
};

const browser = await puppeteer.launch({ executablePath: CHROME_PATH, headless: 'new', args: LAUNCH_ARGS });

/** answer(request, 第几次文档加载) 决定共享依赖怎么应答；返回文档加载次数、被拦次数与页面 */
async function visit(id, answer) {
    const page = await browser.newPage();
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    const seen = { documents: 0, intercepted: 0 };
    page.on('request', request => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) seen.documents++;
        if (DEPENDENCY.test(new URL(request.url()).pathname) && answer(request, seen.documents)) {
            seen.intercepted++;
            return;
        }
        request.continue();
    });
    await page.goto(`${BASE}/${id}.html`, { waitUntil: 'load' }).catch(() => {});
    return { page, seen };
}

const abort = request => { request.abort('aborted'); return true; };
const settle = () => new Promise(r => setTimeout(r, 1500));   // 证明「没有再刷新」只能等一段时间

for (const id of PAGES) {
    console.log(id);
    {
        const { page, seen } = await visit(id, (request, doc) => doc === 1 && abort(request));
        const ok = await page.waitForFunction(chromeBooted, { timeout: 8000 }).then(() => true, () => false);
        check(ok && seen.documents === 2 && seen.intercepted > 0, '首次没取到依赖：刷新一次后启动',
            `启动=${ok} 文档加载=${seen.documents} 掐断=${seen.intercepted}`);
        await page.close();
    }
    {
        const { page, seen } = await visit(id, abort);
        await settle();
        const ok = await page.evaluate(chromeBooted);
        check(!ok && seen.documents === 2 && seen.intercepted > 0, '一直取不到：只刷新一次', `启动=${ok} 文档加载=${seen.documents}`);
        await page.close();
    }
    {
        const { page, seen } = await visit(id, request => {
            request.respond({ status: 200, contentType: 'text/javascript', body: 'throw new Error("boom");export const onReady=0,t=0,n=0;' });
            return true;
        });
        await settle();
        check(seen.documents === 1 && seen.intercepted > 0, '模块执行抛错：不刷新', `文档加载=${seen.documents}`);
        await page.close();
    }
}

await browser.close();
console.log(failed ? `\n✗ ${failed} 项失败` : `\n✓ 全部通过（${PAGES.length} 页）`);
process.exit(failed ? 1 : 0);
