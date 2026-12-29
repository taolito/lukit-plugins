#!/usr/bin/env node
/**
 * 零外部依赖的统一 Lukit 插件打包脚本：
 *   node scripts/pack.mjs <id... | --all | --changed> [--include-screenshots] [--skip-build]
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import {
  MAX_SINGLE_FILE_BYTES,
  MAX_TOTAL_EXTRACTED_BYTES,
  MAX_ZIP_ENTRIES,
  PLUGINS_DIR,
  RELEASE_DIR,
  ROOT_DIR,
  readJson,
  resolveTargetPlugins,
} from "./lib.mjs";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function collectFiles(dir, base = "") {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const rel = base ? `${base}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      out.push(...collectFiles(full, rel));
    } else if (ent.isFile()) {
      out.push({ full, rel });
    }
  }
  return out;
}

function createZipBuffer(files) {
  if (files.length > MAX_ZIP_ENTRIES) {
    throw new Error(`插件包文件数量 (${files.length}) 超出上限 (${MAX_ZIP_ENTRIES})`);
  }
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  let totalRaw = 0;

  for (const file of files) {
    const raw = fs.readFileSync(file.full);
    if (raw.length > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`单文件超出 20 MB 上限: ${file.rel}`);
    }
    totalRaw += raw.length;
    if (totalRaw > MAX_TOTAL_EXTRACTED_BYTES) {
      throw new Error("插件包解压总体积超出 50 MB 上限");
    }

    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const nameBuf = Buffer.from(file.rel, "utf8");
    const crc = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

const { targets, flags } = resolveTargetPlugins(process.argv.slice(2));
const skipBuild = flags.has("--skip-build");
const includeScreenshots = flags.has("--include-screenshots");

if (targets.length === 0) {
  console.log("没有需要打包的插件。");
  process.exit(0);
}

if (!skipBuild) {
  const buildRes = spawnSync(process.execPath, [path.join(ROOT_DIR, "scripts", "build.mjs"), ...targets], {
    cwd: ROOT_DIR,
    stdio: "inherit",
    env: {
      ...process.env,
      LUKIT_INCLUDE_SCREENSHOTS: includeScreenshots ? "1" : "0",
    },
  });
  if (buildRes.status !== 0) process.exit(buildRes.status ?? 1);
}

fs.mkdirSync(RELEASE_DIR, { recursive: true });
const results = [];

for (const id of targets) {
  const distDir = path.join(PLUGINS_DIR, id, "dist");
  const manifestPath = path.join(distDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`未找到 ${manifestPath}，请先运行 build`);
  }
  const manifest = readJson(manifestPath);
  const files = collectFiles(distDir).sort((a, b) => a.rel.localeCompare(b.rel));
  const zipBuf = createZipBuffer(files);
  const zipName = `${manifest.id}-v${manifest.version}.zip`;
  const outPath = path.join(RELEASE_DIR, zipName);
  fs.writeFileSync(outPath, zipBuf);
  const sha256 = crypto.createHash("sha256").update(zipBuf).digest("hex");
  results.push({ id, version: manifest.version, zipName, bytes: zipBuf.length, files: files.length, sha256 });
}

console.log("\n=== 打包结果 ===");
for (const r of results) {
  console.log(`${r.zipName} | ${(r.bytes / 1024).toFixed(1)} KB | ${r.files} files | ${r.sha256}`);
}
