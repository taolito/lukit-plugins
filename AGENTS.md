# AGENTS.md — Lukit Plugins Monorepo 工程与界面设计规范

本文件面向开发或重构 `lukit-plugins` 的 AI 编程助手与开发者，分为两部分：
1. **单仓工程与纯 TS 约束**（构建、模块化、类型安全、独立发版）
2. **Lukit 插件界面设计规范**（Windows 11 24H2 / Fluent Design 2 视觉 Token、自适应尺寸、组件规范与自检清单）

---

## 第一部分：单仓工程与纯 TS 规范

### 1.1 仓库结构

- `packages/shared/` — `@lukit-plugins/shared`（私有构建期内联包，零运行时外部依赖）：
  - `src/theme.ts` — 统一主题/材质同步（`window.__LUKIT_THEME__`、`onEnter`、`onThemeChange`、`lukit.theme.get()`）
  - `src/dom.ts` — 极薄 DOM 工具（`escHtml`、`byId`、`copyTextWithFeedback`、`setIconSvg`）
  - `src/tokens.css` — 宿主一致的 Fluent 2 CSS Variables 与 `.win-scroll`
- `plugins/<id>/` — 每个插件目录自包含：
  - `package.json`（`version` 必须与 `manifest.json` 完全一致）
  - `manifest.json`（单一真源，必填 `category`: `"dev" | "productivity" | "design"`，**禁止**再建 `public/manifest.json`）
  - `icon.svg`（直接在插件根目录，确保 `lukit-store` raw URL 直连不 404）
  - `screenshots/`（仅留在 git 供商店拉取转 WebP，默认不打入 `.zip`）
  - `static/`（可选，原样复制进 `dist/` 的第三方运行时静态资源，如 `qrcode/static/vendor/`）
  - `*.html`（Vite 自动发现所有入口页）
  - `src/`（严格模式纯 TypeScript）
  - `tsconfig.json`、`vite.config.ts`
- `scripts/` — 共享构建、校验、打包、联调与发版脚本（`.mjs`）

### 1.2 纯 TS 与零框架铁律

1. **零运行时框架**：本仓库所有插件统一使用 **Pure TypeScript + Vite**，禁止引入 React / Vue / Preact / Solid / Lucide 运行时依赖。
2. **严格类型检查**：所有 `plugins/*/tsconfig.json` 继承 `tsconfig.base.json`（`strict: true`、`noUnusedLocals: true`、`noUnusedParameters: true`、`isolatedModules: true`）。
3. **禁止绕过类型系统**：禁止使用 `any`、`@ts-ignore`、`@ts-expect-error` 或裸 `as unknown as X` 糊弄编译错误；仅在解析未知外部 JSON 时使用 `unknown` + 类型守卫函数。
4. **禁止手拷 `lukit-sdk.js`**：所有插件统一 `import { createLukitClient, ... } from "@taolito/lukit-plugin-sdk"`，构建期打包进各自 `dist/`，产物 100% 自包含。
5. **共享层保持极薄**：`@lukit-plugins/shared` 只放跨插件真正重复的主题、Token 与极简 DOM 助手，禁止在此造通用 Router / Store / 虚拟 DOM。
6. **单文件体积控制**：建议拆分 `core/service`（纯逻辑）与 `render/main`（DOM 与事件）；单文件接近或超过 ~1,000 行且混杂多个职责时按职责拆分。

### 1.3 独立打包与发布约束

- **Tag 规则**：独立插件 Tag 必须为 **`<plugin-id>-v<semver>`**（如 `calculator-v0.2.4`），**严禁**使用全局 `v*` tag。
- **产物规范**：`release/<id>-v<version>.zip`（根目录直接含 `manifest.json`，条目 ≤ 500，单文件 ≤ 20 MB，解压总计 ≤ 50 MB，默认排除 `screenshots/`）。
- **验证门禁**：提交前须通过受影响插件的：
  1. `npm run typecheck`（或 `npm run build -- <id>`）
  2. `npm run validate`
  3. `npm run pack -- <id>`

---

