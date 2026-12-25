/**
 * 全球战报的协议面：客户端发什么 mode，Workers/word-daily-stats.js 就得认什么。
 * 两边曾经对不上（客户端发 en-5，Worker 只认 en），英文战报一直 400；
 * tests/verify-word-daily-stats.mjs 用真实 Worker 源码锁住这份约定。
 */
export const STATS_URL = 'https://word-daily-stats.orangely.workers.dev';

/** zh 或 en-<字长>：英文每种字长是不同的题，战报各记各的 */
export function globalReportMode(langMode, wordLength) {
    return langMode === 'zh' ? 'zh' : `en-${wordLength}`;
}
