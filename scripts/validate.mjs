#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  ALLOWED_CATEGORIES,
  PLUGIN_ID_RE,
  PLUGINS_DIR,
  listPlugins,
  readJson,
  resolveTargetPlugins,
} from "./lib.mjs";

const FORBIDDEN_DIRS = new Set(["public"]);
const FORBIDDEN_FILES = new Set(["lukit-sdk.js", "sdk.js"]);

function walkSourceFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === "dist" || ent.name === "static") continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkSourceFiles(full, out);
    else if (/\.(ts|js|mjs)$/.test(ent.name)) out.push(full);
  }
  return out;
}

const all = listPlugins();
const { targets } = resolveTargetPlugins(process.argv.slice(2));
const seenIds = new Set();
const errors = [];

for (const id of all) {
  const dir = path.join(PLUGINS_DIR, id);
  const manifestPath = path.join(dir, "manifest.json");
  const pkgPath = path.join(dir, "package.json");
  if (!fs.existsSync(manifestPath)) {
    errors.push(`[${id}] 缺少 manifest.json`);
    continue;
  }
  const m = readJson(manifestPath);
  if (seenIds.has(m.id)) {
    errors.push(`[${id}] 重复插件 ID: ${m.id}`);
  }
  seenIds.add(m.id);

  if (!targets.includes(id)) continue;

  if (!PLUGIN_ID_RE.test(m.id || "")) errors.push(`[${id}] 非法插件 ID: ${m.id}`);
  if (m.id !== id) errors.push(`[${id}] manifest.id (${m.id}) 与目录名不一致`);
  if (!m.name || !m.version) errors.push(`[${id}] manifest 缺少 name 或 version`);
  if (!ALLOWED_CATEGORIES.has(m.category)) {
    errors.push(`[${id}] manifest.category 非法或缺失: ${m.category}`);
  }

  if (!fs.existsSync(pkgPath)) {
    errors.push(`[${id}] 缺少 package.json`);
  } else {
    const pkg = readJson(pkgPath);
    if (pkg.version !== m.version) {
      errors.push(`[${id}] package.json version (${pkg.version}) 与 manifest.json (${m.version}) 不一致`);
    }
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const banned of ["react", "react-dom", "vue", "preact", "solid-js", "lucide-react"]) {
      if (banned in allDeps) {
        errors.push(`[${id}] 禁止引入框架/重图标依赖: ${banned}`);
      }
    }
  }

  for (const d of FORBIDDEN_DIRS) {
    if (fs.existsSync(path.join(dir, d))) {
      errors.push(`[${id}] 禁止保留双份目录 ${d}/（请使用根目录 manifest.json/icon.svg 或 static/）`);
    }
  }
  for (const f of FORBIDDEN_FILES) {
    if (fs.existsSync(path.join(dir, f))) {
      errors.push(`[${id}] 禁止保留手拷文件 ${f}`);
    }
  }

  if (m.icon && !/^https?:\/\//i.test(m.icon) && !fs.existsSync(path.join(dir, m.icon))) {
    errors.push(`[${id}] 图标不存在: ${m.icon}`);
  }
  if (Array.isArray(m.screenshots)) {
    for (const s of m.screenshots) {
      if (!/^https?:\/\//i.test(s) && !fs.existsSync(path.join(dir, s))) {
        errors.push(`[${id}] 截图不存在: ${s}`);
      }
    }
  }
  if (m.entry && !fs.existsSync(path.join(dir, m.entry))) {
    errors.push(`[${id}] 入口 HTML 不存在: ${m.entry}`);
  }
  if (m.settingsEntry && !fs.existsSync(path.join(dir, m.settingsEntry))) {
    errors.push(`[${id}] 设置入口 HTML 不存在: ${m.settingsEntry}`);
  }

  const srcDir = path.join(dir, "src");
  if (fs.existsSync(srcDir)) {
    for (const file of walkSourceFiles(srcDir)) {
      const content = fs.readFileSync(file, "utf8");
      const rel = path.relative(dir, file).replace(/\\/g, "/");
      if (/@ts-ignore|@ts-expect-error/.test(content)) {
        errors.push(`[${id}] ${rel} 含 @ts-ignore / @ts-expect-error`);
      }
      if (/\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/.test(content)) {
        errors.push(`[${id}] ${rel} 调用了原生弹窗 alert/confirm/prompt`);
      }
    }
  }
}

if (errors.length > 0) {
  console.error("校验未通过:\n" + errors.map((e) => `  - ${e}`).join("\n"));
  process.exit(1);
}

console.log(`校验通过: ${targets.join(", ")}`);
