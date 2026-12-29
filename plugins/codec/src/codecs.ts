export const te = new TextEncoder();
export const td = new TextDecoder("utf-8", { fatal: false });

export function bytesToBase64(bytes: Uint8Array, urlSafe = false, noPad = false): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  let out = btoa(bin);
  if (urlSafe) out = out.replace(/\+/g, "-").replace(/\//g, "_");
  if (noPad) out = out.replace(/=+$/, "");
  return out;
}

export function base64ToBytes(str: string): Uint8Array {
  let clean = str.trim().replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!clean) return new Uint8Array(0);
  while (clean.length % 4 !== 0) clean += "=";
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

// RFC 4648 Base32
const B32_ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Encode(bytes: Uint8Array, noPad = false): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32_ALPHA[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32_ALPHA[(value << (5 - bits)) & 31];
  if (!noPad) while (out.length % 8 !== 0) out += "=";
  return out;
}

export function base32Decode(str: string): Uint8Array {
  const clean = str.toUpperCase().replace(/[\s=-]+/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32_ALPHA.indexOf(ch);
    if (idx === -1) throw new Error(`无效 Base32 字符: "${ch}"`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

// Bitcoin Base58
const B58_ALPHA = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Encode(bytes: Uint8Array): string {
  if (!bytes.length) return "";
  let num = 0n;
  for (const b of bytes) num = (num << 8n) + BigInt(b);
  let out = "";
  while (num > 0n) {
    out = B58_ALPHA[Number(num % 58n)] + out;
    num /= 58n;
  }
  for (const b of bytes) {
    if (b === 0) out = "1" + out;
    else break;
  }
  return out;
}

export function base58Decode(str: string): Uint8Array {
  const clean = str.trim();
  if (!clean) return new Uint8Array(0);
  let num = 0n;
  for (const ch of clean) {
    const idx = B58_ALPHA.indexOf(ch);
    if (idx === -1) throw new Error(`无效 Base58 字符: "${ch}"`);
    num = num * 58n + BigInt(idx);
  }
  const bytes: number[] = [];
  while (num > 0n) {
    bytes.unshift(Number(num & 255n));
    num >>= 8n;
  }
  for (const ch of clean) {
    if (ch === "1") bytes.unshift(0);
    else break;
  }
  return new Uint8Array(bytes);
}

// Ascii85 (Base85)
export function ascii85Encode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 4) {
    const chunk = bytes.slice(i, i + 4);
    const pad = 4 - chunk.length;
    const buf = new Uint8Array(4);
    buf.set(chunk);
    const val = ((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3]) >>> 0;
    if (val === 0 && pad === 0) {
      out += "z";
    } else {
      let v = val;
      const chars = new Array<string>(5);
      for (let j = 4; j >= 0; j -= 1) {
        chars[j] = String.fromCharCode((v % 85) + 33);
        v = Math.floor(v / 85);
      }
      out += chars.slice(0, 5 - pad).join("");
    }
  }
  return out;
}

export function ascii85Decode(str: string): Uint8Array {
  const s = str.trim().replace(/^<~/, "").replace(/~>$/, "").replace(/\s+/g, "");
  const out: number[] = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === "z") {
      out.push(0, 0, 0, 0);
      i += 1;
      continue;
    }
    const chunk = s.slice(i, i + 5);
    const pad = 5 - chunk.length;
    const full = chunk + "u".repeat(pad);
    let val = 0;
    for (let j = 0; j < 5; j += 1) {
      const code = full.charCodeAt(j) - 33;
      if (code < 0 || code > 84) throw new Error(`无效 Base85 字符: "${full[j]}"`);
      val = val * 85 + code;
    }
    if (val > 0xffffffff) throw new Error("Base85 数值溢出");
    const b = [(val >>> 24) & 255, (val >>> 16) & 255, (val >>> 8) & 255, val & 255];
    out.push(...b.slice(0, 4 - pad));
    i += 5;
  }
  return new Uint8Array(out);
}

