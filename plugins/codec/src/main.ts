import "@lukit-plugins/shared/tokens.css";
import "./style.css";
import { applyLukitTheme, bindLukitTheme, byId, escHtml } from "@lukit-plugins/shared";
import {
  createLukitClient,
  type CodecCompressionAlgorithm,
  type CryptoHashAlgorithm,
  type CryptoHmacAlgorithm,
} from "@taolito/lukit-plugin-sdk";
import { iconSvg } from "./icons";
import {
  adler32Hex,
  ascii85Decode,
  ascii85Encode,
  atbashCipher,
  base32Decode,
  base32Encode,
  base58Decode,
  base58Encode,
  base64ToBytes,
  binaryToBytes,
  browserCompressBytes,
  browserDecompressBytes,
  bytesToBase64,
  bytesToBinary,
  bytesToHex,
  caesarCipher,
  detectFormat,
  formatBigIntBase,
  hexToBytes,
  htmlDecode,
  htmlEncode,
  morseDecode,
  morseEncode,
  parseBigIntBase,
  punycode,
  qpDecode,
  qpEncode,
  rot47Cipher,
  td,
  te,
  unicodeDecode,
  unicodeEncode,
  type DetectedFormat,
} from "./codecs";

// ============================================================================
// 1. Lukit SDK 客户端初始化
// ============================================================================
const lukit = createLukitClient();
const isInHost = window.parent !== window;

if (!isInHost) {
  document.documentElement.dataset.standalone = "true";
}
bindLukitTheme(lukit);

type CodecKind = "standard" | "jwt" | "hash" | "radix" | "datauri" | "pipeline";

interface CodecMeta {
  id: string;
  name: string;
  badge: string;
  icon: string;
  keywords: string;
  subtitle: string;
  kind: CodecKind;
  sample?: string;
}

interface CodecGroup {
  label: string;
  items: CodecMeta[];
}

interface CodecOptions {
  base64UrlSafe: boolean;
  base64NoPad: boolean;
  base64LineByLine: boolean;
  baseXType: "base32" | "base58" | "base85";
  urlMode: "component" | "uri" | "form";
  htmlMode: "named" | "dec" | "hex";
  unicodeStyle: "js" | "es6" | "uplus" | "utf8hex";
  unicodeOnlyNonAscii: boolean;
  hexSep: "" | " " | "0x" | "\\x" | ":";
  hexUpper: boolean;
  binarySpaced: boolean;
  gzipFormat: CodecCompressionAlgorithm;
  gzipTransport: "base64" | "base64url" | "hex";
  gzipLevel: number;
  hashOutput: "hex" | "base64" | "base64url";
  hashUpper: boolean;
  classicMode: "rot13" | "caesar" | "rot47" | "atbash";
  caesarShift: number;
}

type BooleanOptionKey =
  | "base64UrlSafe"
  | "base64NoPad"
  | "base64LineByLine"
  | "unicodeOnlyNonAscii"
  | "hexUpper"
  | "binarySpaced"
  | "hashUpper";

interface PipelineStep {
  id: string;
  op: string;
  enabled: boolean;
}

interface CodecState {
  activeId: string;
  filterQuery: string;
  favorites: string[];
  direction: "encode" | "decode";
  inputs: Record<string, string>;
  options: CodecOptions;
  radixValue: bigint | null;
  pipelineSteps: PipelineStep[];
  lastOutput: string;
  dismissedDetect: string;
  morsePlaying: boolean;
}

type WebkitAudioWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

interface AttachmentLike {
  kind?: string;
  text?: string;
  dataUrl?: string;
}

