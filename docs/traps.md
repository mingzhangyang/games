# 踩坑日志（traps）

> 这里只放**事故复盘**：一个具体的旧 bug、它为什么没被现有检查抓到、以及守住它的回归脚本。
> 现行规则与参数在 `docs/contracts/`，日常速查在 `CLAUDE.md`；三者不重复。
> 新踩的坑写到这里，不要再追加进 `CLAUDE.md` —— 那里曾经积到 44 KB 的流水账。

---

## 布局与层叠

- ⚠️ Never move a stage's decorative background onto an absolutely-positioned `::before`/`::after` without giving it `z-index: -1` inside an isolated stacking context (`isolation: isolate` on the host). An abspos pseudo-element paints **above** a non-positioned `<canvas>` child — it hides everything the canvas draws *and* swallows every pointer event, so the game becomes unplayable while all geometry checkers still pass. This is how gomoku broke in `566dd8f` (wood board moved from `.board-container`'s background to `::before`). Geometry-only audits cannot catch it: assert on the canvas bitmap pixel + `document.elementFromPoint()` + a real click-driven move — `node tests/verify-gomoku.mjs`. The migration script's `ROLE_SPECS["stage"]` therefore no longer strips `position` (a redundant `position: relative` is harmless; losing it is not)

- ⚠️ **`aspect-ratio` is silently inert whenever both axes are already definite.** `.game-stage` supplies `width: 100%`, so any page rule that also sets `height` kills the ratio and the canvas gets stretched to whatever box results — no warning, no console message, and every geometry checker that only looks at widths stays green. This bit twice in the same file family: `.sf-stage { height: 640px }` squashed sword-flight on **every phone** (374×640 where 374×499 was correct), and after that was fixed the landscape rule `height: min(640px, calc(100vh - 72px))` did the same thing to na *and* sf in landscape (measured 844×390: ratio 1.51 vs the logical 0.75). When you size a fixed-aspect stage by height, you must also write `width: auto` (plus `max-width: 100%`) so the ratio drives the other axis. Regression: `verify-desktop-frame.mjs` asserts `|w/h − ratio| < 0.01`; extend it to landscape viewports when touching these rules.

- ⚠️ **A shared-layer rule that changes two properties at once cannot be made opt-in by a `var()` fallback, so it must be gated by a body class.** Every other rule in the desktop block degrades on its own (`max-width: var(--frame-shell-max, var(--frame-max-wide))`), but the sidebar cap sets *both* `max-height` and `overflow-y`. Written unconditionally it reached **tetris**, which at that time had not yet opted in: its 488×930 sidebar became a scroll container with `overscroll-behavior: contain`, so a wheel event landing anywhere over it stopped reaching the document and `verify-tetris-topbar-mobile`'s "滾轮下滚能滚起来" went red (scrollTop=0 / max 53) while every other checker stayed green. Gate it on `body.has-frame-budget` (added by `bindFrame()`), the same not-viewport-dependent criterion `game-drawer.js` uses for `has-stats-drawer`. The general rule: before adding anything to `css/layout.css`, check what it does to the pages that did **not** opt in — `node tools/dev/layout-metrics.mjs` prints all 13 pages for exactly this reason.

- ⚠️ Never put `position: fixed` on `body` of a game page (tetris did, until 2026-09-18). When `html`'s overflow is `visible`, the body's `overflow` is **propagated to the viewport** and the body gets no scroll box of its own; a fixed body then leaves `html` with zero in-flow content, so viewport scrollable height = viewport height and the document **cannot be scrolled at all**. Every path stays at 0 — `scrollTop = N`, `scrollTo()`, `mouse.wheel`, a real touch drag — even though `body.scrollHeight > body.clientHeight` still reports `true`, so it looks scrollable in devtools and to every geometry checker. Symptom: everything below the fold is unreachable (tetris mobile hid Level/Lines/Combo/Next Piece/More Games below SCORE; desktop hid Global Top 5). Keep `body` in flow and use `.game-locked` when you must freeze scrolling during play. Reserve the fixed bottom bar's height on the body: `padding-bottom: calc(<bar height> + env(safe-area-inset-bottom, 0px))`, declared at the **same breakpoint where `.mobile-controls` turns `display: flex`** (≤768px, not only ≤480px) — the bar is 76px (2px top border + 12px padding ×2 + the 50px `.mobile-controls .btn` min-height that the narrow-screen `.btn` rules cannot override), while only 72px was reserved. Regression: `node tests/verify-tetris-topbar-mobile.mjs` (asserts script/wheel/touch scrolling actually moves, and that the last card clears the bar's top edge). ⚠️ That script must start its touch drag **outside** the board — the canvas has `touch-action: none`, so a drag starting on the board legitimately does nothing

