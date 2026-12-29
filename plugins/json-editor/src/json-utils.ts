export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonArray | JsonObject;
export type JsonArray = JsonValue[];
export interface JsonObject {
  [key: string]: JsonValue;
}

export type IndentValue = 2 | 4 | "\t";

export interface EditorSettings {
  indent: IndentValue;
  wordWrap: boolean;
  autoSortOnFormat: boolean;
}

export interface ParseErrorInfo {
  line: number;
  column: number;
  index: number;
  message: string;
}

export interface JSON5ParseResult {
  value: JsonValue;
  features: string[];
}

export type JSONPathResult =
  | { ok: true; value: JsonValue }
  | { ok: false; error?: string };

type PathToken =
  | { type: "key"; value: string }
  | { type: "index"; value: number }
  | { type: "wildcard" };

export const SETTINGS_STORAGE_KEY = "lukit_json_editor_settings_v1";

export const DEFAULT_SETTINGS: EditorSettings = {
  indent: 4,
  wordWrap: false,
  autoSortOnFormat: false,
};

export class JsonSyntaxError extends Error {
  readonly line: number;
  readonly column: number;
  readonly index: number;

  constructor(message: string, loc: { line: number; column: number; index: number }) {
    super(message);
    this.name = "JsonSyntaxError";
    this.line = loc.line;
    this.column = loc.column;
    this.index = loc.index;
  }
}

export function isJsonObject(value: JsonValue): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function normalizeSettings(raw: unknown): EditorSettings {
  if (!isRecord(raw)) return { ...DEFAULT_SETTINGS };
  const rawIndent = raw.indent;
  const indent: IndentValue =
    rawIndent === 2 || rawIndent === 4 || rawIndent === "\t" ? rawIndent : 4;
  return {
    indent,
    wordWrap: Boolean(raw.wordWrap),
    autoSortOnFormat: Boolean(raw.autoSortOnFormat),
  };
}

export function indentLabel(indentVal: IndentValue): string {
  return indentVal === "\t" ? "Tab" : `${indentVal} 格`;
}

export function toChildPath(parentPath: string, key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)
    ? `${parentPath}.${key}`
    : `${parentPath}["${key}"]`;
}

/* ------------------------------------------------------------
 * 1. Self-Contained JSON5 Parser (RFC 8259 + Full JSON5)
 * ------------------------------------------------------------ */
