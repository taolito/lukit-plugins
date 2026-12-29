import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");
export const PLUGINS_DIR = path.join(ROOT_DIR, "plugins");
export const RELEASE_DIR = path.join(ROOT_DIR, "release");

export const ALLOWED_CATEGORIES = new Set(["dev", "productivity", "design"]);
export const PLUGIN_ID_RE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$/;

export const MAX_ZIP_ENTRIES = 500;
export const MAX_SINGLE_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_TOTAL_EXTRACTED_BYTES = 50 * 1024 * 1024;

export const PRESERVED_RUNTIME_ENTRIES = new Set([
  "data.json",
  "sync-data.json",
  "secrets.vault.json",
  "authorized-dirs.json",
  "inline-index.json",
  "blobs",
]);

export function listPlugins() {
  if (!fs.existsSync(PLUGINS_DIR)) return [];
  return fs
    .readdirSync(PLUGINS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(PLUGINS_DIR, d.name, "manifest.json")))
    .map((d) => d.name)
    .sort();
}

export function getChangedPlugins(baseRef) {
  const all = listPlugins();
  const candidates = baseRef
    ? [`${baseRef}...HEAD`]
    : ["HEAD~1...HEAD", "HEAD"];
  let files = [];
  for (const range of candidates) {
    const res = spawnSync("git", ["diff", "--name-only", range], {
      cwd: ROOT_DIR,
      encoding: "utf8",
    });
    if (res.status === 0) {
      files = res.stdout
        .split(/\r?\n/)
        .map((s) => s.trim().replace(/\\/g, "/"))
        .filter(Boolean);
      break;
    }
  }
  const statusRes = spawnSync("git", ["status", "--porcelain"], {
    cwd: ROOT_DIR,
    encoding: "utf8",
  });
  if (statusRes.status === 0) {
    for (const line of statusRes.stdout.split(/\r?\n/)) {
      const trimmed = line.slice(3).trim().replace(/\\/g, "/");
      if (trimmed) files.push(trimmed);
    }
  }
  if (files.length === 0) return all;

  const fullRebuildTrigger = files.some(
    (f) =>
      f.startsWith("packages/") ||
      f.startsWith("scripts/") ||
      f === "package.json" ||
      f === "package-lock.json" ||
      f === "tsconfig.base.json"
  );
  if (fullRebuildTrigger) return all;

  const hit = new Set();
  for (const f of files) {
    const m = /^plugins\/([^/]+)\//.exec(f);
    if (m && all.includes(m[1])) hit.add(m[1]);
  }
  return [...hit].sort();
}

export function resolveTargetPlugins(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const names = argv.filter((a) => !a.startsWith("--"));
  const all = listPlugins();

  if (flags.has("--changed")) {
    const baseIdx = argv.indexOf("--base");
    const baseRef = baseIdx >= 0 ? argv[baseIdx + 1] : process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : "";
    const changed = getChangedPlugins(baseRef);
    return { targets: changed, flags };
  }
  if (flags.has("--all") || names.length === 0) {
    return { targets: all, flags };
  }
  for (const n of names) {
    if (!all.includes(n)) {
      throw new Error(`未知插件: ${n}（可选: ${all.join(", ")}）`);
    }
  }
  return { targets: names, flags };
}

export function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}