// Hex
export function bytesToHex(bytes: Uint8Array, sep = "", upper = false): string {
  const arr: string[] = [];
  for (const b of bytes) {
    let h = b.toString(16).padStart(2, "0");
    if (upper) h = h.toUpperCase();
    arr.push(sep === "0x" ? "0x" + h : sep === "\\x" ? "\\x" + h : h);
  }
  if (sep === "0x") return arr.join(" ");
  if (sep === "\\x") return arr.join("");
  return arr.join(sep);
}

export function hexToBytes(str: string): Uint8Array {
  const clean = str.replace(/0x|\\x|[\s:,-]/gi, "");
  if (!clean) return new Uint8Array(0);
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error("十六进制格式无效：长度须为偶数且仅包含 0-9 / A-F");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < clean.length; i += 2) {
    out[i / 2] = parseInt(clean.slice(i, i + 2), 16);
  }
  return out;
}

// Binary
export function bytesToBinary(bytes: Uint8Array, spaced = true): string {
  return Array.from(bytes, (b) => b.toString(2).padStart(8, "0")).join(spaced ? " " : "");
}

export function binaryToBytes(str: string): Uint8Array {
  const clean = str.replace(/\s+/g, "");
  if (!clean) return new Uint8Array(0);
  if (!/^[01]+$/.test(clean) || clean.length % 8 !== 0) {
    throw new Error("二进制格式无效：仅允许 0/1 且总位数需为 8 的倍数");
  }
  const out = new Uint8Array(clean.length / 8);
  for (let i = 0; i < clean.length; i += 8) {
    out[i / 8] = parseInt(clean.slice(i, i + 8), 2);
  }
  return out;
}

// Adler-32（轻量补充校验和）
export function adler32Hex(bytes: Uint8Array): string {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return (((b << 16) | a) >>> 0).toString(16).padStart(8, "0");
}

// HTML Entities
const HTML_NAMED_ENC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const HTML_NAMED_DEC: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00A0",
  copy: "©",
  reg: "®",
  trade: "™",
  euro: "€",
  pound: "£",
  yen: "¥",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  bull: "•",
  times: "×",
  divide: "÷",
  plusmn: "±",
};

export function htmlEncode(str: string, mode: "named" | "dec" | "hex" = "named"): string {
  if (mode === "named") {
    return str.replace(/[&<>"']/g, (ch) => HTML_NAMED_ENC[ch] ?? ch);
  }
  let out = "";
  for (const ch of str) {
    const cp = ch.codePointAt(0) ?? 0;
    if (mode === "dec") {
      out += cp > 127 || HTML_NAMED_ENC[ch] ? `&#${cp};` : ch;
    } else {
      out += cp > 127 || HTML_NAMED_ENC[ch] ? `&#x${cp.toString(16).toUpperCase()};` : ch;
    }
  }
  return out;
}

export function htmlDecode(str: string): string {
  return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const cp = parseInt(body.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    if (body.startsWith("#")) {
      const cp = parseInt(body.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    return HTML_NAMED_DEC[body.toLowerCase()] ?? m;
  });
}

// Unicode
export function unicodeEncode(
  str: string,
  style: "js" | "es6" | "uplus" | "utf8hex" = "js",
  onlyNonAscii = true
): string {
  if (style === "utf8hex") return bytesToHex(te.encode(str), " ", true);
  let out = "";
  for (const ch of str) {
    const cp = ch.codePointAt(0) ?? 0;
    if (onlyNonAscii && cp < 128 && style !== "uplus") {
      out += ch;
      continue;
    }
    if (style === "js") {
      if (cp > 0xffff) {
        for (let i = 0; i < ch.length; i += 1) {
          out += "\\u" + ch.charCodeAt(i).toString(16).padStart(4, "0");
        }
      } else {
        out += "\\u" + cp.toString(16).padStart(4, "0");
      }
    } else if (style === "es6") {
      out += `\\u{${cp.toString(16).toUpperCase()}}`;
    } else {
      out += (out ? " " : "") + "U+" + cp.toString(16).toUpperCase().padStart(4, "0");
    }
  }
  return out;
}

export function unicodeDecode(
  str: string,
  style: "js" | "es6" | "uplus" | "utf8hex" = "js"
): string {
  if (style === "utf8hex") return td.decode(hexToBytes(str));
  if (/U\+[0-9a-fA-F]{4,6}/.test(str) && !/\\u/.test(str)) {
    return str.replace(/U\+([0-9a-fA-F]{4,6})/g, (_, h: string) =>
      String.fromCodePoint(parseInt(h, 16))
    );
  }
  return str
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, h: string) =>
      String.fromCodePoint(parseInt(h, 16))
    )
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) =>
      String.fromCharCode(parseInt(h, 16))
    );
}