## 第二部分：Lukit 插件界面设计规范（Win11 24H2 / Fluent 2）

任何新增或修改的插件界面（含主窗内嵌页、独立窗口页、`settingsEntry` 插件设置页）均须严格遵守本规范。

### 1. 核心设计原则

1. **高不透明柔雾 Mica，拒绝过度透明**：默认采用 `98.5%` 高不透明柔雾表面（Acrylic 模式下为 `92.5%` + `blur(32px)`），彻底杜绝底层桌面或窗口文字透过卡片干扰阅读；仅保留克制的 `1px` 低对比描边与顶部微高光。
2. **即用即走（Use-and-Go）窗口铁律**：
   - 所有 Lukit 插件独立窗口 **必须** 隐藏系统任务栏图标（`skipTaskbar: true`），并默认开启失焦自动隐藏（`hide_on_blur: true`）。
   - **严禁** 为插件实现独立任务栏图标、任务栏分组（`AppUserModelID`）或常驻主窗口行为。
   - 当用户需要在操作其他应用时持续参考插件内容（如取色、翻译、剪贴板、计算器、图片预览）时，必须在精简顶栏提供 **置顶（Pin / `window.setAlwaysOnTop`）** 开关，而不是留在任务栏。
3. **全流式屏幕与内容双自适应**：宿主主窗口的宽度与高度按当前显示器逻辑工作区动态自适应，并支持多屏切换实时更新；插件必须采用 `100%` 流式容器布局，并按内容形态接入 SDK 动态高度接口，**严禁**假设固定宿主宽高度。
4. **键盘优先，零鼠标往返**：所有核心操作须支持键盘闭环——`Enter` 执行主操作、`Esc` 关闭浮层或退出插件、方向键导航列表/网格、空输入按 `Backspace` 退出内嵌插件。
5. **深浅双色与材质一等公民**：严禁写死深色或浅色色值，所有背景、文字、描边、强调色与语义色必须全部通过 CSS 变量驱动，通过 `lukit.onThemeChange()` / `lukit.theme.get()`（可直接使用 `@lukit-plugins/shared` 的 `bindLukitTheme`）同步适配宿主的 `data-resolved-theme="dark" | "light"` 与 `data-material="mica" | "acrylic"`。
6. **内嵌极简，不重复造轮子**：在主搜索框内嵌模式下，顶部 `64px` 输入框由 Lukit 宿主统一接管（插件图标停靠在输入框左侧，所有输入实时传入插件），插件内部 **不得** 重复绘制同功能主搜索框或冗余标题栏。

### 2. 视觉 Token 规范（CSS Variables）

统一从 `@lukit-plugins/shared/tokens.css` 引入，与宿主 `src/styles/base.css` 保持逐项一致：

- 字体：`--font-sans`、`--font-mono`
- 圆角：`--r-window`（18px）、`--r-card`（12px）、`--r-tile`（10px）、`--r-ctrl`（9px）、`--r-seg`（7px）、`--r-pill`（12px）
- 深色柔雾表面：`--window-bg`（`#202125` 98.5%）、`--layer-sub`、`--card-bg`、`--card-bg-hover`、`--control-bg`、`--control-bg-hover`、`--flyout-bg`、`--code-bg`
- 无边框选中填充：`--select-bg`、`--select-bg-hover`、`--select-shadow`
- 描边与文字层级：`--stroke-window`、`--stroke-soft`、`--stroke-divider`、`--text-primary`、`--text-secondary`、`--text-tertiary`
- 强调与语义色：`--accent`（深 `#68C6F8` / 浅 `#0B66C3`）、`--accent-on`、`--accent-soft`、`--accent-border`、`--success`、`--warn-text`、`--danger`、`--kbd-bg`、`--kbd-border`
- 材质覆写：`[data-resolved-theme="dark"|"light"][data-material="acrylic"]` 下 `--window-bg` 降至 `92.5%`

### 3. 排版、圆角与间距体系