function readAttachment(att: unknown): AttachmentLike | null {
  if (!att || typeof att !== "object") return null;
  const obj = att as Record<string, unknown>;
  return {
    kind: typeof obj.kind === "string" ? obj.kind : undefined,
    text: typeof obj.text === "string" ? obj.text : undefined,
    dataUrl: typeof obj.dataUrl === "string" ? obj.dataUrl : undefined,
  };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

const CODEC_GROUPS: CodecGroup[] = [
  {
    label: "常用编码",
    items: [
      {
        id: "base64", name: "Base64", badge: "RFC 4648", icon: "binary",
        keywords: "base64 b64 urlsafe 编码 解码",
        subtitle: "标准与 URL-Safe Base64 双向编解码，完整支持 UTF-8 中文与 Emoji",
        kind: "standard",
        sample: "Lukit Fluent 2 · 极速跨平台启动器 🚀",
      },
      {
        id: "baseX", name: "Base32 / 58 / 85", badge: "MULTI-BASE", icon: "layers",
        keywords: "base32 base58 base85 ascii85 bitcoin 编码 解码",
        subtitle: "RFC 4648 Base32、比特币 Base58 与 Ascii85/Base85 高密度文本编码",
        kind: "standard",
        sample: "Lukit-Plugin-SDK v0.2.57",
      },
      {
        id: "url", name: "URL 编码", badge: "RFC 3986", icon: "link",
        keywords: "url uri percent query querystring 网址 参数 编码 解码",
        subtitle: "Percent-Encoding、Form 表单编码及 QueryString 参数表实时拆解",
        kind: "standard",
        sample: "https://lukit.dev/store?q=编解码助手&lang=zh-CN&tag=fluent+2",
      },
      {
        id: "html", name: "HTML 实体", badge: "HTML5", icon: "code",
        keywords: "html entity xml escape xss 实体 转义",
        subtitle: "命名实体（&lt; &amp;）、十进制与十六进制字符引用安全互转",
        kind: "standard",
        sample: '<div class="fluent">Lukit & "编解码" © 2026</div>',
      },
    ],
  },
  {
    label: "字符与转义",
    items: [
      {
        id: "unicode", name: "Unicode / UTF", badge: "UTF-8/16", icon: "languages",
        keywords: "unicode utf8 utf16 u+ \\u 中文 转码",
        subtitle: "\\uXXXX、ES6 \\u{...}、U+ 码点与 UTF-8 字节序列双向转换",
        kind: "standard",
        sample: "你好，Lukit Fluent 2 ✨",
      },
      {
        id: "escape", name: "字符串转义", badge: "JSON / JS", icon: "quote",
        keywords: "json string escape unescape 转义 去转义 斜杠",
        subtitle: "JSON / JavaScript / Java / Python 多行字符串与转义序列互转",
        kind: "standard",
        sample: '{\n  "app": "Lukit",\n  "path": "C:\\Users\\Dev\\config.json"\n}',
      },
      {
        id: "punycode", name: "Punycode 域名", badge: "RFC 3492", icon: "globe",
        keywords: "punycode idn xn-- 中文域名 国际化域名",
        subtitle: "国际化域名（IDN）与 xn-- ASCII 兼容编码实时双向转换",
        kind: "standard",
        sample: "编解码.中文网.com",
      },
      {
        id: "qp", name: "Quoted-Print (QP)", badge: "MIME", icon: "mail",
        keywords: "quoted printable qp mime email 邮件 编码",
        subtitle: "MIME 电子邮件正文 =XX 可打印字符编码与软换行解码",
        kind: "standard",
        sample: "Subject: Lukit 编解码助手 = 高效安全",
      },
    ],
  },
  {
    label: "进制与底层",
    items: [
      {
        id: "hex", name: "Hex 十六进制", badge: "BASE16", icon: "hash",
        keywords: "hex base16 0x 十六进制 字节",
        subtitle: "UTF-8 文本与十六进制字节流互转，支持空格、0x、\\x、冒号分隔",
        kind: "standard",
        sample: "Lukit #68C6F8",
      },
      {
        id: "binary", name: "Binary 二进制", badge: "8-BIT", icon: "cpu",
        keywords: "binary bin 01 二进制 比特",
        subtitle: "UTF-8 字节与 8 位二进制比特流实时双向编解码",
        kind: "standard",
        sample: "Lukit",
      },
      {
        id: "radix", name: "任意进制转换", badge: "BigInt", icon: "calculator",
        keywords: "radix base 2 8 10 16 36 62 进制 转换 大数",
        subtitle: "基于 BigInt 的无损任意精度整数 2 / 8 / 10 / 16 / 36 / 62 进制联动",
        kind: "radix",
      },
    ],
  },
  {
    label: "网络与令牌",
    items: [
      {
        id: "jwt", name: "JWT 解析/签发", badge: "RFC 7519", icon: "key",
        keywords: "jwt json web token bearer hs256 令牌 鉴权",
        subtitle: "解析 Header / Payload 与过期时间，调用宿主原生 HMAC-SHA256 验签与重签",
        kind: "jwt",
      },
      {
        id: "datauri", name: "Data URI / 文件", badge: "BASE64 FILE", icon: "fileImage",
        keywords: "datauri image file base64 图片 文件 拖放",
        subtitle: "本地文件 / 剪贴板附件转 Data URI，或粘贴 Data URI 实时预览图片",
        kind: "datauri",
      },
      {
        id: "gzip", name: "Gzip / Deflate", badge: "NATIVE", icon: "archive",
        keywords: "gzip deflate zlib 压缩 解压 base64 flate2",
        subtitle: "宿主原生 Rust flate2 压缩/解压（0–9 级别 + 16 MiB 防 Zip Bomb）",
        kind: "standard",
        sample: "Lukit Fluent 2 编解码助手：基于宿主原生 Rust flate2 引擎实现 Gzip/Deflate 压缩与防 Zip Bomb 安全解压！",
      },
    ],
  },
  {
    label: "哈希与校验",
    items: [
      {
        id: "hash", name: "哈希 / HMAC", badge: "NATIVE", icon: "shield",
        keywords: "md5 sha1 sha256 sha384 sha512 hmac crc32 adler32 哈希 摘要 校验",
        subtitle: "调用宿主原生 Rust 密码学原语同步计算 MD5 / SHA / HMAC / CRC32",
        kind: "hash",
      },
    ],
  },
  {
    label: "古典与组合",
    items: [
      {
        id: "classic", name: "凯撒 / ROT / 镜射", badge: "CIPHER", icon: "shuffle",
        keywords: "caesar rot13 rot47 atbash 凯撒 移位 古典密码",
        subtitle: "ROT13、ROT47、Atbash 镜射与自定义偏移量的凯撒密码",
        kind: "standard",
        sample: "Hello Lukit Fluent 2!",
      },
      {
        id: "morse", name: "摩斯电码", badge: "ITU-R", icon: "radio",
        keywords: "morse 摩斯 莫尔斯 电码 sos 音频",
        subtitle: "国际标准摩斯电码双向转换，支持 Web Audio 嘀嗒音频试听",
        kind: "standard",
        sample: "SOS LUKIT 2026",
      },
      {
        id: "pipeline", name: "链式管道", badge: "PIPELINE", icon: "workflow",
        keywords: "pipeline chain cyberchef 链式 组合 嵌套 管道",
        subtitle: "多步编解码自由串联（如 Base64 解码 → URL 解码），实时预览最终结果",
        kind: "pipeline",
      },
    ],
  },
];

const ALL_CODECS: CodecMeta[] = CODEC_GROUPS.flatMap((g) => g.items);
const CODEC_BY_ID: Record<string, CodecMeta> = Object.fromEntries(
  ALL_CODECS.map((c) => [c.id, c])
);

const state: CodecState = {
  activeId: "base64",
  filterQuery: "",
  favorites: ["base64", "url", "jwt", "hash"],
  direction: "encode",
  inputs: {
    base64: "",
    baseX: "",
    url: "",
    html: "",
    unicode: "",
    escape: "",
    punycode: "",
    qp: "",
    hex: "",
    binary: "",
    gzip: "",
    classic: "",
    morse: "",
    hash: "",
    hmacKey: "",
    jwt: "",
    jwtSecret: "",
    datauri: "",
    pipelineInput: "",
  },
  options: {
    base64UrlSafe: false,
    base64NoPad: false,
    base64LineByLine: false,
    baseXType: "base32",
    urlMode: "component",
    htmlMode: "named",
    unicodeStyle: "js",
    unicodeOnlyNonAscii: true,
    hexSep: " ",
    hexUpper: true,
    binarySpaced: true,
    gzipFormat: "gzip",
    gzipTransport: "base64",
    gzipLevel: 6,
    hashOutput: "hex",
    hashUpper: false,
    classicMode: "rot13",
    caesarShift: 3,
  },
  radixValue: null,
  pipelineSteps: [
    { id: "s1", op: "base64_dec", enabled: true },
    { id: "s2", op: "url_dec", enabled: true },
  ],
  lastOutput: "",
  dismissedDetect: "",
  morsePlaying: false,
};

let pendingDetect: DetectedFormat | null = null;
let computeSeq = 0;

// ============================================================================
// 2. 原生宿主密码学/压缩封装（脱离宿主浏览器预览态自动优雅回退）
// ============================================================================
const WEB_HASH_MAP: Partial<Record<CryptoHmacAlgorithm, AlgorithmIdentifier>> = {
  sha1: "SHA-1",
  sha256: "SHA-256",
  sha384: "SHA-384",
  sha512: "SHA-512",
};

async function nativeHash(
  algorithm: CryptoHashAlgorithm,
  data: string,
  outputEncoding: "hex" | "base64" | "base64url"
): Promise<string> {
  if (isInHost) {
    const res = await lukit.crypto.hash({
      algorithm,
      data,
      inputEncoding: "utf8",
      outputEncoding,
    });
    return res.digest;
  }
  const webAlg = algorithm === "crc32" ? undefined : WEB_HASH_MAP[algorithm];
  if (webAlg && window.crypto?.subtle) {
    const buf = new Uint8Array(await crypto.subtle.digest(webAlg, te.encode(data)));
    if (outputEncoding === "hex") return bytesToHex(buf, "", false);
    return bytesToBase64(buf, outputEncoding === "base64url", outputEncoding === "base64url");
  }
  return "(仅在 Lukit 宿主原生环境计算)";
}

async function nativeHmac(
  algorithm: CryptoHmacAlgorithm,
  data: string,
  key: string,
  outputEncoding: "hex" | "base64" | "base64url"
): Promise<string> {
  if (isInHost) {
    const res = await lukit.crypto.hmac({
      algorithm,
      data,
      key,
      inputEncoding: "utf8",
      keyEncoding: "utf8",
      outputEncoding,
    });
    return res.mac;
  }
  const webAlg = WEB_HASH_MAP[algorithm];
  if (webAlg && window.crypto?.subtle) {
    const k = await crypto.subtle.importKey(
      "raw",
      te.encode(key),
      { name: "HMAC", hash: webAlg },
      false,
      ["sign"]
    );
    const buf = new Uint8Array(await crypto.subtle.sign("HMAC", k, te.encode(data)));
    if (outputEncoding === "hex") return bytesToHex(buf, "", false);
    return bytesToBase64(buf, outputEncoding === "base64url", outputEncoding === "base64url");
  }
  return "(仅在 Lukit 宿主原生环境计算)";
}

async function nativeCompress(
  algorithm: CodecCompressionAlgorithm,
  data: string,
  outputEncoding: "base64" | "base64url" | "hex",
  level: number
): Promise<{ data: string; inputBytes: number; outputBytes: number }> {
  if (isInHost) {
    const res = await lukit.codec.compress({
      algorithm,
      data,
      inputEncoding: "utf8",
      outputEncoding,
      level,
    });
    return { data: res.data, inputBytes: res.inputBytes, outputBytes: res.outputBytes };
  }
  const srcBytes = te.encode(data);
  const comp = await browserCompressBytes(srcBytes, algorithm);
  const out =
    outputEncoding === "hex"
      ? bytesToHex(comp, "", false)
      : bytesToBase64(comp, outputEncoding === "base64url", outputEncoding === "base64url");
  return { data: out, inputBytes: srcBytes.length, outputBytes: comp.length };
}

async function nativeDecompress(
  algorithm: CodecCompressionAlgorithm,
  data: string,
  inputEncoding: "base64" | "base64url" | "hex"
): Promise<string> {
  if (isInHost) {
    const enc = inputEncoding === "hex" ? "hex" : "base64";
    const normalized =
      inputEncoding === "base64url"
        ? data.trim().replace(/-/g, "+").replace(/_/g, "/")
        : data.trim();
    const res = await lukit.codec.decompress({
      algorithm,
      data: normalized,
      inputEncoding: enc,
      outputEncoding: "utf8",
    });
    return res.data;
  }
  const compBytes = inputEncoding === "hex" ? hexToBytes(data) : base64ToBytes(data);
  return td.decode(await browserDecompressBytes(compBytes, algorithm));
}

// ============================================================================
// 3. 持久化与剪贴板
// ============================================================================
async function loadPersistedState(): Promise<void> {
  try {
    if (isInHost) {
      const data = await lukit.fs.read();
      if (isStringArray(data?.favorites)) {
        state.favorites = data.favorites;
        renderSidebar();
      }
    } else {
      const raw = localStorage.getItem("lukit_codec_favs");
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isStringArray(parsed)) {
          state.favorites = parsed;
          renderSidebar();
        }
      }
    }
  } catch {
    // ignore
  }
}

async function savePersistedState(): Promise<void> {
  try {
    if (isInHost) {
      await lukit.fs.write({ favorites: state.favorites });
    } else {
      localStorage.setItem("lukit_codec_favs", JSON.stringify(state.favorites));
    }
  } catch {
    // ignore
  }
}

async function copyText(text: string, btnEl?: HTMLElement | null): Promise<void> {
  if (!text) return;
  let ok = false;
  if (isInHost) {
    try {
      await lukit.clipboard.write(text);
      ok = true;
    } catch {
      // fallback
    }
  }
  if (!ok) {
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand("copy");
      } catch {
        // ignore
      }
      document.body.removeChild(ta);
    }
  }
  if (ok && btnEl) {
    const origHtml = btnEl.innerHTML;
    btnEl.classList.add("is-copied");
    btnEl.innerHTML = `${iconSvg("check", 13)}<span>已复制</span>`;
    window.setTimeout(() => {
      btnEl.classList.remove("is-copied");
      btnEl.innerHTML = origHtml;
    }, 1200);
  }
}