// Punycode (RFC 3492)
export const punycode = (() => {
  const base = 36;
  const tMin = 1;
  const tMax = 26;
  const skew = 38;
  const damp = 700;
  const initialBias = 72;
  const initialN = 128;

  const adapt = (delta: number, numPoints: number, firstTime: boolean): number => {
    let d = firstTime ? Math.floor(delta / damp) : delta >> 1;
    d += Math.floor(d / numPoints);
    let k = 0;
    while (d > ((base - tMin) * tMax) >> 1) {
      d = Math.floor(d / (base - tMin));
      k += base;
    }
    return k + Math.floor(((base - tMin + 1) * d) / (d + skew));
  };
  const digitToBasic = (d: number): number => d + 22 + 75 * (d < 26 ? 1 : 0);
  const basicToDigit = (cp: number): number =>
    cp - 48 < 10 ? cp - 22 : cp - 65 < 26 ? cp - 65 : cp - 97 < 26 ? cp - 97 : base;

  function encodeLabel(input: string): string {
    const cps = Array.from(input, (c) => c.codePointAt(0) ?? 0);
    if (cps.every((cp) => cp < 128)) return input;
    const output: string[] = [];
    let n = initialN;
    let delta = 0;
    let bias = initialBias;
    for (const cp of cps) if (cp < 128) output.push(String.fromCharCode(cp));
    let h = output.length;
    const b = h;
    if (b > 0) output.push("-");
    while (h < cps.length) {
      let m = Infinity;
      for (const cp of cps) if (cp >= n && cp < m) m = cp;
      delta += (m - n) * (h + 1);
      n = m;
      for (const cp of cps) {
        if (cp < n) delta += 1;
        if (cp === n) {
          let q = delta;
          for (let k = base; ; k += base) {
            const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
            if (q < t) break;
            output.push(String.fromCharCode(digitToBasic(t + ((q - t) % (base - t)))));
            q = Math.floor((q - t) / (base - t));
          }
          output.push(String.fromCharCode(digitToBasic(q)));
          bias = adapt(delta, h + 1, h === b);
          delta = 0;
          h += 1;
        }
      }
      delta += 1;
      n += 1;
    }
    return "xn--" + output.join("");
  }

  function decodeLabel(input: string): string {
    if (!input.toLowerCase().startsWith("xn--")) return input;
    const body = input.slice(4);
    const output: number[] = [];
    let n = initialN;
    let i = 0;
    let bias = initialBias;
    let basic = body.lastIndexOf("-");
    if (basic < 0) basic = 0;
    for (let j = 0; j < basic; j += 1) output.push(body.charCodeAt(j));
    for (let idx = basic > 0 ? basic + 1 : 0; idx < body.length; ) {
      const oldi = i;
      for (let w = 1, k = base; ; k += base) {
        if (idx >= body.length) throw new Error("Punycode 格式不完整");
        const digit = basicToDigit(body.charCodeAt(idx++));
        if (digit >= base) throw new Error("Punycode 包含非法字符");
        i += digit * w;
        const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
        if (digit < t) break;
        w *= base - t;
      }
      const outLen = output.length + 1;
      bias = adapt(i - oldi, outLen, oldi === 0);
      n += Math.floor(i / outLen);
      i %= outLen;
      output.splice(i++, 0, n);
    }
    return String.fromCodePoint(...output);
  }

  return {
    toASCII: (domain: string): string =>
      domain
        .trim()
        .split(/([.@/:\s])/)
        .map((p) => (/[.@/:\s]/.test(p) || !p ? p : encodeLabel(p)))
        .join(""),
    toUnicode: (domain: string): string =>
      domain
        .trim()
        .split(/([.@/:\s])/)
        .map((p) => (/[.@/:\s]/.test(p) || !p ? p : decodeLabel(p)))
        .join(""),
  };
})();

