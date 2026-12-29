export type PrecisionMode = "auto" | "2" | "4" | "full";
export type FeatureCode = "calculator" | "sum" | "avg";

export type Token =
  | { type: "NUM"; value: number }
  | { type: "ID"; value: string }
  | { type: "OP"; value: string };

export type EvalResult =
  | { ok: true; value: number; empty?: false }
  | { ok: false; empty: true }
  | { ok: false; empty?: false; error: string };

export interface CalcSettings {
  precision: PrecisionMode;
  useGrouping: boolean;
  copyWithGrouping: boolean;
  maxHistory: number;
  expireDays: number;
}

export interface StoredHistoryItem {
  expr: string;
  updatedAt: number;
}

const VALID_PRECISIONS = new Set<string>(["auto", "2", "4", "full"]);
const VALID_MAX_HISTORY = new Set<number>([20, 50, 100, 200]);
const VALID_EXPIRE_DAYS = new Set<number>([1, 3, 7, 30]);

type MathFn = (...args: number[]) => number;

const MATH_CONSTS: Readonly<Record<string, number>> = {
  pi: Math.PI,
  PI: Math.PI,
  e: Math.E,
  E: Math.E,
};

const MATH_FUNCS: Readonly<Record<string, MathFn>> = {
  sqrt: (...args) => Math.sqrt(args[0]),
  abs: (...args) => Math.abs(args[0]),
  round: (...args) => {
    const f = Math.pow(10, args[1] ?? 0);
    return Math.round(args[0] * f) / f;
  },
  floor: (...args) => Math.floor(args[0]),
  ceil: (...args) => Math.ceil(args[0]),
  pow: (...args) => Math.pow(args[0], args[1]),
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
  sin: (...args) => Math.sin(args[0]),
  cos: (...args) => Math.cos(args[0]),
  tan: (...args) => Math.tan(args[0]),
  log: (...args) => Math.log(args[0]),
  ln: (...args) => Math.log(args[0]),
  log10: (...args) => Math.log10(args[0]),
  log2: (...args) => Math.log2(args[0]),
};

export function isPrecisionMode(value: unknown): value is PrecisionMode {
  return typeof value === "string" && VALID_PRECISIONS.has(value);
}

export function isValidMaxHistory(value: number): boolean {
  return VALID_MAX_HISTORY.has(value);
}

export function isValidExpireDays(value: number): boolean {
  return VALID_EXPIRE_DAYS.has(value);
}

export function normalizeExpr(raw: string): string {
  return String(raw || "")
    .replace(/[（【]/g, "(")
    .replace(/[）】]/g, ")")
    .replace(/[×·✕]/g, "*")
    .replace(/[÷]/g, "/")
    .replace(/[＋]/g, "+")
    .replace(/[－—–]/g, "-")
    .replace(/[，]/g, ",")
    .trim();
}

export function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = "";
      let dotCount = 0;
      while (i < expr.length && /[0-9._]/.test(expr[i])) {
        if (expr[i] === ".") dotCount += 1;
        if (expr[i] !== "_") numStr += expr[i];
        i += 1;
      }
      if (dotCount > 1 || numStr === ".") throw new Error("数字格式有误");
      tokens.push({ type: "NUM", value: Number.parseFloat(numStr) });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let id = "";
      while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i])) {
        id += expr[i];
        i += 1;
      }
      tokens.push({ type: "ID", value: id });
      continue;
    }
    if ("+-*/^%(),".includes(ch)) {
      tokens.push({ type: "OP", value: ch });
      i += 1;
      continue;
    }
    throw new Error(`无法识别 "${ch}"`);
  }
  return tokens;
}

export function cleanFloat(value: number): number {
  return Math.abs(value) < 1e-14 ? 0 : Number.parseFloat(value.toPrecision(12));
}