async function readClipboardText(): Promise<string> {
  if (isInHost) {
    try {
      const res = await lukit.clipboard.read();
      return res?.text || "";
    } catch {
      return "";
    }
  }
  try {
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}

function countStats(str: string): string {
  const s = str || "";
  return `${Array.from(s).length} 字符 · ${te.encode(s).length} B`;
}

// ============================================================================
// 4. 挂载主骨架 DOM
// ============================================================================
const appRoot = byId("app");
appRoot.innerHTML = `
  <div class="app-shell">
    <div class="lukit-body">
      <aside class="fluent-sidebar win-scroll" id="codecSidebar" aria-label="编解码格式列表"></aside>
      <section class="workbench win-scroll" id="workbench">
        <div class="wb-header">
          <div class="wb-title-wrap">
            <div class="wb-title-row">
              <h1 id="codecTitle" class="wb-title">Base64</h1>
              <span id="codecBadge" class="wb-badge">RFC 4648</span>
            </div>
            <p id="codecSubtitle" class="wb-subtitle"></p>
          </div>
          <div class="dir-controls" id="directionControls"></div>
        </div>

        <div id="detectBanner" class="detect-banner">
          <div class="detect-left">
            ${iconSvg("sparkles", 14)}
            <span id="detectText" class="detect-text"></span>
          </div>
          <div class="detect-actions">
            <button id="detectApplyBtn" class="fluent-btn is-primary is-sm">立即切换</button>
            <button id="detectDismissBtn" class="icon-btn" title="忽略">${iconSvg("x", 13)}</button>
          </div>
        </div>

        <div id="optionsBar" class="options-bar"></div>
        <div id="mainContent" class="main-content"></div>
      </section>
    </div>

    <footer class="lukit-statusbar">
      <span>18 类主流编解码 · Lukit 原生引擎</span>
      <span><span class="kbd-pill">Ctrl</span>+<span class="kbd-pill">Shift</span>+<span class="kbd-pill">C</span> 复制结果</span>
    </footer>
  </div>
`;

// ============================================================================
// 5. 侧边栏与工作台渲染
// ============================================================================
function renderSidebar(): void {
  const sidebar = byId("codecSidebar");
  const q = state.filterQuery.trim().toLowerCase();
  let html = "";

  if (!q && state.favorites.length > 0) {
    html += `<div class="nav-group-label">置顶常用</div>`;
    for (const id of state.favorites) {
      const item = CODEC_BY_ID[id];
      if (item) html += renderNavButton(item, true);
    }
  }

  for (const group of CODEC_GROUPS) {
    const matched = group.items.filter((item) => {
      if (!q) return !state.favorites.includes(item.id);
      return `${item.name} ${item.badge} ${item.keywords} ${item.subtitle}`
        .toLowerCase()
        .includes(q);
    });
    if (!matched.length) continue;
    html += `<div class="nav-group-label">${escHtml(group.label)}</div>`;
    for (const item of matched) {
      html += renderNavButton(item, state.favorites.includes(item.id));
    }
  }

  if (!html) {
    html = `<div class="nav-empty">未匹配到编解码格式</div>`;
  }

  sidebar.innerHTML = html;
  sidebar.querySelectorAll<HTMLButtonElement>(".nav-item").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const target = e.target instanceof Element ? e.target : null;
      const star = target?.closest(".nav-star");
      const id = btn.dataset.id ?? "";
      if (star) {
        e.stopPropagation();
        if (state.favorites.includes(id)) {
          state.favorites = state.favorites.filter((x) => x !== id);
        } else {
          state.favorites.push(id);
        }
        void savePersistedState();
        renderSidebar();
        return;
      }
      selectCodec(id);
    });
  });
}

function renderNavButton(item: CodecMeta, isFav: boolean): string {
  const active = item.id === state.activeId ? "is-active" : "";
  return `
    <button class="nav-item ${active}" data-id="${escHtml(item.id)}" title="${escHtml(item.name)} · ${escHtml(item.subtitle)}">
      <span class="nav-icon">${iconSvg(item.icon, 14)}</span>
      <span class="nav-label">${escHtml(item.name)}</span>
      <span class="nav-star ${isFav ? "is-fav" : ""}" title="${isFav ? "取消置顶" : "置顶到常用"}">
        ${iconSvg("star", 12, isFav)}
      </span>
    </button>
  `;
}

function selectCodec(id: string, forcedDirection?: "encode" | "decode"): void {
  if (!CODEC_BY_ID[id]) return;
  state.activeId = id;
  if (forcedDirection) state.direction = forcedDirection;
  state.dismissedDetect = "";
  renderSidebar();
  renderWorkbench();
}

function renderWorkbench(): void {
  const codec = CODEC_BY_ID[state.activeId];
  byId("codecTitle").textContent = codec.name;
  byId("codecBadge").textContent = codec.badge;
  byId("codecSubtitle").textContent = codec.subtitle;

  renderDirectionControls(codec);
  renderOptionsBar(codec);

  const main = byId("mainContent");
  if (codec.kind === "standard") renderStandardView(main, codec);
  else if (codec.kind === "jwt") renderJwtView(main);
  else if (codec.kind === "hash") renderHashView(main);
  else if (codec.kind === "radix") renderRadixView(main);
  else if (codec.kind === "datauri") renderDataUriView(main);
  else if (codec.kind === "pipeline") renderPipelineView(main);
}

function renderDirectionControls(codec: CodecMeta): void {
  const el = byId("directionControls");
  if (codec.kind !== "standard") {
    el.innerHTML = "";
    return;
  }
  const encLabel = codec.id === "gzip" ? "压缩" : codec.id === "escape" ? "转义" : "编码";
  const decLabel = codec.id === "gzip" ? "解压" : codec.id === "escape" ? "去转义" : "解码";
  el.innerHTML = `
    <div class="seg-control">
      <button class="seg-btn ${state.direction === "encode" ? "is-active" : ""}" data-dir="encode">${encLabel}</button>
      <button class="seg-btn ${state.direction === "decode" ? "is-active" : ""}" data-dir="decode">${decLabel}</button>
    </div>
    <button class="fluent-btn" id="swapIoBtn" title="交换输入输出并反转方向">
      ${iconSvg("swap", 13)}<span>交换</span>
    </button>
  `;
  el.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      state.direction = b.dataset.dir === "decode" ? "decode" : "encode";
      renderWorkbench();
    });
  });
  byId("swapIoBtn").addEventListener("click", () => {
    if (state.lastOutput) state.inputs[codec.id] = state.lastOutput;
    state.direction = state.direction === "encode" ? "decode" : "encode";
    renderWorkbench();
  });
}

function addOptionToggle(
  bar: HTMLElement,
  codec: CodecMeta,
  label: string,
  key: BooleanOptionKey
): void {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `mini-toggle ${state.options[key] ? "is-on" : ""}`;
  btn.innerHTML = `<span class="toggle-track"><span class="toggle-thumb"></span></span><span>${escHtml(label)}</span>`;
  btn.addEventListener("click", () => {
    state.options[key] = !state.options[key];
    renderOptionsBar(codec);
    computeCurrent();
  });
  bar.appendChild(btn);
}

function addOptionSeg<T extends string>(
  bar: HTMLElement,
  codec: CodecMeta,
  items: ReadonlyArray<{ v: T; l: string }>,
  current: T,
  onSelect: (value: T) => void
): void {
  const wrap = document.createElement("div");
  wrap.className = "seg-control";
  wrap.innerHTML = items
    .map(
      (it) =>
        `<button type="button" class="seg-btn ${current === it.v ? "is-active" : ""}" data-v="${escHtml(it.v)}">${escHtml(it.l)}</button>`
    )
    .join("");
  wrap.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      const matched = items.find((it) => it.v === b.dataset.v);
      if (!matched) return;
      onSelect(matched.v);
      renderOptionsBar(codec);
      computeCurrent();
    });
  });
  bar.appendChild(wrap);
}