| 维度 | 规范值 | 使用场景 |
| --- | --- | --- |
| 页面标题 | `15.5px` / `600` | 设置页、独立窗口分区主标题 |
| 卡片标题 / 主操作 | `13px` / `500`–`600` | 列表项标题、设置卡标题 |
| 正文 / 次级输入 | `12px`–`12.5px` / `400` | 说明文案、摘要、代码预览 |
| 辅助标签 / 键帽 / 元数据 | `10.5px`–`11.5px` / `500` | 分组标题、版本号、时间、`<kbd>` |
| 数值展示 | `tabular-nums` | 计算结果、时间戳、统计计数 |
| 窗口外壳圆角 | `18px`（`--r-window`） | 独立插件主窗口 |
| 浮层 / 菜单圆角 | `14px` | 右键菜单、Popovers、轻量浮层 |
| 内容卡片圆角 | `12px`（`--r-card`） | WinUI 3 设置卡、结果卡、代码区 |
| 磁贴 / 选中态 / 胶囊圆角 | `10px`（`--r-tile`） | 网格磁贴、选中行、剪贴板胶囊 |
| 按钮 / 输入控件圆角 | `9px`（`--r-ctrl`，内部分段项 `7px`） | 主/次按钮、输入框、分段控件 |
| 间距节奏 | 内边距 `12px`–`16px`，卡片间距 `8px`–`10px`，区块间距 `14px`–`16px` | 流式适配 `640px`–`880px` 自适应宿主宽度 |

### 4. 宿主模式与窗口布局规范

#### 4.1 主窗内嵌模式（Embedded Mode）

宿主主窗口按当前显示器逻辑工作区动态计算（`lukit://window-metrics`）：

| 指标 | 计算公式（逻辑像素） | 常规钳制范围 | 极窄/极矮屏安全下限 | 默认回退值 | 内容区可用空间（扣 `64px`） |
| --- | --- | --- | --- | --- | --- |
| 宿主宽度 | `workWidth × 42%` | `760px`–`880px` | `max(640, workWidth - 32)` | `820px` | `100%`（`640px`–`880px`） |
| 默认展开高度 | `workHeight × 50%` | `460px`–`560px` | `min(maxHeight, ...)` | `520px` | `396px`–`496px`（默认 `456px`） |
| 最大允许高度 | `workHeight × 60%` | `560px`–`660px` | `max(440, workHeight - 48)` | `640px` | `496px`–`596px`（最低 `376px`） |

- **流式宽度适配**：根容器使用 `width: 100%; box-sizing: border-box`，多列网格优先 `repeat(auto-fill, minmax(92px, 1fr))` 或 Flex 换行，避免硬编码 `760px` / `820px` 固定宽度或产生横向滚动条。
- **两类高度适配**：
  - **内容随动型**：挂载调用 `lukit.window.observeAutoHeight(containerEl, { minHeight?, maxHeight?, padding? })`（卸载调用返回的 `stop()`），或按需调用 `lukit.window.setHeight(height, { mode: "content" | "window" })`。
  - **满高工作区型**：占满当前展开高度（`height: 100vh` / `100%`），局部滚动区使用 `5px` 细滚动条（`.win-scroll`），需恢复默认高度时调用 `lukit.window.resetHeight()`。
  - 上述高度接口在独立窗口模式下会自动安全静默跳过。
- **输入联动**：通过 `lukit.onInput()` 订阅宿主顶部输入框实时文本，必要时通过 `lukit.input.set / clear / focus / setPlaceholder / configure` 反向控制顶栏。
- **LRU 保活友好**：宿主隐藏保活最近 3 个内嵌插件，切回时保留草稿与滚动位置。

#### 4.2 独立窗口模式（Standalone Window）

- `manifest.json` 声明 `skipTaskbar: true`、`reusable: true` 与合理几何锚点；默认失焦自动隐藏（`hide_on_blur: true`）。
- 顶栏高 `38px`–`44px`（可拖拽），左侧精简标题/状态，右侧仅保留 **置顶（Pin）**、设置/更多与关闭（`×`）。
- 无原生系统标题栏，使用 `1px solid var(--stroke-window)` 勾勒轮廓。

