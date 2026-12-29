#!/usr/bin/env node
/**
 * 单插件本地发版助手（只 bump 版本并创建本地提交与 tag，不自动 push）：
 *   node scripts/release.mjs <plugin-id> <patch|minor|major|x.y.z>
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { PLUGINS_DIR, ROOT_DIR, listPlugins, readJson } from "./lib.mjs";

const [id, bump] = process.argv.slice(2);
const all = listPlugins();
if (!id || !all.includes(id) || !bump) {
  console.error(`用法: npm run release -- <${all.join("|")}> <patch|minor|major|x.y.z>`);
  process.exit(1);
}

function nextVersion(cur, spec) {
  if (/^\d+\.\d+\.\d+$/.test(spec)) return spec;
  const parts = cur.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    throw new Error(`无法解析当前版本: ${cur}`);
  }
  if (spec === "major") return `${parts[0] + 1}.0.0`;
  if (spec === "minor") return `${parts[0]}.${parts[1] + 1}.0`;
  if (spec === "patch") return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
  throw new Error(`无效的版本变更参数: ${spec}`);
}

const status = spawnSync("git", ["status", "--porcelain"], { cwd: ROOT_DIR, encoding: "utf8" });
if (status.stdout.trim()) {
  console.error("工作区存在未提交改动，请先提交或暂存后再发版。");
  process.exit(1);
}

const dir = path.join(PLUGINS_DIR, id);
const pkgPath = path.join(dir, "package.json");
const manifestPath = path.join(dir, "manifest.json");
const pkg = readJson(pkgPath);
const manifest = readJson(manifestPath);
const targetVer = nextVersion(manifest.version, bump);
const tag = `${id}-v${targetVer}`;

pkg.version = targetVer;
manifest.version = targetVer;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

for (const args of [
  ["scripts/validate.mjs", id],
  ["scripts/build.mjs", id],
]) {
  const res = spawnSync(process.execPath, args, { cwd: ROOT_DIR, stdio: "inherit" });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

for (const gitArgs of [
  ["add", path.relative(ROOT_DIR, pkgPath), path.relative(ROOT_DIR, manifestPath)],
  ["commit", "-m", `chore(${id}): release v${targetVer}`],
  ["tag", tag],
]) {
  const res = spawnSync("git", gitArgs, { cwd: ROOT_DIR, stdio: "inherit" });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

console.log(`\n已生成提交与标签 ${tag}。确认无误后手动推送：\n  git push origin main ${tag}\n`);