function renderOptionsBar(codec: CodecMeta): void {
  const bar = byId("optionsBar");
  bar.innerHTML = "";

  if (codec.id === "base64") {
    addOptionToggle(bar, codec, "URL Safe (-_)", "base64UrlSafe");
    addOptionToggle(bar, codec, "省略 = 填充", "base64NoPad");
    addOptionToggle(bar, codec, "按行独立处理", "base64LineByLine");
  } else if (codec.id === "baseX") {
    addOptionSeg(
      bar,
      codec,
      [
        { v: "base32", l: "Base32" },
        { v: "base58", l: "Base58" },
        { v: "base85", l: "Base85 (Ascii85)" },
      ],
      state.options.baseXType,
      (v) => {
        state.options.baseXType = v;
      }
    );
  } else if (codec.id === "url") {
    addOptionSeg(
      bar,
      codec,
      [
        { v: "component", l: "Component (参数)" },
        { v: "uri", l: "完整 URI" },
        { v: "form", l: "Form (+空格)" },
      ],
      state.options.urlMode,
      (v) => {
        state.options.urlMode = v;
      }
    );
  } else if (codec.id === "html") {
    addOptionSeg(
      bar,
      codec,
      [
        { v: "named", l: "命名实体" },
        { v: "dec", l: "十进制 &#;" },
        { v: "hex", l: "十六进制 &#x;" },
      ],
      state.options.htmlMode,
      (v) => {
        state.options.htmlMode = v;
      }
    );
  } else if (codec.id === "unicode") {
    addOptionSeg(
      bar,
      codec,
      [
        { v: "js", l: "\\uXXXX" },
        { v: "es6", l: "\\u{...}" },
        { v: "uplus", l: "U+ 码点" },
        { v: "utf8hex", l: "UTF-8 Hex" },
      ],
      state.options.unicodeStyle,
      (v) => {
        state.options.unicodeStyle = v;
      }
    );
    if (state.options.unicodeStyle !== "utf8hex" && state.options.unicodeStyle !== "uplus") {
      addOptionToggle(bar, codec, "仅编码非 ASCII", "unicodeOnlyNonAscii");
    }
  } else if (codec.id === "hex") {
    addOptionSeg(
      bar,
      codec,
      [
        { v: "", l: "连续" },
        { v: " ", l: "空格" },
        { v: "0x", l: "0x 前缀" },
        { v: "\\x", l: "\\x 转义" },
        { v: ":", l: "冒号" },
      ],
      state.options.hexSep,
      (v) => {
        state.options.hexSep = v;
      }
    );
    addOptionToggle(bar, codec, "大写 A-F", "hexUpper");
  } else if (codec.id === "binary") {
    addOptionToggle(bar, codec, "按字节空格分组", "binarySpaced");
  } else if (codec.id === "gzip") {
    addOptionSeg<CodecCompressionAlgorithm>(
      bar,
      codec,
      [
        { v: "gzip", l: "Gzip" },
        { v: "deflate", l: "Deflate" },
        { v: "deflate-raw", l: "Raw Deflate" },
      ],
      state.options.gzipFormat,
      (v) => {
        state.options.gzipFormat = v;
      }
    );
    addOptionSeg(
      bar,
      codec,
      [
        { v: "base64", l: "Base64" },
        { v: "base64url", l: "Base64URL" },
        { v: "hex", l: "Hex" },
      ],
      state.options.gzipTransport,
      (v) => {
        state.options.gzipTransport = v;
      }
    );
    if (state.direction === "encode") {
      const wrap = document.createElement("div");
      wrap.className = "shift-pill";
      wrap.innerHTML = `<span>压缩级别</span><input type="range" min="0" max="9" value="${state.options.gzipLevel}" id="gzipLevelRange"/><strong id="gzipLevelVal">${state.options.gzipLevel}</strong>`;
      bar.appendChild(wrap);
      const range = wrap.querySelector<HTMLInputElement>("#gzipLevelRange");
      const valEl = wrap.querySelector<HTMLElement>("#gzipLevelVal");
      range?.addEventListener("input", () => {
        state.options.gzipLevel = Number(range.value);
        if (valEl) valEl.textContent = String(state.options.gzipLevel);
        computeCurrent();
      });
    }
  } else if (codec.id === "hash") {
    addOptionSeg(
      bar,
      codec,
      [
        { v: "hex", l: "Hex" },
        { v: "base64", l: "Base64" },
        { v: "base64url", l: "Base64URL" },
      ],
      state.options.hashOutput,
      (v) => {
        state.options.hashOutput = v;
      }
    );
    if (state.options.hashOutput === "hex") {
      addOptionToggle(bar, codec, "大写十六进制", "hashUpper");
    }
  } else if (codec.id === "classic") {
    addOptionSeg(
      bar,
      codec,
      [
        { v: "rot13", l: "ROT13" },
        { v: "caesar", l: "凯撒移位" },
        { v: "rot47", l: "ROT47" },
        { v: "atbash", l: "Atbash" },
      ],
      state.options.classicMode,
      (v) => {
        state.options.classicMode = v;
      }
    );
    if (state.options.classicMode === "caesar") {
      const wrap = document.createElement("div");
      wrap.className = "shift-pill";
      wrap.innerHTML = `<span>偏移量</span><input type="range" min="1" max="25" value="${state.options.caesarShift}" id="caesarRange"/><strong id="caesarVal">${state.options.caesarShift}</strong>`;
      bar.appendChild(wrap);
      const range = wrap.querySelector<HTMLInputElement>("#caesarRange");
      const valEl = wrap.querySelector<HTMLElement>("#caesarVal");
      range?.addEventListener("input", () => {
        state.options.caesarShift = Number(range.value);
        if (valEl) valEl.textContent = String(state.options.caesarShift);
        computeCurrent();
      });
    }
  } else if (codec.id === "morse") {
    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "fluent-btn";
    playBtn.id = "morsePlayBtn";
    playBtn.innerHTML = `${iconSvg("volume", 13)}<span>试听电码音频</span>`;
    playBtn.addEventListener("click", () => {
      void playMorseAudio();
    });
    bar.appendChild(playBtn);
  }
}

// ---------- 视图 A：标准双向编解码 ----------
function renderStandardView(container: HTMLElement, codec: CodecMeta): void {
  const val = state.inputs[codec.id] ?? "";
  const isEnc = state.direction === "encode";
  const inLabel = isEnc ? "输入 · 原文" : `输入 · ${codec.name}`;
  const outLabel = isEnc ? `输出 · ${codec.name}` : "输出 · 明文结果";

  container.innerHTML = `
    <div class="fluent-card">
      <div class="card-head">
        <div class="card-head-left">
          <span class="card-title">${escHtml(inLabel)}</span>
          <span id="inStats" class="card-stats">${countStats(val)}</span>
        </div>
        <div class="card-head-right">
          <button class="fluent-btn" id="pasteInBtn">${iconSvg("clipboard", 12)}<span>粘贴</span></button>
          <button class="fluent-btn" id="sampleBtn">${iconSvg("sparkles", 12)}<span>示例</span></button>
          <button class="fluent-btn" id="clearInBtn">${iconSvg("eraser", 12)}<span>清空</span></button>
        </div>
      </div>
      <textarea id="stdInput" rows="4" class="code-area" placeholder="在此输入或粘贴文本，实时自动转换..."></textarea>
    </div>

    <div class="fluent-card is-grow">
      <div class="card-head">
        <div class="card-head-left">
          <span class="card-title">${escHtml(outLabel)}</span>
          <span id="outStats" class="card-stats">0 字符 · 0 B</span>
          <span id="ratioBadge" class="pill-badge pill-success" style="display:none"></span>
        </div>
        <div class="card-head-right">
          <button class="fluent-btn is-primary" id="copyOutBtn">${iconSvg("copy", 13)}<span>复制结果</span></button>
        </div>
      </div>
      <textarea id="stdOutput" rows="5" class="code-area is-grow" readonly placeholder="转换结果将在此实时呈现..."></textarea>
      <div id="stdError" class="error-bar">${iconSvg("alert", 14)}<span id="stdErrorText"></span></div>
      <div id="urlQueryTable" class="query-table"></div>
    </div>
  `;

  const inEl = byId<HTMLTextAreaElement>("stdInput");
  inEl.value = val;
  inEl.addEventListener("input", () => {
    state.inputs[codec.id] = inEl.value;
    byId("inStats").textContent = countStats(inEl.value);
    checkSmartDetect(inEl.value);
    computeCurrent();
  });

  byId("pasteInBtn").addEventListener("click", async () => {
    const clip = await readClipboardText();
    if (!clip) return;
    state.inputs[codec.id] = clip;
    inEl.value = clip;
    byId("inStats").textContent = countStats(clip);
    checkSmartDetect(clip);
    computeCurrent();
  });

  byId("sampleBtn").addEventListener("click", () => {
    state.inputs[codec.id] = codec.sample ?? "Lukit Fluent 2";
    inEl.value = state.inputs[codec.id];
    byId("inStats").textContent = countStats(inEl.value);
    computeCurrent();
  });

  byId("clearInBtn").addEventListener("click", () => {
    state.inputs[codec.id] = "";
    inEl.value = "";
    byId("inStats").textContent = countStats("");
    hideDetectBanner();
    computeCurrent();
    inEl.focus();
  });

  byId("copyOutBtn").addEventListener("click", (e) => {
    void copyText(state.lastOutput, e.currentTarget instanceof HTMLElement ? e.currentTarget : null);
  });

  computeCurrent();
}