#### 4.3 插件独立设置页（`settingsEntry`）

- 如需独立设置页，在 `manifest.json` 声明 `"settingsEntry": "settings.html"`。
- 顶部 `15.5px` 标题 + `12px` 副标题，设置项采用 WinUI 3 横向卡片布局（左侧 `16px` 线性图标 + 标题/单行说明 + 右侧控件）。
- 快捷键绑定直接调用 SDK `shortcuts.list / bind / unbind`。

### 5. 标准组件规范

- **选中态与焦点态**：无外描边半透柔雾填充（`background: var(--select-bg); border: 1px solid transparent; box-shadow: var(--select-shadow); border-radius: var(--r-tile)`）；左侧导航激活态加 `3px × 15px` 圆角 `--accent` 竖条。**禁止**给选中磁贴套粗蓝实线框。
- **按钮与分段控件**：主按钮同一视图最多 1 个（`--accent` / `--accent-on`）；次级按钮使用 `--control-bg` + `--stroke-soft`；危险操作使用 `--danger` / `--danger-soft` 并采用**行内二次确认**。分段控件外框 `--layer-sub`，选中项 `--accent`。
- **WinUI 3 开关**：`40px × 20px` 圆角胶囊 + `14px × 14px` 滑块 + 左侧 `开`/`关` 状态文字。
- **系统通知与操作反馈**：
  - 常规即时成功（复制、保存、切换、瞬间计算）**禁止**发送系统通知，仅在 UI 就地轻量反馈（如「复制 → 已复制」）。
  - **仅在**异常/警告、或耗时异步任务完成且用户可能已切离窗口时调用 `lukit.ui.notify`。
  - **严禁**调用浏览器原生 `alert()` / `confirm()` / `prompt()`。
- **图标与空状态**：插件主图标极简几何、透明底；界面功能图标使用统一内联 SVG 线性图标（`14px`–`16px`，`stroke-width: 1.75`），默认色 `var(--text-secondary)`；空状态居中展示简洁引导文案（`var(--text-tertiary)`）。

### 6. 动效与性能约束

- 曲线统一 `cubic-bezier(0.16, 1, 0.3, 1)`，时长 `140ms`–`240ms`。
- 复制、文件读写、解析、网络请求均须异步执行，严禁阻塞 UI 线程。
- 中文输入过滤监听 `compositionstart`/`compositionend` 或 `lukit.input.configure({ emitDuringComposition: false })`。
- 界面框架默认 `user-select: none`，仅对结果/代码/日志/路径区域开启 `user-select: text`。

### 7. 严禁反模式

- 禁止硬编码宿主固定宽度（`760px` / `820px`）或固定高度。
- 禁止独立窗口显示任务栏图标或取消默认失焦隐藏（常驻参考使用 Pin 置顶）。
- 禁止使用浏览器原生 `alert()` / `confirm()` / `prompt()`。
- 禁止对常规即时成功发送系统通知。
- 禁止低不透明度磨砂透字、纯黑 `#000000` 背景、生硬灰框 `#555555`、选中态刺眼蓝框。
- 禁止未适配浅色模式（`data-resolved-theme="light"`）交付 UI。

### 8. 插件交付自检清单

- [ ] **工程门禁**：`npm run typecheck`、`npm run validate`、`npm run pack -- <id>` 全部通过；无 `any` / `@ts-ignore` / 手拷 `lukit-sdk.js`。
- [ ] **自适应尺寸**：`640px`、`760px`、`820px`、`880px` 宽及 `396px`–`596px` 内容高下无截断、错位或横向滚动条。
- [ ] **双色主题与材质**：深色（`#202125`）与浅色（`#F4F5F7`）及 Mica / Acrylic 材质下均清晰可读。
- [ ] **窗口原则**：独立窗口 `skipTaskbar: true`、`hide_on_blur: true`，需要持续参考时提供置顶 Pin。
- [ ] **键盘闭环与反馈**：`Esc`/`Enter`/方向键闭环可用，无 `alert`/`confirm`/`prompt`，常规成功不弹系统通知。
