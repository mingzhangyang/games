#!/usr/bin/env node
// Keep game entrypoints from regressing into monoliths after architectural extraction,
// and page stylesheets inside @layer (docs/contracts/style.md §4.4).
import { statSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import postcss from 'postcss';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const budgets = {
    'src/games/tower-defense/index.js': 30 * 1024,
    'src/games/tower-defense/runtime.js': 45 * 1024,
    'src/games/tower-defense/render/scene-renderer.js': 45 * 1024,
    'src/games/sword-flight/index.js': 30 * 1024,
    'src/games/sword-flight/runtime.js': 30 * 1024,
    'src/games/sword-flight/render/world.js': 48 * 1024,
    'src/games/gravity-slingshot/index.js': 16 * 1024,
    'src/games/gravity-slingshot/runtime.js': 56 * 1024,
    'src/games/bond-forge/index.js': 16 * 1024,
    'src/games/bond-forge/runtime.js': 76 * 1024,
    'src/games/needle-awn/index.js': 16 * 1024,
    'src/games/needle-awn/runtime.js': 66 * 1024,
    'src/games/ripple-duet/index.js': 16 * 1024,
    'src/games/ripple-duet/runtime.js': 60 * 1024,
    'src/games/hoop-shot/index.js': 16 * 1024,
    'src/games/hoop-shot/runtime.js': 60 * 1024,
    'src/games/carrot-pull/index.js': 16 * 1024,
    'src/games/carrot-pull/runtime.js': 32 * 1024,
    'src/games/lumen/index.js': 16 * 1024,
    // Lumen 2026-10 拆分：runtime 只剩状态机与编排，画法 / DOM 各自成模块
    'src/games/lumen/runtime.js': 16 * 1024,
    'src/games/lumen/render/pieces.js': 14 * 1024,
    'src/games/lumen/render/board.js': 8 * 1024,
    'src/games/lumen/ui/view.js': 12 * 1024,
    'src/games/circuit/index.js': 16 * 1024,
    'src/games/circuit/runtime.js': 60 * 1024,
    'src/games/circuit/model/levels.js': 24 * 1024,
    'src/games/tetris/index.js': 16 * 1024,
    'src/games/tetris/runtime.js': 64 * 1024,
};
let failed = 0;
for (const [file, max] of Object.entries(budgets)) {
    const path = join(ROOT, file);
    if (!existsSync(path)) {
        console.error('✗ missing ' + file);
        failed++;
        continue;
    }
    const size = statSync(path).size;
    const ok = size <= max;
    console.log(`${ok ? '✓' : '✗'} ${file}: ${size} / ${max} bytes`);
    if (!ok) failed++;
}

// ── CSS 分层：css/ 下的规则都要写在顶层 @layer 里，且 @layer 不得互相嵌套 ──
// 未分层规则会压过所有共享契约；嵌套会变成 pages.accessibility 这样的子层，优先级随之改变。
// 名单只减不增：给某个文件分完层就从这里删掉（留着会报错）。新文件不要加进来。
const UNLAYERED_LEGACY = new Set([
    'tetris', 'firefly-signal', 'hoop-shot', 'chinese-checkers',
    'minesweeper', 'word-daily', 'index', 'tower-defense',
].map(name => `css/${name}.css`));
// 共享骨架，不是页面样式；其中少数规则（.sr-only、抽屉内部）未分层。
const SHARED_SKIP = 'css/layout.css';

const atRules = node => {
    const chain = [];
    for (let p = node.parent; p; p = p.parent) if (p.type === 'atrule') chain.unshift(p);
    return chain;
};
const cssFiles = readdirSync(join(ROOT, 'css'), { recursive: true })
    .map(f => 'css/' + String(f).replaceAll('\\', '/')).filter(f => f.endsWith('.css') && f !== SHARED_SKIP).sort();
for (const file of UNLAYERED_LEGACY) {
    if (cssFiles.includes(file)) continue;
    console.error(`✗ ${file} 已不存在：请从 UNLAYERED_LEGACY 名单里删掉`);
    failed++;
}
for (const file of cssFiles) {
    const unlayered = [];
    const nested = [];
    postcss.parse(readFileSync(join(ROOT, file), 'utf8'), { from: file }).walkRules(rule => {
        const chain = atRules(rule);
        if (chain.some(a => /keyframes$/i.test(a.name))) return;
        const layers = chain.filter(a => a.name === 'layer');
        const where = `${file}:${rule.source.start.line} ${rule.selector.split('\n')[0]}`;
        if (!layers.length) unlayered.push(where);
        else if (layers.length > 1) nested.push(`${where}（${layers.map(a => a.params).join(' > ')}）`);
    });
    const problems = [];
    if (UNLAYERED_LEGACY.has(file)) {
        if (!unlayered.length) problems.push('已全部分层：请从 UNLAYERED_LEGACY 名单里删掉');
    } else if (unlayered.length) {
        problems.push(`有 ${unlayered.length} 条规则不在 @layer 里，请移进 @layer pages { … }：`, ...unlayered.slice(0, 3));
    }
    if (nested.length) problems.push(`有 ${nested.length} 条规则嵌在两层 @layer 里，请改成并列的顶层块：`, ...nested.slice(0, 3));
    if (!problems.length) continue;
    console.error(`✗ ${file}: ${problems.join('\n    ')}`);
    failed++;
}
console.log(`CSS 分层：检查 ${cssFiles.length} 个文件，尚未分层 ${UNLAYERED_LEGACY.size} 个`);

process.exit(failed ? 1 : 0);
