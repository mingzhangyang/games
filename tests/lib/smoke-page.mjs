/**
 * smoke-page — 整局冒烟的公共脚手架：独立 BrowserContext、Worker 打桩、可见性与真实指针辅助。
 *
 * 所有外网请求都在这里被接管：排行榜 / 统计 Worker 回 200，其余第三方一律中断，
 * 冒烟测试绝不向生产提交合成成绩。
 */
import puppeteer from 'puppeteer-core';
import { CHROME_PATH, LAUNCH_ARGS } from './browser.mjs';

const WORKERS = /^https:\/\/[\w-]+\.orangely\.workers\.dev\//;
const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
};

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function createSmoke(name) {
    const base = process.argv.find(arg => arg.startsWith('http')) || 'http://127.0.0.1:8899';
    const browser = await puppeteer.launch({ executablePath: CHROME_PATH, headless: 'new', args: LAUNCH_ARGS });
    const fails = [];
    const errors = [];
    let passes = 0;

    const check = (ok, label, detail = '') => {
        if (ok) passes++;
        else fails.push(`${label}${detail === '' ? '' : ` —— ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
        console.log(`  ${ok ? '✓' : '✗'} ${label}`);
    };

    /** 新开一个干净的玩家环境；posts 收集发往 Worker 的 JSON 请求体 */
    async function open(file, { handle, width = 1280, height = 900, mobile = false, lang = 'en', storage = {} }) {
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        const posts = [];
        page.on('pageerror', error => errors.push(`${file}: ${String(error?.message || error).split('\n')[0]}`));
        await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);
        page.on('request', request => {
            const url = request.url();
            if (url.startsWith(base) || /^(data|blob):/.test(url)) return void request.continue();
            if (!WORKERS.test(url)) return void request.abort();
            if (request.method() === 'POST') {
                try { posts.push({ url, body: JSON.parse(request.postData() || '{}') }); } catch { posts.push({ url, body: null }); }
            }
            void request.respond({
                status: request.method() === 'OPTIONS' ? 204 : 200, headers: CORS,
                contentType: 'application/json', body: request.method() === 'GET' ? '[]' : '{"ok":true}',
            });
        });
        await page.evaluateOnNewDocument((language, seed) => {
            if (window.sessionStorage.getItem('smoke-seeded')) return;   // 刷新页面时保留玩家进度
            window.sessionStorage.setItem('smoke-seeded', '1');
            localStorage.setItem('site_lang', language);
            localStorage.setItem('site_muted', '1');
            for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, value);
        }, lang, storage);
        await page.goto(`${base}/${file}`, { waitUntil: 'load', timeout: 30000 });
        await page.waitForFunction(key => Boolean(window[key]), { timeout: 15000 }, handle);
        return { page, posts, close: () => context.close() };
    }

    async function done() {
        check(errors.length === 0, '全程无 pageerror', errors.join(' | '));
        await browser.close();
        if (fails.length) {
            console.error(`\n${name}：${fails.length} 项失败 ❌\n  ✗ ${fails.join('\n  ✗ ')}`);
            process.exit(1);
        }
        console.log(`\n${name} 全部通过 ✅（${passes} 项断言）`);
    }

    return { open, check, done, fail: error => { fails.push(error.stack || String(error)); } };
}

/** 此刻看得见：在布局里、有面积、不透明 */
export const visible = (page, selector) => page.evaluate(sel => {
    const node = document.querySelector(sel);
    if (!node || !node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const box = node.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
}, selector);

/** 等元素真正显现（浮层多有淡入动画，刚挂上时不透明度是 0） */
export const appears = (page, selector, timeout = 3000) => page.waitForFunction(sel => {
    const node = document.querySelector(sel);
    return node?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
}, { timeout }, selector).then(() => true, () => false);

export const text = (page, selector) => page.$eval(selector, node => node.textContent.trim());

/** 截获下一次剪贴板写入，返回读取器 */
export async function captureClipboard(page) {
    await page.evaluate(() => {
        window.__copied = [];
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: async value => { window.__copied.push(value); } },
        });
    });
    return () => page.evaluate(() => window.__copied.at(-1) ?? null);
}

/** 复制按钮：成功反馈与恢复之后都必须是「一个 SVG 图标 + 文案」，不许退化成 emoji */
export async function checkCopyButton(page, check, selector) {
    const read = () => page.$eval(selector, node => ({ svg: node.querySelectorAll('svg').length, label: node.textContent.trim() }));
    const clean = state => state.svg === 1 && !/\p{Extended_Pictographic}/u.test(state.label);
    const idle = await read();
    await page.click(selector);
    await page.waitForFunction((sel, label) => document.querySelector(sel).textContent.trim() !== label, { timeout: 3000 }, selector, idle.label);
    const copied = await read();
    await page.waitForFunction((sel, label) => document.querySelector(sel).textContent.trim() === label, { timeout: 4000 }, selector, idle.label);
    const restored = await read();
    check([idle, copied, restored].every(clean), '复制按钮：反馈与恢复都保留 SVG 图标', { idle, copied, restored });
}
