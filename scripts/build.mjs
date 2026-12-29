#!/usr/bin/env node
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { PLUGINS_DIR, ROOT_DIR, resolveTargetPlugins } from "./lib.mjs";

const { targets, flags } = resolveTargetPlugins(process.argv.slice(2));
const typecheckOnly = flags.has("--typecheck-only");
const skipTypecheck = flags.has("--skip-typecheck");

if (targets.length === 0) {
  console.log("没有需要构建的变更插件。");
  process.exit(0);
}

const tscBin = path.join(ROOT_DIR, "node_modules", "typescript", "bin", "tsc");
const viteBin = path.join(ROOT_DIR, "node_modules", "vite", "bin", "vite.js");

for (const id of targets) {
  const dir = path.join(PLUGINS_DIR, id);
  if (!skipTypecheck) {
    console.log(`\n[tsc] ${id}`);
    const tscRes = spawnSync(process.execPath, [tscBin, "--noEmit", "-p", path.join(dir, "tsconfig.json")], {
      cwd: ROOT_DIR,
      stdio: "inherit",
    });
    if (tscRes.status !== 0) {
      process.exit(tscRes.status ?? 1);
    }
  }

  if (!typecheckOnly) {
    console.log(`[vite] ${id}`);
    const viteRes = spawnSync(process.execPath, [viteBin, "build", "--config", path.join(dir, "vite.config.ts")], {
      cwd: ROOT_DIR,
      stdio: "inherit",
    });
    if (viteRes.status !== 0) {
      process.exit(viteRes.status ?? 1);
    }
  }
}

console.log(`\n完成 ${typecheckOnly ? "typecheck" : "build"}: ${targets.join(", ")}`);