async function computeStandard(): Promise<void> {
  const mySeq = ++computeSeq;
  const id = state.activeId;
  const raw = state.inputs[id] ?? "";
  const outEl = document.getElementById("stdOutput") as HTMLTextAreaElement | null;
  const errEl = document.getElementById("stdError");
  const errText = document.getElementById("stdErrorText");
  const outStats = document.getElementById("outStats");
  const ratioBadge = document.getElementById("ratioBadge");
  const urlTable = document.getElementById("urlQueryTable");
  if (!outEl || !errEl || !errText || !outStats || !ratioBadge || !urlTable) return;

  errEl.classList.remove("is-visible");
  ratioBadge.style.display = "none";
  urlTable.classList.remove("is-visible");

  if (!raw) {
    outEl.value = "";
    state.lastOutput = "";
    outStats.textContent = countStats("");
    return;
  }

  const isEnc = state.direction === "encode";
  try {
    let res = "";
    if (id === "base64") {
      const fn = (line: string): string =>
        isEnc
          ? bytesToBase64(te.encode(line), state.options.base64UrlSafe, state.options.base64NoPad)
          : td.decode(base64ToBytes(line));
      res = state.options.base64LineByLine ? raw.split("\n").map(fn).join("\n") : fn(raw);
    } else if (id === "baseX") {
      const t = state.options.baseXType;
      if (t === "base32") res = isEnc ? base32Encode(te.encode(raw)) : td.decode(base32Decode(raw));
      else if (t === "base58") res = isEnc ? base58Encode(te.encode(raw)) : td.decode(base58Decode(raw));
      else res = isEnc ? ascii85Encode(te.encode(raw)) : td.decode(ascii85Decode(raw));
    } else if (id === "url") {
      const m = state.options.urlMode;
      if (isEnc) {
        if (m === "component") res = encodeURIComponent(raw);
        else if (m === "uri") res = encodeURI(raw);
        else res = encodeURIComponent(raw).replace(/%20/g, "+");
      } else {
        res = decodeURIComponent(m === "form" ? raw.replace(/\+/g, " ") : raw);
      }
      renderUrlParamsTable(urlTable, isEnc ? raw : res);
    } else if (id === "html") {
      res = isEnc ? htmlEncode(raw, state.options.htmlMode) : htmlDecode(raw);
    } else if (id === "unicode") {
      res = isEnc
        ? unicodeEncode(raw, state.options.unicodeStyle, state.options.unicodeOnlyNonAscii)
        : unicodeDecode(raw, state.options.unicodeStyle);
    } else if (id === "escape") {
      res = isEnc
        ? JSON.stringify(raw).slice(1, -1)
        : String(JSON.parse('"' + raw.replace(/(?<!\\)"/g, '\\"') + '"'));
    } else if (id === "punycode") {
      res = isEnc ? punycode.toASCII(raw) : punycode.toUnicode(raw);
    } else if (id === "qp") {
      res = isEnc ? qpEncode(raw) : qpDecode(raw);
    } else if (id === "hex") {
      res = isEnc
        ? bytesToHex(te.encode(raw), state.options.hexSep, state.options.hexUpper)
        : td.decode(hexToBytes(raw));
    } else if (id === "binary") {
      res = isEnc
        ? bytesToBinary(te.encode(raw), state.options.binarySpaced)
        : td.decode(binaryToBytes(raw));
    } else if (id === "gzip") {
      if (isEnc) {
        const result = await nativeCompress(
          state.options.gzipFormat,
          raw,
          state.options.gzipTransport,
          state.options.gzipLevel
        );
        if (mySeq !== computeSeq) return;
        res = result.data;
        const ratio = result.inputBytes
          ? ((1 - result.outputBytes / result.inputBytes) * 100).toFixed(1)
          : "0";
        ratioBadge.textContent = `${result.inputBytes}B → ${result.outputBytes}B (${Number(ratio) >= 0 ? "-" : "+"}${Math.abs(Number(ratio))}%)`;
        ratioBadge.style.display = "inline-flex";
      } else {
        res = await nativeDecompress(state.options.gzipFormat, raw, state.options.gzipTransport);
        if (mySeq !== computeSeq) return;
      }
    } else if (id === "classic") {
      const cm = state.options.classicMode;
      if (cm === "rot13") res = caesarCipher(raw, 13);
      else if (cm === "rot47") res = rot47Cipher(raw);
      else if (cm === "atbash") res = atbashCipher(raw);
      else res = caesarCipher(raw, isEnc ? state.options.caesarShift : -state.options.caesarShift);
    } else if (id === "morse") {
      res = isEnc ? morseEncode(raw) : morseDecode(raw);
    }

    outEl.value = res;
    state.lastOutput = res;
    outStats.textContent = countStats(res);
  } catch (err) {
    if (mySeq !== computeSeq) return;
    outEl.value = "";
    state.lastOutput = "";
    outStats.textContent = countStats("");
    errText.textContent = errorMessage(err, "编解码解析失败，请检查输入格式");
    errEl.classList.add("is-visible");
  }
}

function renderUrlParamsTable(container: HTMLElement, urlStr: string): void {
  const qIdx = urlStr.indexOf("?");
  const queryPart =
    qIdx >= 0
      ? urlStr.slice(qIdx + 1).split("#")[0]
      : urlStr.includes("=") && !urlStr.includes("\n")
        ? urlStr
        : "";
  if (!queryPart) return;
  const params = Array.from(new URLSearchParams(queryPart).entries());
  if (!params.length) return;
  container.innerHTML = `
    <div class="query-table-head">Query 参数拆解 (${params.length})</div>
    <div class="query-table-body win-scroll">
      ${params
        .map(
          ([k, v]) =>
            `<div class="query-row"><span class="query-key">${escHtml(k)}</span><span class="query-val">${escHtml(v)}</span></div>`
        )
        .join("")}
    </div>
  `;
  container.classList.add("is-visible");
}

// ---------- 视图 B：JWT 解析与宿主原生 HS256 验签/重签 ----------
function renderJwtView(container: HTMLElement): void {
  container.innerHTML = `
    <div class="fluent-card">
      <div class="card-head">
        <span class="card-title">JWT Token</span>
        <div class="card-head-right">
          <span id="jwtStatusPill" class="pill-badge pill-accent"></span>
          <button class="fluent-btn" id="jwtCopyBtn">${iconSvg("copy", 13)}<span>复制 Token</span></button>
        </div>
      </div>
      <textarea id="jwtInput" rows="3" class="code-area" placeholder="粘贴 eyJ... 开头的 JWT 令牌..."></textarea>
    </div>

    <div class="two-col">
      <div class="fluent-card">
        <div class="card-head">
          <span class="card-title" style="color:#F472B6">HEADER · 算法</span>
          <button class="fluent-btn is-sm" id="jwtCopyHeader">复制</button>
        </div>
        <textarea id="jwtHeader" rows="5" class="code-area" style="font-size:11.5px"></textarea>
      </div>
      <div class="fluent-card">
        <div class="card-head">
          <span class="card-title" style="color:#A78BFA">PAYLOAD · 载荷</span>
          <button class="fluent-btn is-sm" id="jwtCopyPayload">复制</button>
        </div>
        <textarea id="jwtPayload" rows="5" class="code-area" style="font-size:11.5px"></textarea>
      </div>
    </div>

    <div class="fluent-card">
      <div class="card-head">
        <span class="card-title" style="color:var(--accent)">SIGNATURE · 原生 HS256 验签与重签</span>
        <span id="jwtTimeMeta" class="card-stats"></span>
      </div>
      <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap">
        <input id="jwtSecret" type="text" class="inline-input" style="flex:1; min-width:160px" placeholder="输入 HMAC-SHA256 密钥 (Secret)..." />
        <button class="fluent-btn is-primary" id="jwtSignBtn">${iconSvg("key", 13)}<span>按上方 JSON 重签 HS256</span></button>
      </div>
      <div id="jwtError" class="error-bar">${iconSvg("alert", 14)}<span id="jwtErrorText"></span></div>
    </div>
  `;

  const jwtInput = byId<HTMLTextAreaElement>("jwtInput");
  const jwtSecret = byId<HTMLInputElement>("jwtSecret");
  jwtInput.value = state.inputs.jwt;
  jwtSecret.value = state.inputs.jwtSecret;

  jwtInput.addEventListener("input", () => {
    state.inputs.jwt = jwtInput.value;
    void parseJwtNow();
  });
  jwtSecret.addEventListener("input", () => {
    state.inputs.jwtSecret = jwtSecret.value;
    void parseJwtNow();
  });
  byId("jwtCopyBtn").addEventListener("click", (e) => {
    void copyText(jwtInput.value, e.currentTarget instanceof HTMLElement ? e.currentTarget : null);
  });
  byId("jwtCopyHeader").addEventListener("click", (e) => {
    void copyText(
      byId<HTMLTextAreaElement>("jwtHeader").value,
      e.currentTarget instanceof HTMLElement ? e.currentTarget : null
    );
  });
  byId("jwtCopyPayload").addEventListener("click", (e) => {
    void copyText(
      byId<HTMLTextAreaElement>("jwtPayload").value,
      e.currentTarget instanceof HTMLElement ? e.currentTarget : null
    );
  });
  byId("jwtSignBtn").addEventListener("click", () => {
    void signJwtNow();
  });

  void parseJwtNow();
}

async function parseJwtNow(): Promise<void> {
  const mySeq = ++computeSeq;
  const token = (state.inputs.jwt || "").trim();
  const hEl = document.getElementById("jwtHeader") as HTMLTextAreaElement | null;
  const pEl = document.getElementById("jwtPayload") as HTMLTextAreaElement | null;
  const pill = document.getElementById("jwtStatusPill");
  const meta = document.getElementById("jwtTimeMeta");
  const errEl = document.getElementById("jwtError");
  const errText = document.getElementById("jwtErrorText");
  if (!hEl || !pEl || !pill || !meta || !errEl || !errText) return;

  errEl.classList.remove("is-visible");
  meta.textContent = "";
  state.lastOutput = token;

  const parts = token.split(".");
  if (parts.length < 2) {
    hEl.value = "";
    pEl.value = "";
    pill.textContent = "等待完整 JWT";
    pill.className = "pill-badge pill-accent";
    return;
  }

  try {
    const headerRaw: unknown = JSON.parse(td.decode(base64ToBytes(parts[0])));
    const payloadRaw: unknown = JSON.parse(td.decode(base64ToBytes(parts[1])));
    const headerObj = isRecord(headerRaw) ? headerRaw : {};
    const payloadObj = isRecord(payloadRaw) ? payloadRaw : {};
    hEl.value = JSON.stringify(headerObj, null, 2);
    pEl.value = JSON.stringify(payloadObj, null, 2);
    state.lastOutput = pEl.value;

    const metaParts: string[] = [];
    if (typeof payloadObj.iat === "number") {
      metaParts.push(`签发: ${new Date(payloadObj.iat * 1000).toLocaleDateString()}`);
    }
    if (typeof payloadObj.exp === "number") {
      const expMs = payloadObj.exp * 1000;
      metaParts.push(
        `${Date.now() > expMs ? "已过期" : "有效期至"}: ${new Date(expMs).toLocaleDateString()}`
      );
    }
    meta.textContent = metaParts.join(" · ");

    const algLabel = typeof headerObj.alg === "string" ? headerObj.alg : "JWT";
    if (parts.length === 3 && state.inputs.jwtSecret && headerObj.alg === "HS256") {
      const expected = await nativeHmac(
        "sha256",
        `${parts[0]}.${parts[1]}`,
        state.inputs.jwtSecret,
        "base64url"
      );
      if (mySeq !== computeSeq) return;
      if (expected === parts[2]) {
        pill.textContent = "HS256 验签通过";
        pill.className = "pill-badge pill-success";
      } else {
        pill.textContent = "签名不匹配";
        pill.className = "pill-badge pill-warn";
      }
    } else {
      pill.textContent = `${algLabel} 已解析`;
      pill.className = "pill-badge pill-accent";
    }
  } catch (err) {
    if (mySeq !== computeSeq) return;
    errText.textContent = "JWT 解析失败：" + errorMessage(err, "未知错误");
    errEl.classList.add("is-visible");
    pill.textContent = "格式错误";
    pill.className = "pill-badge pill-danger";
  }
}

async function signJwtNow(): Promise<void> {
  const errEl = byId("jwtError");
  const errText = byId("jwtErrorText");
  try {
    const hParsed: unknown = JSON.parse(byId<HTMLTextAreaElement>("jwtHeader").value);
    const pParsed: unknown = JSON.parse(byId<HTMLTextAreaElement>("jwtPayload").value);
    if (!isRecord(hParsed) || !isRecord(pParsed)) {
      throw new Error("Header 和 Payload 须为 JSON 对象");
    }
    const headerObj: Record<string, unknown> = { ...hParsed, alg: "HS256", typ: "JWT" };
    const h64 = bytesToBase64(te.encode(JSON.stringify(headerObj)), true, true);
    const p64 = bytesToBase64(te.encode(JSON.stringify(pParsed)), true, true);
    const sig = await nativeHmac("sha256", `${h64}.${p64}`, state.inputs.jwtSecret || "", "base64url");
    const full = `${h64}.${p64}.${sig}`;
    state.inputs.jwt = full;
    byId<HTMLTextAreaElement>("jwtInput").value = full;
    await parseJwtNow();
  } catch (err) {
    errText.textContent =
      "重签失败（请确认 Header/Payload 为合法 JSON）：" + errorMessage(err, "未知错误");
    errEl.classList.add("is-visible");
  }
}

// ---------- 视图 C：宿主原生哈希摘要与 HMAC ----------
function renderHashView(container: HTMLElement): void {
  container.innerHTML = `
    <div class="fluent-card">
      <div class="card-head">
        <span class="card-title">待计算文本</span>
        <span id="hashInStats" class="card-stats">${countStats(state.inputs.hash)}</span>
      </div>
      <textarea id="hashInput" rows="3" class="code-area" placeholder="输入文本实时生成全部主流摘要与校验和..."></textarea>
      <div style="display:flex; align-items:center; gap:8px">
        <span style="font-size:11.5px; color:var(--text-secondary); flex-shrink:0">HMAC 密钥 (可选)</span>
        <input id="hmacKeyInput" type="text" class="inline-input" style="flex:1" placeholder="留空计算常规哈希；填写后自动切换为宿主原生 HMAC" />
      </div>
    </div>
    <div id="hashResults" class="fluent-card is-flush"></div>
  `;

  const hIn = byId<HTMLTextAreaElement>("hashInput");
  const kIn = byId<HTMLInputElement>("hmacKeyInput");
  hIn.value = state.inputs.hash;
  kIn.value = state.inputs.hmacKey;

  hIn.addEventListener("input", () => {
    state.inputs.hash = hIn.value;
    byId("hashInStats").textContent = countStats(hIn.value);
    void computeHashes();
  });
  kIn.addEventListener("input", () => {
    state.inputs.hmacKey = kIn.value;
    void computeHashes();
  });
  void computeHashes();
}

async function computeHashes(): Promise<void> {
  const mySeq = ++computeSeq;
  const box = document.getElementById("hashResults");
  if (!box) return;
  const text = state.inputs.hash || "";
  const keyStr = state.inputs.hmacKey || "";
  const outEnc = state.options.hashOutput;
  const fmt = (s: string): string => (outEnc === "hex" && state.options.hashUpper ? s.toUpperCase() : s);

  try {
    const algs: Array<{ alg: CryptoHmacAlgorithm; label: string }> = [
      { alg: "md5", label: "MD5" },
      { alg: "sha1", label: "SHA-1" },
      { alg: "sha256", label: "SHA-256" },
      { alg: "sha384", label: "SHA-384" },
      { alg: "sha512", label: "SHA-512" },
    ];

    const computed = await Promise.all(
      algs.map((a) =>
        keyStr ? nativeHmac(a.alg, text, keyStr, outEnc) : nativeHash(a.alg, text, outEnc)
      )
    );
    const crc32 = await nativeHash("crc32", text, outEnc);
    if (mySeq !== computeSeq) return;

    const rows: Array<{ name: string; val: string }> = [];
    algs.forEach((a, idx) => {
      const val = fmt(computed[idx]);
      if (a.alg === "md5" && !keyStr && outEnc === "hex" && val.length === 32) {
        rows.push({ name: "MD5 (32位)", val });
        rows.push({ name: "MD5 (16位)", val: val.slice(8, 24) });
      } else {
        rows.push({ name: keyStr ? `HMAC-${a.label}` : a.label, val });
      }
    });
    rows.push({ name: "CRC32", val: fmt(crc32) });
    if (outEnc === "hex") {
      rows.push({ name: "Adler-32", val: fmt(adler32Hex(te.encode(text))) });
    }

    state.lastOutput = rows.find((r) => r.name.includes("SHA-256"))?.val ?? rows[0]?.val ?? "";

    box.innerHTML = rows
      .map(
        (r, idx) => `
        <div class="hash-row">
          <span class="hash-name">${escHtml(r.name)}</span>
          <code class="hash-val">${escHtml(r.val)}</code>
          <button class="fluent-btn is-sm hash-copy-btn" data-idx="${idx}">${iconSvg("copy", 12)}<span>复制</span></button>
        </div>
      `
      )
      .join("");

    box.querySelectorAll<HTMLButtonElement>(".hash-copy-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const row = rows[Number(btn.dataset.idx)];
        if (row) void copyText(row.val, btn);
      });
    });
  } catch (err) {
    if (mySeq !== computeSeq) return;
    box.innerHTML = `<div class="error-bar is-visible" style="margin:10px">${iconSvg("alert", 14)}<span>${escHtml(errorMessage(err, "哈希计算失败"))}</span></div>`;
  }
}