// Quoted-Printable (RFC 2045)
export function qpEncode(str: string): string {
  const bytes = te.encode(str);
  let out = "";
  let lineLen = 0;
  for (const b of bytes) {
    let token: string;
    if ((b >= 33 && b <= 60) || (b >= 62 && b <= 126) || b === 32 || b === 9) {
      token = String.fromCharCode(b);
    } else if (b === 10) {
      out += "\n";
      lineLen = 0;
      continue;
    } else {
      token = "=" + b.toString(16).toUpperCase().padStart(2, "0");
    }
    if (lineLen + token.length > 75) {
      out += "=\n";
      lineLen = 0;
    }
    out += token;
    lineLen += token.length;
  }
  return out;
}

export function qpDecode(str: string): string {
  const cleaned = str.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    if (cleaned[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(cleaned.charCodeAt(i) & 255);
    }
  }
  return td.decode(new Uint8Array(bytes));
}

// BigInt 任意进制（2~36 + 62）
const B62_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
export function parseBigIntBase(str: string, radix: number): bigint | null {
  let s = str.trim().replace(/_/g, "");
  if (!s) return null;
  let neg = false;
  if (s.startsWith("-")) {
    neg = true;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  if (radix === 16 && s.toLowerCase().startsWith("0x")) s = s.slice(2);
  if (radix === 2 && s.toLowerCase().startsWith("0b")) s = s.slice(2);
  if (radix === 8 && s.toLowerCase().startsWith("0o")) s = s.slice(2);
  if (!s) return null;
  const chars = radix === 62 ? B62_CHARS : B62_CHARS.slice(0, radix);
  const norm = radix <= 36 ? s.toUpperCase() : s;
  let val = 0n;
  const base = BigInt(radix);
  for (const ch of norm) {
    const idx = chars.indexOf(ch);
    if (idx === -1) throw new Error(`"${ch}" 不是有效的 ${radix} 进制字符`);
    val = val * base + BigInt(idx);
  }
  return neg ? -val : val;
}

export function formatBigIntBase(val: bigint | null, radix: number): string {
  if (val === null) return "";
  if (val === 0n) return "0";
  const neg = val < 0n;
  let n = neg ? -val : val;
  const base = BigInt(radix);
  const chars = radix === 62 ? B62_CHARS : B62_CHARS.slice(0, radix);
  let out = "";
  while (n > 0n) {
    out = chars[Number(n % base)] + out;
    n /= base;
  }
  return (neg ? "-" : "") + out;
}

// Classic Ciphers
export function caesarCipher(str: string, shift: number): string {
  const s = ((shift % 26) + 26) % 26;
  return str.replace(/[a-zA-Z]/g, (ch) => {
    const base = ch <= "Z" ? 65 : 97;
    return String.fromCharCode(((ch.charCodeAt(0) - base + s) % 26) + base);
  });
}

export function rot47Cipher(str: string): string {
  return Array.from(str, (ch) => {
    const c = ch.charCodeAt(0);
    return c >= 33 && c <= 126 ? String.fromCharCode(33 + ((c - 33 + 47) % 94)) : ch;
  }).join("");
}

export function atbashCipher(str: string): string {
  return str.replace(/[a-zA-Z]/g, (ch) => {
    const base = ch <= "Z" ? 65 : 97;
    return String.fromCharCode(base + (25 - (ch.charCodeAt(0) - base)));
  });
}

// Morse Code
const MORSE_MAP: Record<string, string> = {
  A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.", H: "....", I: "..", J: ".---",
  K: "-.-", L: ".-..", M: "--", N: "-.", O: "---", P: ".--.", Q: "--.-", R: ".-.", S: "...", T: "-",
  U: "..-", V: "...-", W: ".--", X: "-..-", Y: "-.--", Z: "--..",
  0: "-----", 1: ".----", 2: "..---", 3: "...--", 4: "....-", 5: ".....",
  6: "-....", 7: "--...", 8: "---..", 9: "----.",
  ".": ".-.-.-", ",": "--..--", "?": "..--..", "'": ".----.", "!": "-.-.--",
  "/": "-..-.", "(": "-.--.", ")": "-.--.-", "&": ".-...", ":": "---...", ";": "-.-.-.",
  "=": "-...-", "+": ".-.-.", "-": "-....-", "_": "..--.-", '"': ".-..-.", "$": "...-..-", "@": ".--.-.",
};
const MORSE_REV: Record<string, string> = Object.fromEntries(
  Object.entries(MORSE_MAP).map(([k, v]) => [v, k])
);

export function morseEncode(str: string): string {
  return str
    .toUpperCase()
    .trim()
    .split(/\s+/)
    .map((w) => Array.from(w).map((ch) => MORSE_MAP[ch] ?? "?").join(" "))
    .join(" / ");
}

export function morseDecode(str: string): string {
  return str
    .trim()
    .split(/\s*\/\s*|\s{3,}/)
    .map((w) =>
      w
        .trim()
        .split(/\s+/)
        .map((tok) => MORSE_REV[tok] ?? (tok ? "?" : ""))
        .join("")
    )
    .join(" ");
}

// 浏览器独立预览回退（宿主内由 lukit.codec.* 原生 Rust flate2 执行）
export async function browserCompressBytes(
  bytes: Uint8Array,
  format: CompressionFormat
): Promise<Uint8Array> {
  if (typeof CompressionStream === "undefined") {
    throw new Error("当前预览环境不支持 CompressionStream，请在 Lukit 宿主中运行以使用原生压缩");
  }
  const cs = new CompressionStream(format);
  const writer = cs.writable.getWriter();
  await writer.write(new Uint8Array(bytes));
  await writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export async function browserDecompressBytes(
  bytes: Uint8Array,
  format: CompressionFormat
): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前预览环境不支持 DecompressionStream，请在 Lukit 宿主中运行以使用原生解压");
  }
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  await writer.write(new Uint8Array(bytes));
  await writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export interface DetectedFormat {
  id: string;
  dir: "encode" | "decode";
  label: string;
}

export function detectFormat(text: string): DetectedFormat | null {
  const t = (text || "").trim();
  if (t.length < 4) return null;
  if (/^eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*$/.test(t)) {
    return { id: "jwt", dir: "decode", label: "JWT 令牌（Header.Payload.Signature）" };
  }
  if (/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,/i.test(t)) {
    return { id: "datauri", dir: "decode", label: "Data URI Base64 资源" };
  }
  if (/\bxn--[a-z0-9-]+/i.test(t)) {
    return { id: "punycode", dir: "decode", label: "Punycode 国际化域名 (xn--)" };
  }
  if (/(%[0-9A-Fa-f]{2}){2,}/.test(t)) {
    return { id: "url", dir: "decode", label: "URL Percent 编码字符串" };
  }
  if (/(\\u[0-9a-fA-F]{4}|\\u\{[0-9a-fA-F]{2,6}\}){2,}/.test(t)) {
    return { id: "unicode", dir: "decode", label: "Unicode 转义序列 (\\uXXXX)" };
  }
  if (/&(lt|gt|amp|quot|#\d+|#x[0-9a-f]+);/i.test(t)) {
    return { id: "html", dir: "decode", label: "HTML 实体编码" };
  }
  if (/^[.\-\s/]{6,}$/.test(t) && /[.-]/.test(t)) {
    return { id: "morse", dir: "decode", label: "摩斯电码序列" };
  }
  if (/^([01]{8}\s*){2,}$/.test(t)) {
    return { id: "binary", dir: "decode", label: "8 位二进制字节流" };
  }
  if (/^((0x|\\x)?[0-9a-fA-F]{2}[\s:,-]?){4,}$/.test(t) && !/^[a-zA-Z]+$/.test(t)) {
    return { id: "hex", dir: "decode", label: "Hex 十六进制字节流" };
  }
  if (
    t.length >= 12 &&
    t.length % 4 === 0 &&
    /^[A-Za-z0-9+/=_-]+$/.test(t) &&
    /[+/=_-]/.test(t)
  ) {
    try {
      const decoded = td.decode(base64ToBytes(t));
      if (decoded && !/\uFFFD/.test(decoded)) {
        return { id: "base64", dir: "decode", label: "Base64 编码内容" };
      }
    } catch {
      // ignore
    }
  }
  return null;
}
