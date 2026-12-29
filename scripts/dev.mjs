#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { PLUGINS_DIR, PRESERVED_RUNTIME_ENTRIES, ROOT_DIR, readJson, resolveTargetPlugins } from "./lib.mjs";

const { targets, flags } = resolveTargetPlugins(process.argv.slice(2));
if (targets.length !== 1) {
  console.error("用法: npm run dev -- <plugin-id> [--once]");
  process.exit(1);
}

const id = targets[0];
const pluginDir = path.join(PLUGINS_DIR, id);
const distDir = path.join(pluginDir, "dist");
const lukitHome = path.resolve(process.env.LUKIT_HOME || path.join(os.homedir(), ".lukit"));
const targetDir = path.join(lukitHome, "plugins", id);

function syncDistToLukit() {
  if (!fs.existsSync(path.join(distDir, "manifest.json"))) return;
  fs.mkdirSync(targetDir, { recursive: true });
  const keep = new Set();
  const copyWalk = (src, dst, rel = "") => {
    for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
      if (!rel && PRESERVED_RUNTIME_ENTRIES.has(ent.name)) continue;
      const nextRel = rel ? `${rel}/${ent.name}` : ent.name;
      const from = path.join(src, ent.name);
      const to = path.join(dst, ent.name);
      if (ent.isDirectory()) {
        fs.mkdirSync(to, { recursive: true });
        copyWalk(from, to, nextRel);
      } else if (ent.isFile()) {
        fs.copyFileSync(from, to);
        keep.add(nextRel);
      }
    }
  };
  const cleanWalk = (dir, rel = "") => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!rel && PRESERVED_RUNTIME_ENTRIES.has(ent.name)) continue;
      const nextRel = rel ? `${rel}/${ent.name}` : ent.name;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        cleanWalk(full, nextRel);
        if (fs.existsSync(full) && fs.readdirSync(full).length === 0) fs.rmdirSync(full);
      } else if (!keep.has(nextRel)) {
        fs.unlinkSync(full);
      }
    }
  };
  copyWalk(distDir, targetDir);
  cleanWalk(targetDir);

  const listPath = path.join(lukitHome, "community-plugins.json");
  let list = [];
  if (fs.existsSync(listPath)) {
    try {
      const parsed = readJson(listPath);
      if (Array.isArray(parsed)) list = parsed.filter((x) => typeof x === "string");
    } catch {
      list = [];
    }
  }
  if (!list.includes(id)) {
    list.push(id);
    fs.writeFileSync(listPath, `${JSON.stringify(list, null, 2)}\n`, "utf8");
  }
  console.log(`[sync] ${id} -> ${targetDir}`);
}

const viteBin = path.join(ROOT_DIR, "node_modules", "vite", "bin", "vite.js");
const once = flags.has("--once");
const args = [viteBin, "build", "--config", path.join(pluginDir, "vite.config.ts")];
if (!once) args.push("--watch");

const child = spawn(process.execPath, args, {
  cwd: ROOT_DIR,
  stdio: ["ignore", "pipe", "pipe"],
});

child.stdout.on("data", (chunk) => {
  const txt = chunk.toString();
  process.stdout.write(txt);
  if (/built in\s+/i.test(txt)) syncDistToLukit();
});
child.stderr.on("data", (chunk) => process.stderr.write(chunk));
child.on("exit", (code) => {
  if (code === 0 && once) syncDistToLukit();
  process.exit(code ?? 0);
});