- ⚠️ A hit-area expander `::after { position: absolute; inset: -6px }` resolves against the nearest **positioned** ancestor: if its host is `position: static`, the expander becomes an invisible layer stretched over the whole `.game-container` (found on tetris's `.theme-toggle`, which hit-tested at the board centre and over SCORE). It stays silent because `elementFromPoint` still returns whatever paints later, so clicks land — assert a far point instead of eyeballing: `node tests/verify-tetris-topbar-mobile.mjs` requires that a point 40px below and 120px left of the pill does **not** resolve to it. `.icon-btn` already carries `position: relative`; any new expander host must set it too

- A playfield (canvas/board) is an **operating surface, not a button** — never give it `:active`/`:hover` transforms or transitions. `#tetris:active { transform: scale(0.99) }` (removed 2026-09-18) made the board shrink-and-spring on every finger touch, and since `#particleCanvas`/`#lineClearCanvas` are absolutely-positioned *siblings* they do not scale with it, so board and effects drifted apart for the length of the transition (measured: 280×560 → 277.2×554.4, overlays off by 1.4px/2.8px). Keep `transition: none` on the canvas as a guard, keep `touch-action: none` on it, and set `touch-action: manipulation` on `html, body` so a fast double-tap on the surrounding area cannot zoom the page (pinch-zoom stays available — don't use `user-scalable=no`). Regression: `node tests/verify-tetris-touch.mjs` — it must press and hold the board, because the rule only applies while `:active` is live, and a plain "measure the initial layout" check passes on the broken build

- ⚠️ **拔萝卜手机版「用力拔」下方空出 ~280px 白卡片，同时场景里有一根横穿女孩脸前的绿条（2026-09-27 用户截图）。** 三个互相牵连的坑：
  ① `#cp-art-production` 只有 `id`，而图层透明度与预览淡出规则全挂在 `.cp-art-production` 上 —— 整组规则从未生效，
  错位导出的 clouds / hills-farm / garden-mid / soil-back（全挤在画布顶部 1/3，与 `sky.webp` 这幅完整画作里的同名内容错位）
  以 100% 不透明度叠在天空上；② 于是 #28 只好把场景写死成底部 520 的裁切，而卡片被 `align-self: stretch` 拉满，
  多出的高度全落在控制区下方；③ 生产场景沿用了 fallback 的程序叶柄，但 `SCENE.crown` 在萝卜精灵里落在**叶尖**而不是萝卜冠，
  `girl-hands.webp` 又自带整束叶柄 —— 连接线就成了一根悬空绿条。所有检查都绿：smoke 只量「宽度 > 0 / 不横向溢出」。
  修法：补 class、运行时不绘制也不预载这四层、场景 `flex: 1000` 在 520–720 之间吃满剩余高度（永不裁两侧角色）、
  余量交给控制区并居中（纵向排列时 `.cp-meter-block` 必须 `flex: 0 0 auto`，否则它沿纵轴长高、把指针条和按钮拉开）、
  生产场景去掉那根挂在叶尖、悬空的叶柄连线（④ 又把它换成从真实萝卜冠拉进拳头的锥形程序叶柄）。回归：`node tests/smoke-carrot-pull.mjs`（对修前版本 7 项失败）。
  ④ 同日用户追加：女孩胳膊「上下两层、粗得不成比例」。`girl-happy/oops.webp` 本身就画了双臂和握拳，
  `girl-hands.webp` 又叠了一双更大的胳膊 + 叶束 —— 两双胳膊错位半个身位。第一轮只修了绿条、没修这个：
  **分层美术上线时要逐个隐藏精灵对照看，而不是只看合成图。** 修法：删 girl-hands；叶柄改为从真实萝卜冠
  （`carrot.crown`，橙色根体顶端）拉进她自己的拳头（`girl.fists`），再用同一张女孩精灵裁到拳头
  （`#cp-girl-fists` + clipPath）盖在叶柄上 = 握住。回归：smoke 断言「无 girl-hands 精灵」「叶柄数 = manifest 挂点数，第 i 根
  起点在 carrot.crown[i] 12 单位内、终点在 girl.fists[i] 6 单位内且落进拳头裁切框（静止与拔高两种姿态）」，对修前版本 3 项失败。

- ⚠️ **"Mobile" viewports in checks must be the *visible* viewport, not the screen.** iPhone Safari with its toolbars shown gives the page 375×553 (SE) / 390×664 (14), Android Chrome ~360×680; every earlier mobile checker used 390×844, which hid four real defects found in PR #135 (Tetris board under the fixed bar, Gomoku/Reversi boards collapsing to 9–15px cells because their height budget had no touch floor, the Tower Defense portrait rotate prompt centred ~700px down a 1300px stage, Shadow Loom's draggable lamp below the fold while the full-width `touch-action:none` canvas left only 8px gutters to scroll). Height-fitted boards need a **touch floor** (cells ≥ ~20px) and should let the page scroll rather than shrink further; width-fitted portrait canvases need a `dvh` cap so their interactive region stays on the first screen. The fixes live in the reviewed additive stylesheet `css/mobile-fit.css` (`@layer contracts`, layered `!important` because the corrected page rules are frozen unlayered debt — never edit the frozen page CSS for this; the CSS debt / duplication gates reject it). Regression: `node tests/verify-mobile-viewport-fit.mjs` (+ `verify-tetris-topbar-mobile` for Tetris)
- ⚠️ **iOS Safari zooms the whole page when an `<input>`/`<select>` under 16px gets focus — and does not zoom back on blur.** the nickname fields on 18 game pages (`.game-lb-username` 13px, Sword Flight 12.5px, Tetris 14px), Word Daily's guess input on short screens (15px), the index name field and Gomoku's difficulty `<select>` all triggered it. Form controls are 16px under `(width < 1024px), (pointer: coarse)` (in `css/mobile-fit.css`); desktop mouse layouts keep their density. Never fix this with `maximum-scale=1`/`user-scalable=no` (it breaks accessibility zoom). Pages also inherit `touch-action: manipulation` on `html, body` from `css/mobile-fit.css`, so rapid taps (Pull, cells, D-pad) can't trigger double-tap zoom while pinch-zoom still works; a canvas's own `touch-action: none` still wins by intersection. Both are asserted by `verify-mobile-viewport-fit` ①②

- ⚠️ **铺满直角容器的遮罩，四角会露出它本该盖住的场景（2026-10-12 用户截图：画牢「游戏容器四角是直角」）。** `.game-overlay` 在 layout 层自带 `border-radius: var(--frame-radius)`（18px），本意是贴合圆角舞台、由舞台的 `overflow: hidden` 裁成同一形状；可遮罩一旦 `inset: 0` 铺在**直角**容器里 —— 画牢全出血沉浸式舞台、拔萝卜 `.cp-scene-wrap`（底部两角，顶部两角被卡片 22px 圆角裁掉）、塔防桌面沉浸式 `.td-stage`（`border-radius: 0`）—— 四角就留下四小块未模糊、未压暗的画布 / 场景图，看起来像遮罩是圆角而容器是直角。所有几何检查都绿：遮罩尺寸、位置都对。修法：遮罩跟随容器取直角（新页在自己的 `@layer pages` 里写；冻结页走 `css/mobile-fit.css` ⑧ 的 contracts 层，圆角来自 layout 层，普通分层声明即可）。回归：`node tests/verify-overlay-corners.mjs` —— 逐页 × 3 视口把每个遮罩类元素显形，对「铺满包含块」且有圆角的元素在角曲线外取点做真实命中测试（临时 `pointer-events: auto`，只算遮罩之下的层），露出包含块内的画布 / 图片 / SVG / 不透明背景即失败；对修前版本恰好报出这三页。

## 共享层迁移与剪枝

- ⚠️ **Adopting a shared title inside a page-owned flex row moves its margin *into* the row.** Planet Merge's leaderboard title sits in `.pm-lb-head` (title + Today/All-Time tabs, `align-items: center`). Putting `game-lb-title` on the inner `<span>` brought the shared `margin-bottom: 8px` inside the flex row: tabs centre on the title's margin box, so the title rode ~4px above the tabs, and the row's own `margin-bottom: 8px` doubled the gap. Fix: the row itself carries `pm-lb-title game-lb-title` (the `#pm-lb-title` id stays on the text span the runtime writes), and the row's duplicate margin is retired via `reviewedDeclarationRetirements`. Geometry checkers that only read the title's computed style pass either way — look at the screenshot.

- Pruning shared-layer duplicates must never drop `color` / `font-family` / `backdrop-filter`: they are the page's own palette, font and material, and `css/layout.css` provides no replacement. Removing them once turned every topbar icon pure black and dropped the pages onto the browser's default serif font. The migration script's `BODY_STRIP` / `ROLE_SPECS` lists now exclude them, and `tests/fg-audit.mjs` guards the regression

- ⚠️ **A migration script must never replace an existing node with a freshly generated one.** Doing so silently drops its `id`, and the page JS is still calling `getElementById` on it: `sf-btn-sound` / `na-btn-sound` vanished and `js/sword-flight.js:775` / `js/needle-awn.js:928` threw a null deref **inside the constructor**, so both pages failed to boot at all; `wd-btn-help` went with its wrapper and left the help modal with no entry point. `apply-header-footer.py` now refuses to write when any `id` would disappear — keep that guard

- ⚠️ **对象式 `manualChunks` 会把列出模块的整条依赖图打进该分块。** 2026-09-21：`math-rain/main.js` 被放进 `math-rain-core`，它 import 的 `safe-storage` / `site-settings` / `icons` / `analytics` 跟着进去；其它 14 个页面为了拿这些共享导出必须加载整个 `math-rain-core`，顶层 auto-init 在缺 `#game-canvas` 时弹出「❌ 游戏初始化失败」。源码态 `npm run dev` 走模块图，**只有 prod 产物会中招**，对源码跑 smoke 全绿。规约：不要再给带页面副作用的入口写对象式 `manualChunks`；auto-init 必须先确认宿主 DOM（`main.mr-main` + `#game-canvas`）。回归：`node tests/verify-chunk-isolation.mjs`（配置无 `manualChunks` + 门闩存在 + 若有 dist 则其它 HTML 不得引用 `assets/js/math-rain*`）

- ⚠️ **Never delete a nested HTML block with a lazy `.*?</div>` regex — it stops at the *innermost* closer and leaves orphaned closing tags behind.** Removing sword-flight's sidebar `more-games` card this way matched through `</div>` of `.more-games-links` instead of the card's own, leaving two stray `</div>` that closed `<aside>` and `.game-shell` early. The visible symptom was three steps removed from the cause: `<footer>` ended up a *sibling* of `.game-shell`, so `bindFrame`'s `shell.querySelector(':scope > .game-footer')` returned null, `--frame-chrome` silently dropped 143px → 70px, the stage was computed too large and the page overflowed. A `count('class="more-games"') == before - 1` assertion passed straight through it. Walk the tags and balance the depth instead, assert `block.count('<div') == block.count('</div>')` on what you cut, and verify the *structure* afterwards (ancestor path of a known node vs. the baseline) — not just that the target string is gone. `verify-desktop-frame.mjs` now asserts topbar and footer are **direct children** of `.game-shell`, because `bindFrame` degrades silently otherwise.

- ⚠️ When a codegen script appends to a JS object literal, **adding the missing trailing comma must not `rstrip()` away the line's newline** — that glues the new key onto the previous line and shifts every later offset (it duplicated one key per table across 11 files). Duplicate keys are legal in ES modules, so `node --check` passes and nothing breaks visibly; scan for "same key >2×" instead

- ⚠️ Python's `read_text()`/`write_text()` silently converts CRLF to LF, so any migration script written that way flips the line endings of every file it touches (this bit twice in one session — ~11000 lines of phantom diff). Read bytes, detect the original ending, and restore it on write; before committing, diff endings per file with `git show HEAD:<f> | grep -cU $'\r'`. A `.gitattributes` with `* text=auto eol=lf` would fix it permanently but renormalizes the whole repo on the next `git add -A`, so it needs its own commit

- ⚠️ **A `show()/hide()` helper whose class name exists nowhere is a silent no-op that breaks the game, not the layout.** silk-dew's helpers toggled `is-hidden`; the CSS and every HTML initial state use `hidden` (`.hidden { display: none !important }`). So `hide(start)` never removed the start overlay: it kept painting above the canvas and swallowed **every pointer event**, which surfaced as five unrelated-looking smoke failures — `drags` stuck at 0, the pearl moving 1.4px instead of 400px, `state=playing` instead of `won-level`, and "开始覆盖层未隐藏". This is the same failure shape as the `::before` overlay trap above, and geometry checkers cannot see it. **Always assert the overlay actually lost the class, then drive the real input path** — `tests/smoke-silk-dew.mjs` moves the real mouse in 30 steps and asserts the HUD counter incremented.

- ⚠️ **When a data provider's return type changes, grep every caller for uses that still assume the old type.** `dailyCourse()` was changed to return level *objects* (so callers needn't re-index `LEVELS`), but `startDaily()` still did `this.startLevel(course[0])` with `startLevel(idx) { this.spec = LEVELS[idx] }` → `LEVELS[object]` is `undefined` → `Cannot read properties of undefined (reading 'par')`, so the whole daily mode threw on entry. The smoke run caught it only because it exercises daily after the campaign path. Make the receiver accept both (`const spec = (ref && typeof ref === 'object') ? ref : LEVELS[clamp(ref, …)]`) and, when the value is used for display too, resolve the index with `LEVELS.indexOf(spec)` rather than assuming it *is* one.

- ⚠️ **科学实验室六款游戏的开局玩法提示从来没显示过（2026-10-20 用户反馈「麦克斯韦妖、晶绽进来不知道怎么操作」）。** 提示条的初始态带 `hidden`（`game-hidden-contract` 下是 `display: none !important`），而 md / cb / fv / ec / sd 的 `showToast()` 只加 `is-on`（页面 CSS 里的 opacity 渐显）、从不摘 `hidden`；rd 反过来只摘 `hidden`、不加 `is-on`，`.rd-toast` 默认 `opacity: 0`。于是每关的「先观测…」「缓一点…」、「预算不足」「没人来」这类反馈全都画在一个不可见的盒子里。smoke 只断言类名（`classList.contains('is-on')` / `!contains('hidden')`）——两种写法各自都满足自己那一半，所以一直是假绿。同类的「两套显隐机制叠在一个元素上，只动了其中一套」：改提示条 / 浮层显隐时，两个类一起动，并断言**计算样式**（`display`、`opacity`）。收起也一样：丝露的 `.sd-toast` 只有入场动画、没有 `is-on` 渐隐，修复时只在显示处摘了 `hidden`，提示条就再也收不起来（PR #166 评审抓到）——收起要把这一页实际依赖的那套机制恢复回去，并断言到时真的消失。回归：`node tests/verify-science-howto.mjs`（逐页 × zh/en × 触屏/桌面进第一关，断言提示条沿祖先链的有效不透明度 ≥ 0.9、整条落在舞台内、到时自己收起；对修前版本六页全红）。

## JS 生命周期与时序

- ⚠️ **`this.el[...]` 查找表漏登记 id，控件会静默失效**（扫雷，2026-12-25）：构造函数用一份 id 清单填 `this.el`，
  `ms-btn-pause` / `ms-pause-overlay` 不在清单里，而使用处都写成 `if (this.el['btn-pause'])` —— 不报错，只是什么都不发生。
  后果不止「暂停钮点不动」：切后台会把 `paused` 置真，遮罩却显示不出来、也没有任何恢复入口，**整局卡死**。
  旧校验点了一下暂停钮，但接着就断言「点表情重开」，没人看过暂停有没有发生。给控件写断言时，断言它**自己的效果**。
  回归：`smoke-minesweeper` ①。

- ⚠️ **藏容器之前先看里面还住着谁**（Word Daily，2026-12-25）：成语模式不需要字母数选择器，`updateDiffUi()` 就给整行
  `#wd-diff-row` 加了 `.hidden`；「切换模式」「练习」两个按钮后来从顶栏搬进了同一行，于是进成语模式后再也切不回来，
  而模式会存盘，刷新也没用。只隐藏真正不适用的那个节点。回归：`smoke-word-daily` ②。

- ⚠️ **`setMuted()` 也会触发 `applyLanguage()`**：静音与语言共用 `site-settings:changed`。`applyLanguage()` 里任何「清空结算文案」
  的写法，都等于在结算页点一下静音就抹掉玩家战绩（星球合成）。结算文案只留一个 `renderResultStats()`，两处都调它。
  回归：`smoke-planet-merge` ④。

- ⚠️ **模块级「中止」标志要在入口归零，不能只在设置它的分支里归零**：翻转棋困难搜索超时后 `searchAborted` 留在 `true`，
  之后中等档每个走法都拿 0 分、永远下第一个合法格。`pickAiMove()` 一进门就复位。

- ⚠️ Never reach a module-level `const` singleton through `typeof`: `typeof x` only protects against **undeclared** identifiers — for a `const`/`let` still in its **temporal dead zone** the `typeof` expression *itself* throws `ReferenceError`. So a helper written as `function current() { return typeof game !== 'undefined' ? game : null; }` cannot protect itself, and it fails exactly when it is needed most: the constructor runs before `const game = new Tetris()` finishes, so anything the constructor calls (`init()` → `updateDisplay()` → `updateHud()` → `renderThemeToggle()`) blows up with `Cannot access 'game' before initialization`. Use a mutable holder assigned right after instantiation and read that:
```js
var gameRef = null;                       // 模块级 var，无 TDZ
function currentGame() { return gameRef; } // 延迟解析，任何时刻调用都安全
const game = new Tetris();
gameRef = game;
window.game = game;                       // 与 sword-flight 一致，便于回归脚本观察
```
Also pass the instance in where you already have it (`updateHud(g = currentGame())`, `renderThemeToggle(this.isRainbowTheme)` from inside the class) so the constructor path never depends on the binding at all

- Also treat a `cancelAnimationFrame` as incomplete until you **null the id**: `animationId` is the single source of truth for "is the loop running", so leaving a stale id behind (tetris's `init()` did, until 2026-09-19) makes every downstream `animationId !== null` guard report a running loop forever — the drawer's "pause the game while open" then silently no-ops on the second start. Set `this.animationId = null` next to both `cancelAnimationFrame` sites

- ⚠️ `getComputedStyle().maxHeight` **resolves `dvh` to px** (`90dvh` on a 844px-tall viewport reads back as `759.6px`), so an assertion like `/dvh/.test(cs.maxHeight)` can never pass — it is a bad test, not a bad value. When the authored *unit* is what matters (e.g. proving the drawer cap tracks the mobile address-bar inset instead of `vh`), assert the **CSS source**: `readFileSync('css/layout.css', 'utf8')` + `/--drawer-max:\s*90dvh/`. Assert computed px only for the derived effect (panel height ≤ cap)

- ⚠️ **A host-mismatched class name makes a whole CSS block silently inert — and the symptom shows up three steps away.** silk-dew's `renderLevelGrid()` emits `class="sd-chip"` while `css/silk-dew.css` defined `.sd-level-chip`. Nothing errored: the container rule (including its `color: var(--tok-text)`) simply never applied, so `.sd-chip-num { color: inherit }` inherited the **black** text colour of the light-surface start overlay it sits inside. On the dark garden background the level numbers were invisible, and `fg-audit` flagged it as `纯黑=20 span.sd-chip-num`. The fix is not "add a color to the child" — it is to make the selector match the emitted class. **Whenever JS generates DOM, grep the CSS for the exact class string the JS writes** (`Grep '"sd-chip"' js/` vs `Grep '\.sd-chip' css/`); a checker that only inspects colours will keep reporting the same 20 hits no matter how many times you patch the child. Corollary: a component that can sit on **both** a light and a dark surface must declare its own colour — never `inherit`.

- ⚠️ **Size a canvas from `clientWidth`, never from `getBoundingClientRect().width`.** silk-dew's `resize()` used the rect (fractional, e.g. 491.33) while `verify-desktop-frame.mjs` compares the backing store against `clientWidth` (integer, 491). Rounding down left `attrW 488 < clientW 491` at every desktop width — the browser then scales a 488px buffer into a 491px box, i.e. a permanently blurry canvas, and the checker calls it `画面糊`. Use `canvas.clientWidth / logicalWidth` (lumen's口径) and remember to also listen for `game-frame:changed`: `--frame-chrome` writing changes the stage width *after* the initial resize, so a `resize`-only listener misses it.

## 桌面舞台预算与画布缩放

- ⚠️ **`ctx.scale()` is cumulative — a resize handler added on top of it doubles the zoom on the second call.** needle-awn's `setupCanvas()` used `ctx.scale(this.dpr, this.dpr)`; the moment it gained a resize listener it would have blown up. Use idempotent `ctx.setTransform(s, 0, 0, s, 0, 0)` in any resize-driven canvas sizing (see gd/na/sf).

- ⚠️ **`--frame-chrome` feedback loop**: chrome → stage width → shell max-width → topbar width → possible topbar wrap → topbar height → chrome again (td's three state pills sit exactly on this path). Guards in `bindFrame`: 1px dead-band, rAF-batched writes, lock + `console.warn` after 10 writes in 500ms; `verify-desktop-frame.mjs` reads `--frame-chrome` twice 500ms apart and asserts equality.

- ⚠️ **Inline `style.width` self-lock** (hs/pm): `resize()` wrote `canvas.style.width`, then read `canvas.clientWidth` as the next input — inline beats `width: 100%`, so the canvas never grew with a wider stage. Measure the parent (`.hs-stage`/`.pm-stage`) instead. Related: hs/pm's `usedH` used to measure `.game-main`'s non-stage children (= the sidebar, not "viewport minus topbar/footer" as the comment claimed); measure `.game-shell` children excluding `.game-main`.

- ⚠️ **`--frame-chrome` is only correct for the `topbar / main / footer` shell shape that `bindFrame` assumes.** gomoku's shell has five in-flow children (topbar · status bar · board · controls · footer), an 18px flex `gap` between each, and 12px of padding on the stage itself — bindFrame counted 166px of a real 334px, so the board was laid out 138px too tall and the desktop page scrolled. Pass the remainder through `extraChrome`, and when summing there, add **heights and `gap` but never margins on the footer**: `.game-footer` carries `margin-top: auto`, whose computed value is the leftover whitespace, so counting it makes the board shrink, which creates more whitespace, which shrinks it again. Heights and gaps are slack-independent and therefore a stable fixed point.

- ⚠️ **Capping a sidebar means deciding what may fall below the scroll line.** Opting tetris into the sidebar cap put **Pause and Restart** outside the visible area at 1280×900 — reference content scrolling is fine, live game controls scrolling is not. The fix was ordering, not geometry: `.info-box.controls` now sits first in the sidebar, ahead of `#statsPanels`, so only the leaderboard scrolls. Check with the sidebar child-position dump before assuming a cap is harmless. Related: `verify-tetris-topbar-mobile.mjs`'s "tail content reachable" assertion now scrolls every `overflow-y: auto|scroll` container inside the shell before measuring — the point is *reachability*, and nested scroll containers are legitimate; it still fails if the document itself cannot scroll.

## 抽屉 / 顶栏行为

- ⚠️ **The `:has()` trap — this is the one that silently fails.** Do **not** gate the sidebar-yield on `.game-sidebar:has([id$="StatsPanels"])`. By CSS-evaluation time the JS has *already moved* that node into the drawer body (which is the whole point of it), so the sidebar contains no such node, `:has()` never matches, and the sidebar just stays `display: block` — while every other assertion passes. The criterion has to come from a fact that does **not** change with the viewport: `src/platform/game-drawer.js`'s `init()` does `document.body.classList.add('has-stats-drawer')` and `layout.css` uses
  ```css
  @media (max-width: 1023.98px) { body.has-stats-drawer .game-sidebar { display: none; } }
  ```
  tetris was migrated onto this same shared rule (its page-owned duplicate in `css/tetris.css` is gone) so all 7 pages run one code path

- ⚠️ **`bindChrome`'s `owns` must not include `sound` on a page that already wires its own mute button** (9 of them do, and they also do page-private work like `SFX.init()` in that handler). Two handlers on one button means a single click toggles twice — **net effect zero** — while every geometry and label assertion stays green. Only genuinely new buttons (gomoku / tetris) pass `'sound'`. `verify-chrome.mjs` asserts "one click must flip `site_muted`" precisely to catch this

- ⚠️ **Never wire a click handler on your own `[data-chrome="lang"]` button.** silk-dew's `initUI()` bound one on `sd-btn-lang-ui` *and* `bindChrome` bound one → a single click ran `setLang` twice, so `site_lang` was written back to its original value and every visible label looked unmoved (`语言钮未写入 site_lang` / `语言钮自身文案未变`). This is the language-button twin of the `sound` trap above. Ownership is all-or-nothing per role: either the page renders only (`innerHTML = ICONS.globe`) and chrome owns the click, or the page owns it and chrome must not. **Buttons inside an overlay are the exception** — `#sd-start-lang` carries no `data-chrome`, so the page really must bind it, and dropping that handler leaves a dead button.

- ⚠️ **`applyLanguage()` must rewrite `document.title`, and any HUD it is responsible for must render before a game starts.** Two silent gaps found together on silk-dew: (a) `document.title` was never set, so `verify-chrome.mjs`'s "switch language → the footer hint **and** `document.title` must change" stayed red even though every DOM string localised correctly; (b) `updateHud()` guarded the level line with `else if (this.spec)`, so in the menu state (`spec === null`) the HUD kept the static English `Level 1/20` from the HTML and never localised. Both are the same root cause: localisation code that only runs *after* the game starts. Have `applyLanguage()` write `document.title` and call every renderer unconditionally, and give those renderers a sane pre-game default.

- ⚠️ **`getText` on the shared layer means "return the whole table", not "look up one key".** `bindChrome` and `createStatsDrawer` both declare `@param {() => object} getText` and call it as `getText()` — then read shared `.home` / `.sound` / `.stats` / `.close` values off the result. silk-dew was the one page that passed a *per-key* lookup (`(k) => game.t(k)`), so the shared code got `t(undefined)` → `undefined` → `|| {}` → every shared label fell back to its built-in English and stayed there. Seven pages got away with the same mistake being absent; silk-dew's version was invisible in every geometry assertion and only `verify-stats-drawer.mjs`'s `[zh] 文案已本地化` caught it (`stats=Stats close=Close title=Stats` under a 中文 page). The page now exposes `SilkfallGame.textTable()` returning `LANGUAGES[this.lang] || LANGUAGES.en` (which already carries `COMMON_TEXT` on its prototype, so `close` / `moreGames` / `sound` / `language` resolve), and **both** `createStatsDrawer` and `bindChrome` take `getText: () => game.textTable()`. When a shared module's option is a getter, check the call site's *arity*, not just its existence — `(k) => t(k)` looks perfectly reasonable and is silently wrong

- ⚠️ **A shared renderer must not nest its i18n work inside `if (ICONS)`.** `src/platform/game-drawer.js`'s `renderIcons()` originally read
  ```js
  if (ICONS) { /* 图标 */ ; btn.setAttribute('aria-label', statsLabel); /* 文案 */ }
  ```
  i.e. "no icon table handed in" silently also meant "no `stats`/`close` text". Fix it at the *shared* layer — `init()` now calls `this.renderIcons()` unconditionally and the `site-settings:changed` listener only re-renders; do not "fix" it by adding one more call in the affected page. Corollary: when a shared module takes several optional collaborators (`ICONS`, `getText`, `Sfx`), make each *feature* it gates independent of the others — one `if (optionalThing) { …all the rest… }` is a latent per-page bug, not a convenience

- ⚠️ **Label/aria text needs its own per-language assertion.** Geometry and clickability checks stay green while a button silently falls back to English — that is exactly how a missing `close` key slipped through (the i18n migrator unpacked `(ck, cv)` in its `for` loop and then never used it, so only `stats` was ever written). `verify-stats-drawer.mjs` now asserts `aria-label` on the Stats button, `aria-label` on the close button and the drawer title for **both** `zh` and `en`. Two gotchas: the language is stored under **`site_lang`** (`LANG_KEY` in `src/platform/site-settings.js`) — seeding `'lang'` leaves the page on its `navigator.language` default and makes every "Chinese didn't apply" failure a *phantom*; and the tables are named **`LANGUAGES`** on pm/hs/td/gd (`this.TEXT` is only a class-property alias) but `I18N` on na/sf

- ⚠️ **A viewport-level start screen must not cover the topbar, and once it doesn't, the topbar's in-round HUD becomes visible on the menu** (PR #169, 2026-10-20). Removing the start-menu sound duplicates left Reversi / Minesweeper with no reachable sound switch: `#rv-start` / `#ms-start` are `position: fixed; inset: 0` layers stacked above the topbar, and `verify-chrome`'s `btn.click()` went straight through the obstruction (now an `elementFromPoint` hit test + `page.mouse.click`). Raising the topbar (`z-index` above the layer, content padded by `--game-topbar-bottom` from `src/platform/topbar-clearance.js`) then exposed three more things the cover had been hiding: ① the in-round HUD (mine counter / face / timer / Pause, Reversi's score cards) sat on the menu — hide it with `visibility` (not `display`, so the topbar height doesn't jump at game start) behind `:has(#xx-start:not(.hidden))`; ② Minesweeper's topbar wrapped to two rows at 320px (4px short; the timer dropped to row 2 and the bar grew to 92px), squeezing the menu; ③ light-theme counters at 3.0–3.6:1 that `verify-theme` had skipped because covered text is not audited. `tests/verify-topbar-row.mjs` now asserts one topbar row at 320 / 375 (tower-defense's two rows are by design), no ellipsis-truncated topbar text, and that the start-screen HUD hides and comes back. Also: a two-part icon written as **two sibling `<svg>`s** only renders as one glyph if JS replaces it with the `icons.js` single-SVG version — the static `#ms-flagmode` never was, so its pole and flag sat 20px apart and looked clipped

## 结算与渲染单一出口

- Render the game-over state from **one** place, not inline in the end handler. Two traps found in gomoku on 2026-09-18: (1) `endGame()` returned straight after `showModal()`, so the status bar still read "Black's Turn" while the overlay read "Black Wins!"; (2) `applyLanguage()` re-localised the overlay title and buttons but **not** the result message, so switching language left "Black Wins!" under a 中文 title. Pattern: keep the result in state (`lastResult`) + one `resultText(t)` renderer shared by `endGame` and `applyLanguage`, and let `updateStatus()` branch on the ended state. Note the path is reachable even though the overlay covers the top bar — Tab + Enter dispatches the element's own `click`, bypassing hit-testing — while `page.click()` on such a covered control just closes the overlay, so assert with `page.$eval('#id', el => el.click())` (see `tests/verify-gomoku.mjs`)

## 按钮与图标

- Emoji as a *button label* also breaks vertical centring, not just policy: `🌈 Theme` at 10px measured 4px above the pill's centre (7px gap above vs 15px below), because the emoji's font metrics inflate the line box while `display: block` + `line-height: normal` places the Latin text on the shared baseline. Use inline SVG + a flex host + `line-height: 1` so centring comes from layout, not glyph metrics; keep label + `aria-pressed` in **one** renderer (`renderThemeToggle()` in `src/games/tetris/runtime.js` — three code paths used to write this label, and a rewrite without the icon silently drops it). The theme toggle is a real `<button>` now, so it is keyboard-focusable. The former short-viewport gap (board bottom under the fixed bar — 320×568 hid 124px, iPhone SE Safari 375×553 hid 139px, and ≤480px live play locks scrolling so those rows were never reachable) was fixed in PR #135: on ≤768px the board width is `min(280/340px, (100dvh − 140px − safe-area) / 2)` (154px reserve at ≤340px where the topbar wraps; rule in `css/mobile-fit.css`), asserted by `verify-tetris-topbar-mobile`

## 校验基础设施

- ⚠️ **测试自建的 HTTP 服务器收尾要 `closeAllConnections()`**：`server.close()` 会等每条连接自己断开，而浏览器的
  预连接 / keep-alive 套接字可能一直不断。`verify-shadow-loom-loading` 因此约十次里有一次断言全过却挂到 180 秒超时。
  先 `close()` 再 `closeAllConnections()`，或者先关浏览器。

- ⚠️ **新的浏览器脚手架要登记进 `verify-all.mjs` 的 import 推断**：编排器靠源码里有没有
  `puppeteer-core` / `./lib/browser.mjs` / `./lib/game-test.mjs` / `./lib/smoke-page.mjs` 判断一项是否需要服务器。
  只 import 自己新写的封装，会被当成离线项直接跑，报 `ERR_CONNECTION_REFUSED`。

- ⚠️ **确定性回放的边界：输入落在「第 N 次 step 之后、第 N+1 次之前」。** 萤火信号的 `replay(level, seed, inputs, ticks)`
  第一版写成 `while (tick < ticks) { 应用本 tick 输入; step() }` —— 停在 `ticks` 时，恰好属于 `ticks` 的输入被丢掉。
  浏览器里点完最后一下立即取指纹，与 Node 回放差一个输入，`smoke-firefly-signal` 的「浏览器 == Node」断言红了；
  模拟本身没有错。修法：循环里先应用输入、再判断是否停。凡是「按 tick 记录输入 + 回放」的游戏都照此写。

- ⚠️ **沉浸舞台里的画布必须包一层 div。** `layout.css`「开始菜单」规则在 < 1024px 菜单显示期间把舞台的**直接子**
  `canvas` 设为 `height:auto !important`；绝对定位铺满舞台的画布于是按后备缓冲像素（CSS × dpr）撑高。
  firefly-signal 用 `.fs-scene` 包住画布。见 `layout.md` §7.2。

- ⚠️ **「菜单在舞台里」不代表「菜单看得全」。** 2026-09-26 用户截图发现晶绽手机版只露出 1–2 行关卡：
  舞台内浮层是 `absolute + inset:0 + overflow-y:auto + 隐藏滚动条`，高度等于画布（手机上 280–500px），
  关卡网格被压进一个看不出能滚的盒子 —— 晶绽 / 涟漪 / 焰语 20 关只可点 10 个，电路谜题 0 个，
  11 个游戏中招。所有几何检查器都是绿的：它们只量「在不在舞台里」，不量「能不能点到」。
  修法见 `layout.md`「开始菜单」（`.game-overlay--menu`）；回归：`node tests/verify-start-menus.mjs`
  （对 main 跑有 19 项失败，修后全绿）。教训：可达性要用 `scrollIntoView` + `elementFromPoint` 逐个按钮断言。
  第一版只测竖屏、只点数字关卡按钮，漏了 needle-awn 横屏：它的舞台有固定高度 + `overflow:hidden`，菜单长高后
  被裁掉，而它的菜单里没有数字按钮、也不「内部溢出」—— 三条断言全部绕过（PR #15 Copilot 评审指出）。
  现在视口含 844×390，按钮不限数字，并单独断言「菜单没被裁剪型舞台截断」。

- ⚠️ **`tests/lib/serve-static.mjs` 不回退 `public/`，于是 `public/` 下的一切在校验里都是 404 —— 而且没有任何检查会因此变红。**
  Vite dev 与 `dist/` 都把 `public/` 挂在站点根，但这台校验服务器只认仓库根：`/sw-register.js`、`/analytics.js`、
  `/manifest.json` 一直是静默 404（`<script src>` 失败不抛 pageerror）。2026-09-25 主题 P0 加入同步脚本
  `/theme-boot.js` 后才暴露：夹具页里 boot 看起来工作正常，真实页面上 `data-theme` 却全是 `null`。
  修法：serve-static 按 Vite 的语义回退 `public/`（`sw.js` 与 `sw-register.js` 刻意除外——源码态校验不装
  Service Worker，免得缓存串扰各校验器、绕过请求拦截；只排除 `sw.js` 不够，`sw-register.js` 仍会去注册并
  报「fetching the script 404」console 错误，smoke-circuit / smoke-silk-dew 因此红过）。回归：`node tests/verify-theme.mjs` 的「真实页面」段断言每页 `data-theme`
  必须存在，回退一失效就红。教训：任何「依赖 `public/` 资源」的新校验，先 `curl` 一下它在校验服务器上是不是 200。

- ⚠️ **`networkidle2` + 固定 sleep 当就绪条件，是 verify 慢的主因；而「快」不能靠改测法换。** 2026-09-28 实测
  `verify:quick` 串行 1207s，其中 `desktop-frame` 一项 563s：180 次访问（18 页 × 5 视口 × 2 语言）每次
  `goto` + 写语言后 `reload` 两次 `networkidle2`（本地页 `load` ~100ms，`networkidle2` ~850ms —— 它要等 500ms
  网络静默），再固定 sleep 1.1s。改法：`evaluateOnNewDocument` 预写 `site_lang` 省掉 reload；`waitUntil: 'load'`
  + 显式就绪（`document.fonts.ready`、`--frame-chrome` 已写入、连续两帧布局不变）；4 标签页并发 → 71s，
  180 个画布宽读数与旧版**逐字节一致**，注入溢出仍 10 项全红。
  ⚠️ 两个没采用的「更快」写法：一是同页 `setViewport` 连测五档视口 —— 那测的是 resize 路径而不是首屏，
  hs/pm 的 inline-width 自锁（见「桌面舞台预算」）只在首屏暴露；二是并发标签页不加
  `--disable-background-timer-throttling` / `--disable-renderer-backgrounding` —— 后台页 rAF 被节流，就绪判定等不到新帧。
  提速后必须拿新旧版本跑同一批页做全量读数比对 + 注入缺陷反向验证，不能只看「还是绿的」。

- ⚠️ **模块脚本没取到时页面「静默」不启动：没有 `pageerror`，断言报的却是文案 / 标签缺失。** `dist:verify-stats-drawer`
  （2026-10-24 CI、2026-12-25 本地）和 `dist:verify-chrome`（2026-12-25 PR #198 的 CI）各自偶发过：某次访问里标题、语言、
  静音钮全停在静态 HTML 的状态，重跑即过。2026-12-25 接上诊断后抓到一次：入口脚本 200，但 3 个 `modulepreload` 依赖同时
  `net::ERR_ABORTED`，整张模块图因此没有执行；事后重新 import 入口成功。取消发生在请求刚发出、
  还没有响应的几十毫秒内，当时 Service Worker 一直是 running / activated。对构建产物重复访问：经 Service Worker 约 3,900 次里
  10 次有脚本请求被取消，绕过它约 1,750 次里 0 次 —— 判断是 Chromium 在 Service Worker 控制页面上的内部竞争（没有查到浏览器源码层面）。
  浏览器有时会自己重新请求，没有时页面就不启动（换成可靠的启动信号后，约 1,070 次访问里确认 1 次）。线上回访用户同样由
  Service Worker 控制，所以也可能遇到。
  **补救**：`public/theme-boot.js` 监听入口 `<script type="module">` 的 `error`，自动刷新一次，由 `tests/verify-module-recovery.mjs` 守住。
  运行时动态 `import()`（math-rain 的启动链、首页中文翻译）失败不触发这个事件，不在补救范围内。
  现在两个校验器都接了 `tests/lib/page-boot.mjs`：用「启动代码写过 DOM」当就绪条件（静音钮的 `aria-pressed`，不能用 `title`：多数页面的静态 HTML 就有），代替 `domcontentloaded` + 固定 sleep；
  断言失败时打印请求、脚本来源（是否经 Service Worker）、console 错误和重新 import 入口的结果。
  再遇到时先看这份记录，不要直接重跑了事；新的跨页校验器需要等启动时也用它。

- ⚠️ **CDP `CSS.enable` 会让同一页之后的 `waitForNetworkIdle` 永远等不到静默。** 2026-10-08 PR #117 给
  `verify-theme` 加 primary hover 审计（`CSS.forcePseudoState` 需要先 `CSS.enable`）后，该页随后的深色导航每次都
  卡满 8s 超时：页面层看不到任何挂起请求（开着请求拦截时，CSS 域触发的内部请求被 Puppeteer 记为 in-flight 却永不结束），
  `CSS.disable`、不 detach 都无效。26 页 × 2 视口累计把本项从 112s 拖到 222s，CI 上以 exit 124（180s 步骤上限）失败，
  而断言全绿。修法：用过 CSS 域的页不再导航，下一轮换同 context 的新页（导航次数不变，pageerror 两页合并断言）。
  教训：新校验器里开 CDP 域前，先想清楚这一页之后还要不要等网络空闲；单项耗时翻倍要当失败对待，不能等它撞上步骤上限。
  编排层同步改了：`verify-all` 离线项全并发、浏览器项 `--jobs` 池（并发输出缓冲成整块），`--changed` 按 diff 选项。

- ⚠️ **verify-all 的单步上限是通用的 180s（在线项）/ 120s（离线项），耗时随注册表线性增长的校验器会悄悄逼近它。** `verify-stats-drawer` 每个抽屉页约 11s 固定动画等待，它实际跑的 16 页（drawer cap 17 页减去单独测的 Tetris）在 PR #134 的 CI 上已是 179.6s；PR #135 每页多一个样式表请求就被判 124 超时，而本地 `main` 与分支同样是 ~177s —— 不是回归，是预算没人管。这类校验器在文件里声明 `// verify-all: timeout=<ms>`（`discover()` 读成 `step.timeoutMs`），不要靠全局 `VERIFY_STEP_TIMEOUT` 或删等待来凑。

- ⚠️ **无头 Chrome 里 `(hover: hover)` 永远不匹配，任何指针媒体查询都测不到「鼠标设备」。** 本机与 CI 的无头 Chrome
  都报告没有指针：`hover: none`、`pointer: none`。`Emulation.setEmulatedMedia({ features: [{ name: 'hover', … }] })` 和
  `--blink-settings=primaryHoverType=…` 都不生效。所以一旦悬停规则按约定包进 `@media (hover: hover)`（`chrome.md` §1.6），
  `page.hover()` 或 `CSS.forcePseudoState(['hover'])` 读到的就是「没有悬停样式」，断言「悬停有反馈」会假红。
  反方向的断言（触屏下强制 `:hover` 外观不变）在无头里照样有效：没包媒体查询的规则依然生效，会被抓出来。
  `verify-topbar-states` 的桌面轮在 CSSOM 里把 `CSSMediaRule` 的 `media.mediaText` 改写成 `all` 来模拟鼠标设备，
  触屏轮（`hasTouch` + `isMobile`）保持原样。新校验器要断言悬停效果时照此办理。

## codegen 脚本

- ⚠️ **Never mutate a string while iterating its own match offsets.** The dedupe pass in `add-drawer-i18n.py` sliced `block` inside a loop over `finditer(block)` — the offsets are relative to the *original* string, so once the first removal shifts them, every later cut lands on arbitrary characters (it split `'开始新的每日挑战？…'` mid-string), and reassembling with `tail[len(block):]` reused an already-shortened length. All six JS files became syntax errors and had to be hand-repaired, because the damage spanned entire i18n tables and `git checkout` would have discarded the session's real work. Safe form: collect every hit's **absolute** `(start, end)`, delete **backwards on the whole `src`**, return once. Pair it with: `--dry` support, a `cp`'d scratch copy + `node --check` before touching real files, and **`md5sum` twice** to prove idempotence — never trust the script's own printed "skipped" report, since `tail -N` truncates lines and misleads. Related: a dedupe window that starts at `pos` can never see the key it is looking for, because `pos` points at that key's own indentation and the slice has no leading `\n` for `r'\n[ \t]*key:'` to match — start the preview at `pos - 1`

- ⚠️ **迁移器会静默空转，而空转和成功长得一模一样。** 2026-09-20 排查发现两处叠在一起：
  (1) `add-drawer-i18n.py` / `add-chrome-i18n.py` 的表定位正则还是 `const LANGUAGES = {`，
  而 P2 的 i18n 收敛早把源码改成了 `const LANGUAGES = makeText({` —— 12 个页面全部匹配不上，
  脚本逐页打印「!! 找不到表」然后**以 0 退出**，看上去和「无事可做」没区别；
  (2) 页面清单是手写数组，新游戏不补进去就根本不在循环里，连一行输出都不会有。
  两者合起来：lumen 上线后跑 CLAUDE.md 写的那套迁移命令，屏幕上一片祥和，实际什么都没发生。
  规约：迁移器的页面清单一律 `REGISTRY.with_cap(...)` 派生；表名走 `i18nVar`；
  `!!` 必须换成非零退出（`return 1 if bad else 0`）；跨版本的结构假设（表被 `makeText(...)` 包过）
  写进正则时要同时认新旧两种形态。反向验证：摘掉一条注册表条目跑脚本，必须红。
- ⚠️ **修活一个迁移器之前，先确认它要写的东西现在还该不该写。** 上面那两个脚本一旦恢复匹配，
  就会按 P2 之前的清单往每页插 `sound` / `moreGames` / `close` —— 而这三个键那时已被收进
  `src/platform/i18n.js` 的 `COMMON_TEXT`，靠 `makeText` 原型链兜底，页面里留副本会被
  `verify-i18n.mjs` 的「无公共键字面量副本」判红。也就是说「修好」的脚本会当场把 12 个页面改红。
  判据同样不能再抄一份：当时的迁移辅助脚本改为读 `COMMON_TEXT` 的键集合并剔除（脚本已删除，见 git 历史）。
- ⚠️ **收紧一条断言时，先确认宽松版不是在容忍某种合法形态。** 给 `add-chrome-i18n.py` 加
  「缺 hint 文案要报错」之后，minesweeper 立刻两条 `!!` —— 它的页脚提示本就是按插旗模式切换的
  `hintDefault` / `hintFlagMode` 两条，不是单个 `hint`。正确做法是按事实放宽成 `hint\w*` 家族，
  而不是给 minesweeper 加一条豁免：豁免会把「这页有合法的另一种形态」记成「这页有问题」。