// ---------- 视图 D：BigInt 任意进制联动 ----------
function renderRadixView(container: HTMLElement): void {
  const bases = [
    { r: 10, name: "十进制 (DEC)", hint: "0-9" },
    { r: 16, name: "十六进制 (HEX)", hint: "0-9, A-F" },
    { r: 2, name: "二进制 (BIN)", hint: "0-1" },
    { r: 8, name: "八进制 (OCT)", hint: "0-7" },
    { r: 36, name: "36 进制 (BASE36)", hint: "0-9, A-Z" },
    { r: 62, name: "62 进制 (短链)", hint: "0-9, A-Z, a-z" },
  ];

  container.innerHTML = `
    <div class="radix-list">
      ${bases
        .map(
          (b) => `
        <div class="fluent-card radix-row" style="flex-direction:row">
          <div class="radix-meta">
            <div class="radix-name">${escHtml(b.name)}</div>
            <div class="radix-hint">${escHtml(b.hint)}</div>
          </div>
          <input type="text" class="inline-input radix-input" style="flex:1" data-radix="${b.r}" value="${escHtml(formatBigIntBase(state.radixValue, b.r))}" />
          <button class="fluent-btn is-sm radix-copy" data-radix="${b.r}">${iconSvg("copy", 12)}</button>
        </div>
      `
        )
        .join("")}
    </div>
    <div id="radixErr" class="error-bar">${iconSvg("alert", 14)}<span id="radixErrText"></span></div>
  `;

  const inputs = container.querySelectorAll<HTMLInputElement>(".radix-input");
  const errEl = byId("radixErr");
  const errText = byId("radixErrText");

  inputs.forEach((inp) => {
    inp.addEventListener("input", () => {
      const r = Number(inp.dataset.radix);
      errEl.classList.remove("is-visible");
      try {
        const parsed = parseBigIntBase(inp.value, r);
        state.radixValue = parsed;
        state.lastOutput = parsed !== null ? formatBigIntBase(parsed, 16) : "";
        inputs.forEach((other) => {
          if (other !== inp) {
            other.value = parsed === null ? "" : formatBigIntBase(parsed, Number(other.dataset.radix));
          }
        });
      } catch (err) {
        errText.textContent = errorMessage(err, "进制转换失败");
        errEl.classList.add("is-visible");
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>(".radix-copy").forEach((btn) => {
    btn.addEventListener("click", () => {
      const r = Number(btn.dataset.radix);
      const inp = container.querySelector<HTMLInputElement>(`.radix-input[data-radix="${r}"]`);
      if (inp) void copyText(inp.value, btn);
    });
  });
}

// ---------- 视图 E：Data URI / 文件 ----------
function renderDataUriView(container: HTMLElement): void {
  container.innerHTML = `
    <label id="fileDropZone" class="drop-zone">
      <span style="color:var(--accent)">${iconSvg("upload", 22)}</span>
      <div class="drop-title">点击选择文件或拖拽到此处转为 Data URI / Base64</div>
      <div class="drop-sub">支持 PNG / JPG / SVG / WebP / JSON 等本地文件（纯本地离线处理）</div>
      <input type="file" id="filePickerInput" style="display:none" />
    </label>

    <div class="fluent-card is-grow">
      <div class="card-head">
        <span class="card-title">Data URI 字符串（粘贴图像 Data URI 即时预览）</span>
        <div class="card-head-right">
          <button class="fluent-btn" id="dataUriSampleBtn">载入示例 SVG</button>
          <button class="fluent-btn is-primary" id="dataUriCopyBtn">${iconSvg("copy", 13)}<span>复制</span></button>
        </div>
      </div>
      <textarea id="dataUriArea" rows="4" class="code-area is-grow" placeholder="data:image/png;base64,..."></textarea>
      <div id="dataUriPreviewWrap" class="img-preview-box">
        <img id="dataUriImg" alt="Data URI 预览" />
        <div style="min-width:0; flex:1">
          <div id="dataUriMeta" style="font-size:12px; font-weight:600"></div>
          <div style="font-size:11px; color:var(--text-tertiary); margin-top:2px">已识别为可预览图像资源</div>
        </div>
      </div>
    </div>
  `;

  const area = byId<HTMLTextAreaElement>("dataUriArea");
  const dropZone = byId("fileDropZone");
  const picker = byId<HTMLInputElement>("filePickerInput");

  const updatePreview = (val: string): void => {
    state.inputs.datauri = val;
    state.lastOutput = val;
    const wrap = byId("dataUriPreviewWrap");
    const img = byId<HTMLImageElement>("dataUriImg");
    const meta = byId("dataUriMeta");
    const m = val.trim().match(/^data:(image\/[a-z0-9.+-]+);base64,/i);
    if (m) {
      img.src = val.trim();
      meta.textContent = `${m[1]} · 约 ${Math.round(((val.length * 3) / 4 / 1024) * 10) / 10} KB`;
      wrap.classList.add("is-visible");
    } else {
      wrap.classList.remove("is-visible");
    }
  };

  const readFile = (file?: File): void => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      area.value = res;
      updatePreview(res);
    };
    reader.readAsDataURL(file);
  };

  area.value = state.inputs.datauri || "";
  if (area.value) updatePreview(area.value);

  area.addEventListener("input", () => updatePreview(area.value));
  picker.addEventListener("change", () => readFile(picker.files?.[0]));
  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("is-dragover");
  });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("is-dragover"));
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("is-dragover");
    readFile(e.dataTransfer?.files?.[0]);
  });

  byId("dataUriSampleBtn").addEventListener("click", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0B66C3"/><circle cx="24" cy="24" r="9" fill="#68C6F8"/><circle cx="40" cy="40" r="9" fill="#FFFFFF"/><circle cx="24" cy="40" r="9" fill="#FFFFFF" opacity="0.85"/></svg>`;
    const uri = "data:image/svg+xml;base64," + bytesToBase64(te.encode(svg));
    area.value = uri;
    updatePreview(uri);
  });
  byId("dataUriCopyBtn").addEventListener("click", (e) => {
    void copyText(area.value, e.currentTarget instanceof HTMLElement ? e.currentTarget : null);
  });
}

