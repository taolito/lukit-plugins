# lukit-plugins

[Lukit](https://github.com/taolito/lukit) 官方轻量插件单仓（Pure TypeScript + 零运行时框架 + npm workspaces）。

每个插件保持 **100% 独立构建、独立版本、独立 Tag 与独立 Release**：

- `plugins/calculator` — 多行算式计算器
- `plugins/timestamp-converter` — 高精度时间戳与日期时间转换
- `plugins/json-editor` — JSON / JSON5 编辑器与 Java `toString` 转换
- `plugins/codec` — 编解码、JWT、哈希摘要与链式管道
- `plugins/clipboard` — 剪切板历史与四边独立抽屉
- `plugins/qrcode` — 二维码生成、解析与框选扫码
- `plugins/translate` — 极简双向多引擎翻译（零框架纯 TS）

> 重型/原生编译插件（`lukit-plugin-screenshot`、`lukit-plugin-monitor`）与运行时仓库（`lukit-runtime-ocr`）保持独立仓库。

## 常用命令

```bash
npm install

# 构建与类型检查
npm run build -- calculator codec
npm run build:all
npm run build:changed
npm run typecheck
npm run validate

# 打包（默认排除 screenshots/，产物输出至 release/<id>-v<version>.zip）
npm run pack -- calculator
npm run pack:all
npm run pack:changed
npm run pack -- calculator --include-screenshots

# 本地联调（自动构建并同步到 ~/.lukit/plugins/<id>）
npm run dev -- calculator

# 单插件发版（同步 bump package.json & manifest.json 并创建 <id>-v<version> tag）
npm run release -- calculator patch
```

## 目录约定（单一真源）

每个插件目录 `plugins/<id>/` 直接包含：

- `package.json`（与 `manifest.json` 的 `version` 严格一致）
- `manifest.json`（单一真源，包含 `category`）
- `icon.svg`（直接在插件根目录，供 `lukit-store` raw URL 直连）
- `screenshots/`（仅留在 git 供商店抓取优化 WebP，默认不打进 `.zip`）
- `static/`（可选，原样拷贝进 `dist/` 的运行时静态资源，如 `qrcode/static/vendor/`）
- `*.html`（构建自动发现所有入口页）
- `src/`（严格模式纯 TypeScript）

开发与 UI 规范见 [`AGENTS.md`](./AGENTS.md)。