export function evaluateSingle(rawCode: string): EvalResult {
  const code = normalizeExpr(rawCode);
  if (!code) return { empty: true, ok: false };
  try {
    const tokens = tokenize(code);
    if (tokens.length === 0) return { empty: true, ok: false };
    let pos = 0;
    const peek = (): Token | undefined => tokens[pos];
    const consume = (): Token => tokens[pos++];

    function parseAddSub(): number {
      let left = parseMulDiv();
      while (true) {
        const tok = peek();
        if (!tok || tok.type !== "OP" || (tok.value !== "+" && tok.value !== "-")) {
          break;
        }
        consume();
        const right = parseMulDiv();
        left = tok.value === "+" ? left + right : left - right;
      }
      return left;
    }

    function parseMulDiv(): number {
      let left = parsePower();
      while (true) {
        const tok = peek();
        if (!tok || tok.type !== "OP" || (tok.value !== "*" && tok.value !== "/")) {
          break;
        }
        consume();
        const right = parsePower();
        if (tok.value === "/") {
          if (right === 0) throw new Error("除数不能为 0");
          left /= right;
        } else {
          left *= right;
        }
      }
      return left;
    }

    function parsePower(): number {
      let base = parseUnary();
      const tok = peek();
      if (tok && tok.type === "OP" && tok.value === "^") {
        consume();
        const exp = parsePower();
        base = Math.pow(base, exp);
      }
      return base;
    }

    function parseUnary(): number {
      const tok = peek();
      if (tok && tok.type === "OP" && (tok.value === "+" || tok.value === "-")) {
        consume();
        const val = parseUnary();
        return tok.value === "-" ? -val : val;
      }
      return parsePostfix();
    }

    function parsePostfix(): number {
      let val = parsePrimary();
      while (true) {
        const tok = peek();
        if (!tok || tok.type !== "OP" || tok.value !== "%") break;
        consume();
        val /= 100;
      }
      return val;
    }

    function parsePrimary(): number {
      const tok = peek();
      if (!tok) throw new Error("算式未完成");
      if (tok.type === "NUM") {
        consume();
        return tok.value;
      }
      if (tok.type === "ID") {
        consume();
        const name = tok.value;
        const next = peek();
        if (next && next.type === "OP" && next.value === "(") {
          consume();
          const args: number[] = [];
          const maybeClose = peek();
          if (!(maybeClose && maybeClose.type === "OP" && maybeClose.value === ")")) {
            args.push(parseAddSub());
            while (true) {
              const sep = peek();
              if (!sep || sep.type !== "OP" || sep.value !== ",") break;
              consume();
              args.push(parseAddSub());
            }
          }
          const close = peek();
          if (!close || close.type !== "OP" || close.value !== ")") {
            throw new Error("缺少右括号");
          }
          consume();
          const fn = MATH_FUNCS[name.toLowerCase()];
          if (!fn) throw new Error(`未知函数 ${name}()`);
          if (args.length === 0) throw new Error(`${name}() 缺少参数`);
          return fn(...args);
        }
        if (Object.prototype.hasOwnProperty.call(MATH_CONSTS, name)) {
          return MATH_CONSTS[name];
        }
        throw new Error(`无法识别 "${name}"`);
      }
      if (tok.type === "OP" && tok.value === "(") {
        consume();
        const val = parseAddSub();
        const close = peek();
        if (!close || close.type !== "OP" || close.value !== ")") {
          throw new Error("缺少右括号");
        }
        consume();
        return val;
      }
      throw new Error(`语法错误 "${String(tok.value)}"`);
    }

    const rawVal = parseAddSub();
    const trailing = tokens[pos];
    if (trailing) throw new Error(`多余符号 "${String(trailing.value)}"`);
    if (!Number.isFinite(rawVal)) throw new Error("结果超出范围");
    return { ok: true, value: cleanFloat(rawVal) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function isMathExpression(input: string): boolean {
  const code = normalizeExpr(input);
  if (!code || code.length < 2) return false;
  const hasOpOrFunc =
    /[+\-*/^%()]/.test(code) ||
    /\b(sqrt|sin|cos|tan|log|log10|log2|ln|abs|pow|round|floor|ceil|min|max)\s*\(/i.test(code);
  const hasDigitOrConst = /\d/.test(code) || /\b(pi|e)\b/i.test(code);
  if (!hasOpOrFunc || !hasDigitOrConst) return false;
  if (!/^[0-9a-zA-Z_+\-*/^%().,\s]+$/.test(code)) return false;
  return evaluateSingle(code).ok;
}

/** 解析由换行符、制表符、空格、逗号或分号分隔的数字串（兼容 Excel 千分位数字） */
export function extractDelimitedNumbers(raw: string): number[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const hasLineOrTab = /[\r\n\t]/.test(trimmed);
  const parts = hasLineOrTab
    ? trimmed.split(/[\r\n\t;；、\s]+/).filter(Boolean)
    : trimmed.split(/[,，;；、\s]+/).filter(Boolean);
  const nums: number[] = [];
  for (const part of parts) {
    const clean = hasLineOrTab ? part.replace(/,/g, "") : part;
    if (/^[+-]?\d+(?:\.\d+)?$/.test(clean)) {
      const value = Number.parseFloat(clean);
      if (Number.isFinite(value)) nums.push(value);
    } else {
      return [];
    }
  }
  return nums;
}

/** 将分隔数字串直接转换为真实可编辑的求和 / 求平均值算式 */
export function buildAggregateExpression(raw: string, featureCode: FeatureCode): string {
  const nums = extractDelimitedNumbers(raw);
  if (nums.length < 2) return "";
  const sumExpr = nums
    .map((n, idx) => {
      const s = String(n);
      if (idx === 0) return s;
      return n < 0 ? ` - ${String(Math.abs(n))}` : ` + ${s}`;
    })
    .join("");
  if (featureCode === "avg") {
    return `(${sumExpr}) / ${nums.length}`;
  }
  return sumExpr;
}

export function formatNumber(
  num: number,
  precision: PrecisionMode,
  useGrouping: boolean
): string {
  if (!Number.isFinite(num)) return "NaN";
  if (precision === "full") {
    return useGrouping
      ? num.toLocaleString("en-US", { maximumFractionDigits: 12 })
      : String(num);
  }
  if (precision === "auto") {
    return num.toLocaleString("en-US", {
      useGrouping,
      maximumFractionDigits: 6,
    });
  }
  const digits = Number.parseInt(precision, 10);
  return num.toLocaleString("en-US", {
    useGrouping,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/** 将原始输入解析为有效算式（求和/平均值入口或粘贴多行/制表符数字串时自动转算式） */
export function resolveInputExpression(
  raw: string,
  featureCode: FeatureCode
): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (featureCode === "sum" || featureCode === "avg") {
    const agg = buildAggregateExpression(trimmed, featureCode);
    if (agg) return agg;
  }
  if (/[\r\n\t]/.test(trimmed)) {
    const agg = buildAggregateExpression(trimmed, "sum");
    if (agg) return agg;
  }
  return trimmed;
}

export function applySettingsPatch(target: CalcSettings, obj: unknown): void {
  if (!obj || typeof obj !== "object") return;
  if ("precision" in obj && isPrecisionMode(obj.precision)) {
    target.precision = obj.precision;
  }
  if ("useGrouping" in obj && typeof obj.useGrouping === "boolean") {
    target.useGrouping = obj.useGrouping;
  }
  if ("copyWithGrouping" in obj && typeof obj.copyWithGrouping === "boolean") {
    target.copyWithGrouping = obj.copyWithGrouping;
  }
  if ("maxHistory" in obj) {
    const maxHistory = Number(obj.maxHistory);
    if (isValidMaxHistory(maxHistory)) target.maxHistory = maxHistory;
  }
  if ("expireDays" in obj) {
    const expireDays = Number(obj.expireDays);
    if (isValidExpireDays(expireDays)) target.expireDays = expireDays;
  }
}

export function parseHistoryRows(obj: unknown): StoredHistoryItem[] | null {
  if (!obj || typeof obj !== "object" || !("rows" in obj) || !Array.isArray(obj.rows)) {
    return null;
  }
  const items: StoredHistoryItem[] = [];
  for (const item of obj.rows) {
    if (item && typeof item === "object" && "expr" in item && typeof item.expr === "string") {
      const updatedAt =
        "updatedAt" in item && typeof item.updatedAt === "number"
          ? item.updatedAt
          : Date.now();
      items.push({ expr: item.expr, updatedAt });
    }
  }
  return items;
}