// ---------- 视图 F：链式管道（支持异步原生 Gzip / SHA256 节点） ----------
interface PipelineOp {
  id: string;
  label: string;
  fn: (s: string) => Promise<string> | string;
}

const PIPELINE_OPS: PipelineOp[] = [
  { id: "base64_enc", label: "Base64 编码", fn: (s) => bytesToBase64(te.encode(s)) },
  { id: "base64_dec", label: "Base64 解码", fn: (s) => td.decode(base64ToBytes(s)) },
  { id: "url_enc", label: "URL 编码", fn: (s) => encodeURIComponent(s) },
  { id: "url_dec", label: "URL 解码", fn: (s) => decodeURIComponent(s) },
  { id: "hex_enc", label: "Hex 编码", fn: (s) => bytesToHex(te.encode(s), "", false) },
  { id: "hex_dec", label: "Hex 解码", fn: (s) => td.decode(hexToBytes(s)) },
  { id: "unicode_enc", label: "Unicode 编码 (\\u)", fn: (s) => unicodeEncode(s, "js", true) },
  { id: "unicode_dec", label: "Unicode 解码", fn: (s) => unicodeDecode(s, "js") },
  { id: "html_enc", label: "HTML 实体编码", fn: (s) => htmlEncode(s, "named") },
  { id: "html_dec", label: "HTML 实体解码", fn: (s) => htmlDecode(s) },
  { id: "gzip_enc", label: "Gzip 压缩 (Base64)", fn: async (s) => (await nativeCompress("gzip", s, "base64", 6)).data },
  { id: "gzip_dec", label: "Gzip 解压 (Base64)", fn: async (s) => nativeDecompress("gzip", s, "base64") },
  { id: "sha256", label: "SHA-256 摘要", fn: async (s) => nativeHash("sha256", s, "hex") },
  { id: "md5", label: "MD5 摘要", fn: async (s) => nativeHash("md5", s, "hex") },
  { id: "rot13", label: "ROT13", fn: (s) => caesarCipher(s, 13) },
  { id: "upper", label: "转为大写", fn: (s) => s.toUpperCase() },
  { id: "lower", label: "转为小写", fn: (s) => s.toLowerCase() },
];

function renderPipelineView(container: HTMLElement): void {
  container.innerHTML = `
    <div class="fluent-card">
      <div class="card-head">
        <span class="card-title">处理管道步骤</span>
        <div class="card-head-right">
          <select id="pipeAddSelect" class="inline-input" style="height:26px; font-family:var(--font-sans); font-size:11.5px">
            ${PIPELINE_OPS.map((op) => `<option value="${escHtml(op.id)}">${escHtml(op.label)}</option>`).join("")}
          </select>
          <button class="fluent-btn is-primary" id="pipeAddBtn" style="height:26px">${iconSvg("plus", 13)}<span>添加步骤</span></button>
        </div>
      </div>
      <div id="pipeStepsList" class="pipe-steps"></div>
    </div>

    <div class="two-col" style="flex:1; min-height:0">
      <div class="fluent-card is-grow">
        <span class="card-title">原始输入</span>
        <textarea id="pipeInput" rows="7" class="code-area is-grow"></textarea>
      </div>
      <div class="fluent-card is-grow">
        <div class="card-head">
          <span class="card-title">管道最终输出</span>
          <button class="fluent-btn is-primary is-sm" id="pipeCopyBtn">${iconSvg("copy", 12)}<span>复制</span></button>
        </div>
        <textarea id="pipeOutput" rows="7" class="code-area is-grow" readonly></textarea>
        <div id="pipeError" class="error-bar">${iconSvg("alert", 14)}<span id="pipeErrorText"></span></div>
      </div>
    </div>
  `;

  const pIn = byId<HTMLTextAreaElement>("pipeInput");
  pIn.value = state.inputs.pipelineInput;
  pIn.addEventListener("input", () => {
    state.inputs.pipelineInput = pIn.value;
    void runPipeline();
  });

  byId("pipeAddBtn").addEventListener("click", () => {
    const op = byId<HTMLSelectElement>("pipeAddSelect").value;
    state.pipelineSteps.push({ id: "s" + Date.now(), op, enabled: true });
    renderPipelineSteps();
    void runPipeline();
  });
  byId("pipeCopyBtn").addEventListener("click", (e) => {
    void copyText(state.lastOutput, e.currentTarget instanceof HTMLElement ? e.currentTarget : null);
  });

  renderPipelineSteps();
  void runPipeline();
}