export function parseJSON5(source: string): JSON5ParseResult {
  let i = 0;
  const len = source.length;
  const features = new Set<string>();

  function locAt(pos: number): { line: number; column: number; index: number } {
    let line = 1;
    let col = 1;
    for (let k = 0; k < pos && k < len; k++) {
      if (source[k] === "\n") {
        line++;
        col = 1;
      } else {
        col++;
      }
    }
    return { line, column: col, index: pos };
  }

  function fail(msg: string, pos = i): never {
    throw new JsonSyntaxError(msg, locAt(pos));
  }

  function isWhitespace(ch: string): boolean {
    return (
      ch === " " ||
      ch === "\t" ||
      ch === "\r" ||
      ch === "\n" ||
      ch === "\v" ||
      ch === "\f" ||
      ch === "\u00A0" ||
      ch === "\uFEFF"
    );
  }

  function isIdentStart(ch: string | undefined): boolean {
    return Boolean(ch && (/[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) > 127));
  }

  function isIdentPart(ch: string | undefined): boolean {
    return Boolean(ch && (/[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) > 127));
  }

  function skipSpaceAndComments(): void {
    while (i < len) {
      const ch = source[i];
      if (isWhitespace(ch)) {
        i++;
        continue;
      }
      if (ch === "/" && source[i + 1] === "/") {
        features.add("单行注释");
        i += 2;
        while (i < len && source[i] !== "\n" && source[i] !== "\r") i++;
        continue;
      }
      if (ch === "/" && source[i + 1] === "*") {
        features.add("块级注释");
        const start = i;
        i += 2;
        let closed = false;
        while (i < len) {
          if (source[i] === "*" && source[i + 1] === "/") {
            i += 2;
            closed = true;
            break;
          }
          i++;
        }
        if (!closed) fail("多行注释 /* 未正确闭合", start);
        continue;
      }
      break;
    }
  }

  function parseString(): string {
    const quote = source[i];
    const start = i;
    if (quote === "'") features.add("单引号字符串");
    i++;
    let out = "";
    while (i < len) {
      const ch = source[i];
      if (ch === quote) {
        i++;
        return out;
      }
      if (ch === "\\") {
        i++;
        if (i >= len) fail("字符串转义未结束", start);
        const esc = source[i++];
        switch (esc) {
          case '"': out += '"'; break;
          case "'": out += "'"; break;
          case "\\": out += "\\"; break;
          case "/": out += "/"; break;
          case "b": out += "\b"; break;
          case "f": out += "\f"; break;
          case "n": out += "\n"; break;
          case "r": out += "\r"; break;
          case "t": out += "\t"; break;
          case "v": out += "\v"; break;
          case "0": out += "\0"; break;
          case "\n": features.add("多行字符串"); break;
          case "\r":
            features.add("多行字符串");
            if (source[i] === "\n") i++;
            break;
          case "x": {
            features.add("十六进制转义");
            const hex = source.slice(i, i + 2);
            if (!/^[0-9a-fA-F]{2}$/.test(hex)) fail("无效的 \\x 转义序列", i - 2);
            out += String.fromCharCode(parseInt(hex, 16));
            i += 2;
            break;
          }
          case "u": {
            const hex = source.slice(i, i + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("无效的 \\u Unicode 转义", i - 2);
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
            break;
          }
          default:
            out += esc;
        }
      } else if (ch === "\n" || ch === "\r") {
        fail("字符串中存在未转义的换行符", i);
      } else {
        out += ch;
        i++;
      }
    }
    fail(`字符串未闭合，缺少结束引号 ${quote}`, start);
  }

  function parseIdentifier(): string {
    const start = i;
    if (!isIdentStart(source[i])) fail("期望属性名（键）", i);
    i++;
    while (i < len && isIdentPart(source[i])) i++;
    features.add("无引号键名");
    return source.slice(start, i);
  }

  function parseNumber(): number {
    const start = i;
    let sign = 1;
    if (source[i] === "+") {
      features.add("正号数值");
      i++;
    } else if (source[i] === "-") {
      sign = -1;
      i++;
    }

    if (source.startsWith("Infinity", i)) {
      features.add("特殊数值");
      i += 8;
      return sign * Infinity;
    }
    if (source.startsWith("NaN", i)) {
      features.add("特殊数值");
      i += 3;
      return NaN;
    }

    if (source[i] === "0" && (source[i + 1] === "x" || source[i + 1] === "X")) {
      features.add("十六进制数");
      i += 2;
      const hexStart = i;
      while (i < len && /[0-9a-fA-F]/.test(source[i])) i++;
      if (i === hexStart) fail("无效的十六进制数值", start);
      return sign * parseInt(source.slice(hexStart, i), 16);
    }

    const numStart = i;
    let hasDigits = false;
    if (source[i] === ".") features.add("简写小数");
    while (i < len && /[0-9]/.test(source[i])) {
      i++;
      hasDigits = true;
    }
    if (source[i] === ".") {
      i++;
      const fracStart = i;
      while (i < len && /[0-9]/.test(source[i])) {
        i++;
        hasDigits = true;
      }
      if (i === fracStart && hasDigits) features.add("简写小数");
    }
    if (!hasDigits) fail("无效的数值字面量", start);

    if (source[i] === "e" || source[i] === "E") {
      i++;
      if (source[i] === "+" || source[i] === "-") i++;
      const expStart = i;
      while (i < len && /[0-9]/.test(source[i])) i++;
      if (i === expStart) fail("指数部分缺少数字", start);
    }

    const raw = source.slice(numStart, i);
    const val = Number(raw);
    if (Number.isNaN(val)) fail(`无法解析数值: ${raw}`, start);
    return sign * val;
  }

  function parseArray(): JsonArray {
    const arr: JsonArray = [];
    i++;
    skipSpaceAndComments();
    if (source[i] === "]") {
      i++;
      return arr;
    }
    while (i < len) {
      arr.push(parseValue());
      skipSpaceAndComments();
      if (source[i] === ",") {
        i++;
        skipSpaceAndComments();
        if (source[i] === "]") {
          features.add("尾随逗号");
          i++;
          return arr;
        }
      } else if (source[i] === "]") {
        i++;
        return arr;
      } else {
        fail('数组元素之间缺少逗号 "," 或缺少闭合 "]"');
      }
    }
    fail('数组未闭合，缺少 "]"');
  }

  function parseObject(): JsonObject {
    const obj: JsonObject = {};
    i++;
    skipSpaceAndComments();
    if (source[i] === "}") {
      i++;
      return obj;
    }
    while (i < len) {
      let key: string;
      if (source[i] === '"' || source[i] === "'") {
        key = parseString();
      } else if (isIdentStart(source[i])) {
        key = parseIdentifier();
      } else {
        fail("期望对象键名（双引号、单引号或标识符）");
      }
      skipSpaceAndComments();
      if (source[i] !== ":") fail(`键 "${key}" 后缺少冒号 ":"`);
      i++;
      obj[key] = parseValue();
      skipSpaceAndComments();
      if (source[i] === ",") {
        i++;
        skipSpaceAndComments();
        if (source[i] === "}") {
          features.add("尾随逗号");
          i++;
          return obj;
        }
      } else if (source[i] === "}") {
        i++;
        return obj;
      } else {
        fail('对象属性之间缺少逗号 "," 或缺少闭合 "}"');
      }
    }
    fail('对象未闭合，缺少 "}"');
  }

  function parseValue(): JsonValue {
    skipSpaceAndComments();
    if (i >= len) fail("意外到达输入末尾，期望 JSON 值");
    const ch = source[i];
    if (ch === "{") return parseObject();
    if (ch === "[") return parseArray();
    if (ch === '"' || ch === "'") return parseString();
    if (ch === "-" || ch === "+" || ch === "." || (ch >= "0" && ch <= "9")) return parseNumber();
    if (source.startsWith("true", i) && !isIdentPart(source[i + 4])) {
      i += 4;
      return true;
    }
    if (source.startsWith("false", i) && !isIdentPart(source[i + 5])) {
      i += 5;
      return false;
    }
    if (source.startsWith("null", i) && !isIdentPart(source[i + 4])) {
      i += 4;
      return null;
    }
    if (source.startsWith("Infinity", i) && !isIdentPart(source[i + 8])) return parseNumber();
    if (source.startsWith("NaN", i) && !isIdentPart(source[i + 3])) return parseNumber();
    fail(`无法识别的字符 "${ch}"`);
  }

  const value = parseValue();
  skipSpaceAndComments();
  if (i < len) {
    fail(`JSON 根结构后存在多余内容 "${source.slice(i, i + 12)}"`);
  }
  return { value, features: Array.from(features) };
}

/* ------------------------------------------------------------
 * 2. Java toString() Parser (Lombok / Record / IDEA / Commons / Map / List)
 * ------------------------------------------------------------ */
export function looksLikeJavaToString(text: string): boolean {
  const t = (text || "").trim();
  if (t.length < 3) return false;
  if (/^[A-Za-z_$][\w$.]*(?:@[0-9a-fA-F]+)?\s*\([\s\S]*=[\s\S]*\)$/.test(t)) return true;
  if (/^[A-Za-z_$][\w$.]*(?:@[0-9a-fA-F]+)?\s*\{[\s\S]*=[\s\S]*\}$/.test(t)) return true;
  if (/^[A-Za-z_$][\w$.]*@[0-9a-fA-F]+\[[\s\S]*=[\s\S]*\]$/.test(t)) return true;
  if (/^\{\s*[^\{\}\[\]:,"'=\s][^\{\}\[\]:,=]*=[\s\S]*\}$/.test(t)) return true;
  if (/^\[\s*[A-Za-z_$][\w$.]*(?:@[0-9a-fA-F]+)?\s*[\(\{][\s\S]*=[\s\S]*[\)\}][\s\S]*\]$/.test(t)) return true;
  if (/^\[\s*\{\s*[^\{\}\[\]:,"'=\s][^\{\}\[\]:,=]*=[\s\S]*\}\s*(?:,[\s\S]*)?\]$/.test(t)) return true;
  return false;
}

export function looksLikeJsonPayload(text: string): boolean {
  const t = text.trim();
  if (t.length < 2) return false;
  if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) return true;
  if ((t.startsWith("//") || t.startsWith("/*")) && (t.includes("{") || t.includes("["))) return true;
  if (t.startsWith('"{\\"') && t.endsWith('"')) return true;
  if (t.startsWith('"[') && t.endsWith('"') && t.includes('\\"')) return true;
  return false;
}

interface JavaClassHeader {
  fullLen: number;
  open: string;
  close: string;
}

export function parseJavaToString(source: string): JsonObject | JsonArray {
  const str = (source || "").trim();
  const len = str.length;
  let i = 0;

  function skipWs(): void {
    while (i < len && /\s/.test(str[i])) i++;
  }

  function matchClassHeader(): JavaClassHeader | null {
    const rest = str.slice(i);
    const m = rest.match(/^([A-Za-z_$][\w$.]*(?:@[0-9a-fA-F]+)?)\s*([(\[{])/);
    if (!m) return null;
    const open = m[2];
    if (open === "[" && !m[1].includes("@")) return null;
    return {
      fullLen: m[0].length,
      open,
      close: open === "(" ? ")" : open === "{" ? "}" : "]",
    };
  }

  function parseQuoted(quote: string): string {
    i++;
    let out = "";
    while (i < len) {
      const ch = str[i];
      if (ch === "\\" && i + 1 < len) {
        const next = str[i + 1];
        if (next === "n") out += "\n";
        else if (next === "r") out += "\r";
        else if (next === "t") out += "\t";
        else if (next === "\\" || next === "'" || next === '"') out += next;
        else out += "\\" + next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        i++;
        return out;
      }
      out += ch;
      i++;
    }
    return out;
  }

  function coerceScalar(raw: string): JsonPrimitive {
    const s = raw.trim();
    if (s === "") return "";
    if (s === "null") return null;
    if (s === "true") return true;
    if (s === "false") return false;
    if (/^-?0\d+$/.test(s)) return s;
    if (/^-?(?:0|[1-9]\d*)$/.test(s)) {
      const n = Number(s);
      if (Number.isSafeInteger(n) && String(n) === s) return n;
      return s;
    }
    if (/^-?(?:0|[1-9]\d*)\.\d+(?:[eE][+-]?\d+)?$/.test(s)) {
      const n = Number(s);
      if (Number.isFinite(n)) return n;
    }
    return s;
  }

  function parseKey(closeChar: string): string {
    skipWs();
    if (str[i] === '"' || str[i] === "'") {
      const q = parseQuoted(str[i]);
      skipWs();
      return q;
    }
    const start = i;
    while (i < len && str[i] !== "=" && str[i] !== closeChar && str[i] !== ",") {
      i++;
    }
    return str.slice(start, i).trim();
  }

  function parseObjectBody(closeChar: string): JsonObject {
    const obj: JsonObject = {};
    skipWs();
    if (str[i] === closeChar) {
      i++;
      return obj;
    }
    while (i < len) {
      skipWs();
      if (str[i] === closeChar) {
        i++;
        return obj;
      }
      const key = parseKey(closeChar);
      skipWs();
      if (str[i] !== "=") {
        throw new Error(`Java toString 缺少 '=' 分隔符（位置 ${i}）`);
      }
      i++;
      const val = parseValue(closeChar);
      if (key !== "") obj[key] = val;
      skipWs();
      if (str[i] === ",") {
        i++;
        continue;
      }
      if (str[i] === closeChar) {
        i++;
        return obj;
      }
      throw new Error(`Java toString 缺少 ',' 或 '${closeChar}'（位置 ${i}）`);
    }
    throw new Error(`Java toString 对象未闭合，缺少 '${closeChar}'`);
  }

  function parseArrayBody(): JsonArray {
    const arr: JsonArray = [];
    skipWs();
    if (str[i] === "]") {
      i++;
      return arr;
    }
    while (i < len) {
      skipWs();
      if (str[i] === "]") {
        i++;
        return arr;
      }
      arr.push(parseValue("]"));
      skipWs();
      if (str[i] === ",") {
        i++;
        continue;
      }
      if (str[i] === "]") {
        i++;
        return arr;
      }
      throw new Error(`Java toString 数组缺少 ',' 或 ']'（位置 ${i}）`);
    }
    throw new Error("Java toString 数组未闭合，缺少 ']'");
  }

  function looksLikeMapAtCurrent(): boolean {
    if (str[i] !== "{") return false;
    let j = i + 1;
    while (j < len && /\s/.test(str[j])) j++;
    if (str[j] === "}") return true;
    if (str[j] === '"' || str[j] === "'") {
      const q = str[j++];
      while (j < len && str[j] !== q) {
        if (str[j] === "\\") j += 2;
        else j++;
      }
      if (j < len) j++;
      while (j < len && /\s/.test(str[j])) j++;
      return str[j] === "=";
    }
    while (j < len && !/[{}\[\],=:]/.test(str[j])) j++;
    return str[j] === "=";
  }

  function parseValue(stopChar: string): JsonValue {
    skipWs();
    if (i >= len || str[i] === "," || str[i] === stopChar) return "";

    if (str[i] === '"' || str[i] === "'") {
      const save = i;
      const val = parseQuoted(str[i]);
      skipWs();
      if (i >= len || str[i] === "," || str[i] === stopChar) return val;
      i = save;
    }

    if (str[i] === "[") {
      i++;
      return parseArrayBody();
    }

    if (str[i] === "{") {
      if (looksLikeMapAtCurrent()) {
        i++;
        return parseObjectBody("}");
      }
      const start = i;
      let depth = 0;
      let inQ: string | null = null;
      while (i < len) {
        const ch = str[i];
        if (inQ) {
          if (ch === "\\") {
            i += 2;
            continue;
          }
          if (ch === inQ) inQ = null;
        } else if (ch === '"' || ch === "'") {
          inQ = ch;
        } else if (ch === "{") {
          depth++;
        } else if (ch === "}") {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
        i++;
      }
      const slice = str.slice(start, i);
      try {
        return parseJSON5(slice).value;
      } catch {
        return slice;
      }
    }

    const header = matchClassHeader();
    if (header) {
      const save = i;
      i += header.fullLen;
      try {
        return parseObjectBody(header.close);
      } catch {
        i = save;
      }
    }

    const start = i;
    let parenDepth = 0;
    let bracketDepth = 0;
    let braceDepth = 0;
    while (i < len) {
      const ch = str[i];
      if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
        if (ch === "," || ch === stopChar) break;
      }
      if (ch === "(") parenDepth++;
      else if (ch === ")" && parenDepth > 0) parenDepth--;
      else if (ch === "[") bracketDepth++;
      else if (ch === "]" && bracketDepth > 0) bracketDepth--;
      else if (ch === "{") braceDepth++;
      else if (ch === "}" && braceDepth > 0) braceDepth--;
      i++;
    }
    return coerceScalar(str.slice(start, i));
  }

  skipWs();
  if (len === 0) throw new Error("输入为空");
  const result = parseValue("");
  skipWs();
  if (i < len) {
    throw new Error(`解析完成后存在多余字符: ${str.slice(i, i + 16)}`);
  }
  if (result === null || typeof result !== "object") {
    throw new Error("未识别为有效的 Java toString 对象或集合");
  }
  return result;
}

/* ------------------------------------------------------------
 * 3. Transforms & JSONPath Helpers
 * ------------------------------------------------------------ */
export function sortKeysDeep(val: JsonValue): JsonValue {
  if (Array.isArray(val)) return val.map(sortKeysDeep);
  if (isJsonObject(val)) {
    const sorted: JsonObject = {};
    Object.keys(val)
      .sort((a, b) => a.localeCompare(b))
      .forEach((k) => {
        sorted[k] = sortKeysDeep(val[k]);
      });
    return sorted;
  }
  return val;
}

export function countKeys(val: JsonValue): number {
  let keys = 0;
  function walk(v: JsonValue): void {
    if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (isJsonObject(v)) {
      const ks = Object.keys(v);
      keys += ks.length;
      ks.forEach((k) => walk(v[k]));
    }
  }
  walk(val);
  return keys;
}

export function byteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

export function formatBytes(b: number): string {
  return b < 1024 ? `${b} B` : `${(b / 1024).toFixed(2)} KB`;
}

export function encodeUnicodeNonAscii(str: string): string {
  return str.replace(/[\u0080-\uFFFF]/g, (ch) =>
    `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`
  );
}

export function decodeUnicodeEscapes(str: string): string {
  return str.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  );
}

export function evaluateJSONPath(root: JsonValue, pathExpr: string): JSONPathResult {
  const raw = (pathExpr || "").trim();
  if (!raw) return { ok: false };
  let expr = raw;
  if (expr === "$") return { ok: true, value: root };
  if (!expr.startsWith("$")) {
    expr = expr.startsWith(".") || expr.startsWith("[") ? `$${expr}` : `$.${expr}`;
  }

  const tokens: PathToken[] = [];
  const re = /\.([A-Za-z0-9_$\u4e00-\u9fa5\-]+)|\[(\*|\d+)\]|\[['"]([^'"]+)['"]\]/g;
  let match: RegExpExecArray | null;
  let lastIndex = 1;
  while ((match = re.exec(expr)) !== null) {
    if (match.index !== lastIndex) return { ok: false, error: "路径语法无效" };
    lastIndex = re.lastIndex;
    if (match[1] !== undefined) tokens.push({ type: "key", value: match[1] });
    else if (match[2] === "*") tokens.push({ type: "wildcard" });
    else if (match[2] !== undefined) tokens.push({ type: "index", value: Number(match[2]) });
    else if (match[3] !== undefined) tokens.push({ type: "key", value: match[3] });
  }
  if (lastIndex !== expr.length || tokens.length === 0) {
    return { ok: false, error: "路径未完整匹配" };
  }

  function step(cur: JsonValue, idx: number): JSONPathResult {
    if (idx >= tokens.length) return { ok: true, value: cur };
    const tok = tokens[idx];
    if (cur === null || typeof cur !== "object") {
      return { ok: false };
    }
    if (tok.type === "wildcard") {
      if (!Array.isArray(cur)) return { ok: false };
      const results: JsonArray = [];
      for (const item of cur) {
        const r = step(item, idx + 1);
        if (r.ok) results.push(r.value);
      }
      return results.length > 0 ? { ok: true, value: results } : { ok: false };
    }
    if (tok.type === "index") {
      if (!Array.isArray(cur) || tok.value < 0 || tok.value >= cur.length) return { ok: false };
      return step(cur[tok.value], idx + 1);
    }
    if (Array.isArray(cur)) {
      if (/^\d+$/.test(tok.value)) {
        const n = Number(tok.value);
        if (n >= 0 && n < cur.length) return step(cur[n], idx + 1);
      }
      return { ok: false };
    }
    if (!Object.prototype.hasOwnProperty.call(cur, tok.value)) return { ok: false };
    return step(cur[tok.value], idx + 1);
  }

  const res = step(root, 0);
  if (!res.ok) return { ok: false, error: `未找到节点: ${raw}` };
  return res;
}
