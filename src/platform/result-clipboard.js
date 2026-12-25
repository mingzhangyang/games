import { ICONS } from './icons.js';

// Only report success when a real clipboard write or legacy fallback succeeds.
export async function copyResultText(text) {
    try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        // Permission denied or unavailable: attempt the legacy selection API.
    }
    if (typeof document === 'undefined') return false;
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0;left:-999px;top:-999px;';
    try {
        document.body.appendChild(area);
        area.select();
        return document.execCommand('copy') === true;
    } catch {
        return false;
    } finally {
        area.remove();
    }
}

const feedbackTimers = new WeakMap();

/**
 * 复制按钮的瞬时反馈：成功时「✓ 已复制」，到时恢复。图标一律是内联 SVG ——
 * 各页曾各写一份 `textContent = '📋 …'`，点一次复制就把 SVG 图标永久换成 emoji。
 * label / copied 传函数：反馈期间切了语言，恢复出来的也是新语言。
 */
export function showCopyFeedback(button, { ok, label, copied, duration = 1600 }) {
    if (!button) return;
    const paint = (icon, text) => { button.innerHTML = `${icon}<span>${text}</span>`; };
    clearTimeout(feedbackTimers.get(button));
    paint(ok ? ICONS.check : ICONS.copy, ok ? copied() : label());
    feedbackTimers.set(button, setTimeout(() => paint(ICONS.copy, label()), duration));
}