function renderPipelineSteps(): void {
  const list = document.getElementById("pipeStepsList");
  if (!list) return;
  if (!state.pipelineSteps.length) {
    list.innerHTML = `<span style="font-size:11.5px; color:var(--text-tertiary)">暂无步骤，请在右上角添加编解码节点</span>`;
    return;
  }
  list.innerHTML = state.pipelineSteps
    .map((st, idx) => {
      const op = PIPELINE_OPS.find((o) => o.id === st.op);
      return `
        <div class="pipe-chip ${st.enabled ? "" : "is-off"}">
          <span class="pipe-idx">${idx + 1}</span>
          <button class="pipe-toggle" data-idx="${idx}" title="点击启用/禁用">${escHtml(op ? op.label : st.op)}</button>
          <button class="pipe-del" data-idx="${idx}" title="移除">${iconSvg("x", 12)}</button>
        </div>
        ${idx < state.pipelineSteps.length - 1 ? `<span style="opacity:0.45; display:inline-flex">${iconSvg("arrowRight", 12)}</span>` : ""}
      `;
    })
    .join("");

  list.querySelectorAll<HTMLButtonElement>(".pipe-toggle").forEach((b) => {
    b.addEventListener("click", () => {
      const i = Number(b.dataset.idx);
      state.pipelineSteps[i].enabled = !state.pipelineSteps[i].enabled;
      renderPipelineSteps();
      void runPipeline();
    });
  });
  list.querySelectorAll<HTMLButtonElement>(".pipe-del").forEach((b) => {
    b.addEventListener("click", () => {
      state.pipelineSteps.splice(Number(b.dataset.idx), 1);
      renderPipelineSteps();
      void runPipeline();
    });
  });
}

async function runPipeline(): Promise<void> {
  const mySeq = ++computeSeq;
  const outEl = document.getElementById("pipeOutput") as HTMLTextAreaElement | null;
  const errEl = document.getElementById("pipeError");
  const errText = document.getElementById("pipeErrorText");
  if (!outEl || !errEl || !errText) return;
  errEl.classList.remove("is-visible");
  let cur = state.inputs.pipelineInput || "";
  try {
    for (const st of state.pipelineSteps) {
      if (!st.enabled) continue;
      const op = PIPELINE_OPS.find((o) => o.id === st.op);
      if (op) cur = await op.fn(cur);
      if (mySeq !== computeSeq) return;
    }
    outEl.value = cur;
    state.lastOutput = cur;
  } catch (err) {
    if (mySeq !== computeSeq) return;
    outEl.value = "";
    state.lastOutput = "";
    errText.textContent = "管道执行失败：" + errorMessage(err, "未知错误");
    errEl.classList.add("is-visible");
  }
}

function computeCurrent(): void {
  const codec = CODEC_BY_ID[state.activeId];
  if (!codec) return;
  if (codec.kind === "standard") void computeStandard();
  else if (codec.kind === "hash") void computeHashes();
  else if (codec.kind === "jwt") void parseJwtNow();
  else if (codec.kind === "pipeline") void runPipeline();
}

// ============================================================================
// 6. 摩斯电码音频试听
// ============================================================================
let audioCtx: AudioContext | null = null;
async function playMorseAudio(): Promise<void> {
  const btn = document.getElementById("morsePlayBtn");
  const morseStr = state.direction === "encode" ? state.lastOutput : state.inputs.morse || "";
  if (!morseStr || state.morsePlaying) return;
  const AudioCtor = window.AudioContext ?? (window as WebkitAudioWindow).webkitAudioContext;
  if (!AudioCtor) return;
  if (!audioCtx) audioCtx = new AudioCtor();
  if (audioCtx.state === "suspended") await audioCtx.resume();

  state.morsePlaying = true;
  if (btn) btn.innerHTML = `${iconSvg("radio", 13)}<span>播放中...</span>`;

  const unit = 0.07;
  let t = audioCtx.currentTime + 0.03;
  for (const ch of morseStr.slice(0, 120)) {
    if (ch === "." || ch === "-") {
      const dur = ch === "." ? unit : unit * 3;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = 640;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.16, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.01);
      t += dur + unit;
    } else if (ch === " ") {
      t += unit * 2;
    } else if (ch === "/") {
      t += unit * 4;
    }
  }

  window.setTimeout(() => {
    state.morsePlaying = false;
    if (btn) btn.innerHTML = `${iconSvg("volume", 13)}<span>试听电码音频</span>`;
  }, Math.max(200, (t - audioCtx.currentTime) * 1000));
}

// ============================================================================
// 7. 智能识别横幅
// ============================================================================
function checkSmartDetect(text: string): void {
  const det = detectFormat(text);
  const banner = byId("detectBanner");
  if (
    !det ||
    (det.id === state.activeId && state.direction === det.dir) ||
    state.dismissedDetect === det.id
  ) {
    hideDetectBanner();
    return;
  }
  pendingDetect = det;
  byId("detectText").textContent = `检测到 ${det.label}，是否一键切换至对应解码器？`;
  banner.classList.add("is-visible");
}

function hideDetectBanner(): void {
  byId("detectBanner").classList.remove("is-visible");
  pendingDetect = null;
}

byId("detectApplyBtn").addEventListener("click", () => {
  if (!pendingDetect) return;
  const curText = state.inputs[state.activeId] || "";
  const target = pendingDetect;
  state.inputs[target.id] = curText;
  hideDetectBanner();
  selectCodec(target.id, target.dir);
});

byId("detectDismissBtn").addEventListener("click", () => {
  if (pendingDetect) state.dismissedDetect = pendingDetect.id;
  hideDetectBanner();
});

// ============================================================================
// 8. 宿主通信协议 v2 绑定
// ============================================================================
function applyRoute(route?: string | null, params?: unknown): void {
  if (isRecord(params) && typeof params.codec === "string" && CODEC_BY_ID[params.codec]) {
    selectCodec(params.codec);
    return;
  }
  if (!route) return;
  const clean = route.replace(/^\//, "");
  if (CODEC_BY_ID[clean]) selectCodec(clean);
}

function handleHostSearchValue(val: string): void {
  const trimmed = (val || "").trim();
  const det = detectFormat(trimmed);
  if (det && trimmed.length >= 8) {
    state.inputs[det.id] = trimmed;
    state.filterQuery = "";
    selectCodec(det.id, det.dir);
    if (isInHost) {
      lukit.input.clear({ silent: true });
    }
    return;
  }

  state.filterQuery = val;
  renderSidebar();
  if (trimmed) {
    const firstMatch = ALL_CODECS.find((c) =>
      `${c.name} ${c.badge} ${c.keywords} ${c.subtitle}`
        .toLowerCase()
        .includes(trimmed.toLowerCase())
    );
    if (firstMatch && firstMatch.id !== state.activeId) {
      state.activeId = firstMatch.id;
      renderSidebar();
      renderWorkbench();
    }
  }
}

lukit.onRouteChange(({ route, params }) => applyRoute(route, params));
lukit.onInput((value) => handleHostSearchValue(value));

lukit.onEnter(async (ev) => {
  if (ev.route || ev.params) applyRoute(ev.route, ev.params);

  const att = readAttachment(ev.attachment);
  if (att) {
    if (att.kind === "text" && att.text) {
      const det = detectFormat(att.text);
      if (det) {
        state.inputs[det.id] = att.text;
        selectCodec(det.id, det.dir);
      } else {
        state.inputs[state.activeId] = att.text;
        renderWorkbench();
      }
      return;
    }
    if (att.kind === "image" && att.dataUrl) {
      state.inputs.datauri = att.dataUrl;
      selectCodec("datauri");
      return;
    }
    if (att.kind === "files" && isInHost) {
      try {
        const res = await lukit.attachment.readFile({
          index: 0,
          readAs: "dataUrl",
          maxBytes: 10 * 1024 * 1024,
        });
        const payload = res?.dataUrl ?? res?.base64 ?? res?.text;
        if (payload) {
          state.inputs.datauri = payload;
          selectCodec("datauri");
          return;
        }
      } catch {
        // ignore
      }
    }
  }

  const incoming = ev.input?.value?.trim() || "";
  if (incoming) {
    handleHostSearchValue(incoming);
  } else if (isInHost) {
    lukit.input.blur();
    window.setTimeout(() => {
      const ta =
        document.getElementById("stdInput") ??
        document.getElementById("jwtInput") ??
        document.getElementById("hashInput");
      if (ta instanceof HTMLElement) ta.focus();
    }, 30);
  }
});

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") {
    e.preventDefault();
    const copyBtn =
      document.getElementById("copyOutBtn") ??
      document.getElementById("jwtCopyBtn") ??
      document.getElementById("pipeCopyBtn");
    void copyText(state.lastOutput, copyBtn);
  }
});

const urlParams = new URLSearchParams(window.location.search);
if (!isInHost && urlParams.get("theme") === "light") {
  applyLukitTheme({ resolvedTheme: "light", material: "mica" });
}
const codecParam = urlParams.get("codec");
if (codecParam && CODEC_BY_ID[codecParam]) {
  state.activeId = codecParam;
}

renderSidebar();
renderWorkbench();
void loadPersistedState();

if (isInHost) {
  lukit.window.setHeight(540);
}
