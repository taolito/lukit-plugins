export type TimeUnit = "s" | "ms" | "ns";

export interface PresetTimeZone {
  id: string;
  label: string;
}

export interface TimeZoneOption {
  id: string;
  label: string;
  offset: string;
  isSystem: boolean;
}

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export interface ParsedDateTime extends ZonedParts {
  subNano: bigint;
  fracLen: number;
  offsetMinutes: number | null;
}

export type ConversionResult =
  | { empty: true; error?: undefined; value?: undefined }
  | { error: string; empty?: undefined; value?: undefined }
  | {
      value: string;
      empty?: undefined;
      error?: undefined;
      epochSec?: bigint;
      subNano?: bigint;
      parsed?: ParsedDateTime;
      totalNs?: bigint;
    };

export const NS_PER_MS = 1_000_000n;
export const NS_PER_SEC = 1_000_000_000n;
export const MAX_DATE_MS = 8_640_000_000_000_000;
export const TRIGGER_KEYWORDS = new Set(["ts", "timestamp", "时间戳", "time"]);

const VALID_UNITS = new Set<string>(["s", "ms", "ns"]);

export const PRESET_TIMEZONES: readonly PresetTimeZone[] = [
  { id: "Asia/Shanghai", label: "中国标准时间 · 上海/北京" },
  { id: "UTC", label: "协调世界时 · UTC" },
  { id: "Asia/Tokyo", label: "日本标准时间 · 东京" },
  { id: "Asia/Hong_Kong", label: "香港时间 · 香港" },
  { id: "Asia/Taipei", label: "台北时间 · 台北" },
  { id: "Asia/Singapore", label: "新加坡时间 · 新加坡" },
  { id: "Asia/Seoul", label: "韩国标准时间 · 首尔" },
  { id: "Europe/London", label: "英国时间 · 伦敦" },
  { id: "Europe/Paris", label: "中欧时间 · 巴黎" },
  { id: "Europe/Berlin", label: "中欧时间 · 柏林" },
  { id: "America/New_York", label: "美东时间 · 纽约" },
  { id: "America/Chicago", label: "美中时间 · 芝加哥" },
  { id: "America/Los_Angeles", label: "美西时间 · 洛杉矶" },
  { id: "Australia/Sydney", label: "澳东时间 · 悉尼" },
];

const UNIT_SCALE_NS: Readonly<Record<TimeUnit, bigint>> = {
  s: NS_PER_SEC,
  ms: NS_PER_MS,
  ns: 1n,
};

const DATETIME_RE =
  /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:\s*(Z|z|([+-])(\d{2}):?(\d{2})?))?)?$/;

export function isTimeUnit(value: unknown): value is TimeUnit {
  return typeof value === "string" && VALID_UNITS.has(value);
}

export function floorDiv(a: bigint, b: bigint): bigint {
  let q = a / b;
  const r = a % b;
  if (r !== 0n && (r < 0n) !== (b < 0n)) {
    q -= 1n;
  }
  return q;
}

export function floorMod(a: bigint, b: bigint): bigint {
  const r = a % b;
  return r < 0n ? r + b : r;
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (!tz || typeof tz !== "string") return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getSystemTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidTimeZone(tz) ? tz : "UTC";
  } catch {
    return "UTC";
  }
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = dtfCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    dtfCache.set(timeZone, fmt);
  }
  return fmt;
}

export function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = getFormatter(timeZone).formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

export function getTimeZoneOffsetMinutes(
  timeZone: string,
  date: Date = new Date()
): number {
  const parts = getZonedParts(date, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  const utcSec = Math.floor(date.getTime() / 1000) * 1000;
  return Math.round((asUtc - utcSec) / 60_000);
}

export function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const hh = pad2(Math.floor(abs / 60));
  const mm = pad2(abs % 60);
  return `UTC${sign}${hh}:${mm}`;
}

export function buildTimeZoneOptions(
  systemTimeZone: string,
  selectedTimeZone: string
): TimeZoneOption[] {
  const now = new Date();
  const list: TimeZoneOption[] = [];
  const seen = new Set<string>();
  const presetMap = new Map(PRESET_TIMEZONES.map((z) => [z.id, z.label]));

  list.push({
    id: systemTimeZone,
    label: presetMap.get(systemTimeZone) || systemTimeZone,
    offset: formatUtcOffset(getTimeZoneOffsetMinutes(systemTimeZone, now)),
    isSystem: true,
  });
  seen.add(systemTimeZone);

  if (
    selectedTimeZone &&
    !seen.has(selectedTimeZone) &&
    isValidTimeZone(selectedTimeZone)
  ) {
    list.push({
      id: selectedTimeZone,
      label: presetMap.get(selectedTimeZone) || selectedTimeZone,
      offset: formatUtcOffset(getTimeZoneOffsetMinutes(selectedTimeZone, now)),
      isSystem: false,
    });
    seen.add(selectedTimeZone);
  }

  for (const tz of PRESET_TIMEZONES) {
    if (seen.has(tz.id) || !isValidTimeZone(tz.id)) continue;
    list.push({
      id: tz.id,
      label: tz.label,
      offset: formatUtcOffset(getTimeZoneOffsetMinutes(tz.id, now)),
      isSystem: false,
    });
    seen.add(tz.id);
  }

  return list;
}

export interface SplitDisplayValue {
  main: string;
  sub: string;
  copyFull: string;
  copyPrimary: string;
}

/**
 * 时间戳展示拆分：优先展示毫秒时间戳（13位尺度）。
 * - s（低于毫秒）：main 为秒时间戳，sub 为 "000"（弱化小字），copyPrimary 为毫秒时间戳。
 * - ms：main 为毫秒时间戳，sub 为空，copyPrimary 为毫秒时间戳。
 * - ns（高于毫秒）：main 为毫秒时间戳，sub 为低 6 位亚毫秒数字（弱化小字），copyPrimary 为毫秒时间戳。
 */
export function splitTimestampDisplay(rawTs: string, unit: TimeUnit): SplitDisplayValue {
  const trimmed = rawTs.trim();
  if (unit === "s") {
    return {
      main: trimmed,
      sub: "000",
      copyFull: trimmed,
      copyPrimary: `${trimmed}000`,
    };
  }
  if (unit === "ms") {
    return {
      main: trimmed,
      sub: "",
      copyFull: trimmed,
      copyPrimary: trimmed,
    };
  }
  const negative = trimmed.startsWith("-");
  const digits = negative ? trimmed.slice(1) : trimmed;
  if (digits.length <= 6) {
    return {
      main: negative ? "-0" : "0",
      sub: digits.padStart(6, "0"),
      copyFull: trimmed,
      copyPrimary: "0",
    };
  }
  const msPart = (negative ? "-" : "") + digits.slice(0, -6);
  const subPart = digits.slice(-6);
  return {
    main: msPart,
    sub: subPart,
    copyFull: trimmed,
    copyPrimary: msPart,
  };
}

/**
 * 日期时间展示拆分：优先展示 YYYY-MM-DD HH:mm:ss，毫秒/纳秒小数部分以弱化小字展示。
 * copyPrimary 始终为 YYYY-MM-DD HH:mm:ss。
 */
export function splitDateTimeDisplay(formattedDt: string): SplitDisplayValue {
  const trimmed = formattedDt.trim();
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx === -1) {
    return {
      main: trimmed,
      sub: "",
      copyFull: trimmed,
      copyPrimary: trimmed,
    };
  }
  const main = trimmed.slice(0, dotIdx);
  const sub = trimmed.slice(dotIdx);
  return {
    main,
    sub,
    copyFull: trimmed,
    copyPrimary: main,
  };
}

export function formatDateTimeFromParts(
  parts: ZonedParts,
  subNano: bigint,
  unit: TimeUnit
): string {
  const base = `${String(parts.year).padStart(4, "0")}-${pad2(parts.month)}-${pad2(
    parts.day
  )} ${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`;
  if (unit === "s") return base;
  if (unit === "ms") {
    const ms = floorDiv(subNano, NS_PER_MS);
    return `${base}.${String(ms).padStart(3, "0")}`;
  }
  return `${base}.${String(subNano).padStart(9, "0")}`;
}

export function getNowNanoBigInt(): bigint {
  const wallMs = Date.now();
  let subMsNano = 0n;
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    const fracMs = performance.now() % 1;
    subMsNano = BigInt(Math.floor(fracMs * 1_000_000));
    if (subMsNano < 0n) subMsNano = 0n;
    if (subMsNano >= NS_PER_MS) subMsNano = NS_PER_MS - 1n;
  }
  return BigInt(wallMs) * NS_PER_MS + subMsNano;
}

export function nanoToUnitBigInt(totalNs: bigint, unit: TimeUnit): bigint {
  if (unit === "s") return floorDiv(totalNs, NS_PER_SEC);
  if (unit === "ms") return floorDiv(totalNs, NS_PER_MS);
  return totalNs;
}

export function timestampBigIntToParts(
  tsBigInt: bigint,
  unit: TimeUnit
): { epochSec: bigint; subNano: bigint } {
  if (unit === "s") {
    return { epochSec: tsBigInt, subNano: 0n };
  }
  if (unit === "ms") {
    const epochSec = floorDiv(tsBigInt, 1000n);
    const subMs = floorMod(tsBigInt, 1000n);
    return { epochSec, subNano: subMs * NS_PER_MS };
  }
  const epochSec = floorDiv(tsBigInt, NS_PER_SEC);
  const subNano = floorMod(tsBigInt, NS_PER_SEC);
  return { epochSec, subNano };
}

export function convertTimestampToDateTime(
  rawInput: string,
  unit: TimeUnit,
  timeZone: string
): ConversionResult {
  const trimmed = rawInput.trim();
  if (!trimmed) return { empty: true };
  if (!/^-?\d+$/.test(trimmed)) {
    return { error: "请输入有效的整数时间戳" };
  }

  let tsBigInt: bigint;
  try {
    tsBigInt = BigInt(trimmed);
  } catch {
    return { error: "时间戳格式无效" };
  }

  const { epochSec, subNano } = timestampBigIntToParts(tsBigInt, unit);
  const msNum = Number(epochSec) * 1000;
  if (!Number.isFinite(msNum) || Math.abs(msNum) > MAX_DATE_MS) {
    return { error: "时间戳超出可表示的日期范围" };
  }

  const date = new Date(msNum);
  if (Number.isNaN(date.getTime())) {
    return { error: "无法解析该时间戳" };
  }

  const zoned = getZonedParts(date, timeZone);
  return {
    value: formatDateTimeFromParts(zoned, subNano, unit),
    epochSec,
    subNano,
  };
}

export function parseDateTimeString(raw: string): ParsedDateTime | null {
  const trimmed = raw.trim();
  const match = DATETIME_RE.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] !== undefined ? Number(match[4]) : 0;
  const minute = match[5] !== undefined ? Number(match[5]) : 0;
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  const fracStr = match[7] || "";
  const tzToken = match[8] || "";

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  const verify = new Date(Date.UTC(year, month - 1, day));
  if (
    verify.getUTCFullYear() !== year ||
    verify.getUTCMonth() + 1 !== month ||
    verify.getUTCDate() !== day
  ) {
    return null;
  }

  const subNano = fracStr ? BigInt(fracStr.padEnd(9, "0")) : 0n;

  let offsetMinutes: number | null = null;
  if (tzToken) {
    if (tzToken === "Z" || tzToken === "z") {
      offsetMinutes = 0;
    } else {
      const sign = match[9] === "-" ? -1 : 1;
      const offH = Number(match[10] || 0);
      const offM = Number(match[11] || 0);
      if (offH > 23 || offM > 59) return null;
      offsetMinutes = sign * (offH * 60 + offM);
    }
  }

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    subNano,
    fracLen: fracStr.length,
    offsetMinutes,
  };
}

export function wallClockToEpochSec(
  parts: ParsedDateTime,
  timeZone: string
): bigint {
  const targetWallUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );

  if (parts.offsetMinutes !== null) {
    const utcMs = targetWallUtcMs - parts.offsetMinutes * 60_000;
    return BigInt(Math.trunc(utcMs / 1000));
  }

  let guessMs = targetWallUtcMs;
  for (let i = 0; i < 3; i += 1) {
    const zoned = getZonedParts(new Date(guessMs), timeZone);
    const zonedAsUtcMs = Date.UTC(
      zoned.year,
      zoned.month - 1,
      zoned.day,
      zoned.hour,
      zoned.minute,
      zoned.second
    );
    const diffMs = targetWallUtcMs - zonedAsUtcMs;
    if (diffMs === 0) break;
    guessMs += diffMs;
  }

  return BigInt(Math.trunc(guessMs / 1000));
}

export function convertDateTimeToTimestamp(
  rawInput: string,
  unit: TimeUnit,
  timeZone: string
): ConversionResult {
  const trimmed = rawInput.trim();
  if (!trimmed) return { empty: true };

  const parsed = parseDateTimeString(trimmed);
  if (!parsed) {
    return { error: "日期格式无效，示例：2026-12-20 19:03:17" };
  }

  const epochSec = wallClockToEpochSec(parsed, timeZone);
  const totalNs = epochSec * NS_PER_SEC + parsed.subNano;
  const resultBigInt = nanoToUnitBigInt(totalNs, unit);

  return {
    value: resultBigInt.toString(),
    parsed,
    totalNs,
  };
}

/**
 * Rescale an integer timestamp string when switching precision:
 * - Finer unit: append trailing zeros (exact BigInt multiply)
 * - Coarser unit: drop low digits (truncate toward zero via BigInt division)
 */
export function rescaleTimestampString(
  rawInput: string,
  fromUnit: TimeUnit,
  toUnit: TimeUnit
): string {
  if (fromUnit === toUnit) return rawInput;
  const trimmed = rawInput.trim();
  if (!trimmed || !/^-?\d+$/.test(trimmed)) return rawInput;

  let ts: bigint;
  try {
    ts = BigInt(trimmed);
  } catch {
    return rawInput;
  }

  const fromScale = UNIT_SCALE_NS[fromUnit];
  const toScale = UNIT_SCALE_NS[toUnit];

  if (fromScale > toScale) {
    return (ts * (fromScale / toScale)).toString();
  }
  return (ts / (toScale / fromScale)).toString();
}

/**
 * Rescale a date-time input string when switching precision:
 * - s: drop fractional digits
 * - ms: keep/pad 3 fractional digits (.SSS)
 * - ns: keep/pad 9 fractional digits (.nnnnnnnnn)
 * Preserves optional explicit timezone suffix (Z / ±HH:MM) if present.
 */
export function rescaleDateTimeString(rawInput: string, toUnit: TimeUnit): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return rawInput;
  const parsed = parseDateTimeString(trimmed);
  if (!parsed) return rawInput;

  const tzMatch = trimmed.match(/(Z|z|[+-]\d{2}:?\d{2})$/);
  const tzSuffix = tzMatch ? tzMatch[1] : "";
  const sep = trimmed.includes("T") ? "T" : " ";

  const base = `${String(parsed.year).padStart(4, "0")}-${pad2(parsed.month)}-${pad2(
    parsed.day
  )}${sep}${pad2(parsed.hour)}:${pad2(parsed.minute)}:${pad2(parsed.second)}`;

  if (toUnit === "s") {
    return `${base}${tzSuffix}`;
  }
  const nanoStr = String(parsed.subNano).padStart(9, "0");
  if (toUnit === "ms") {
    return `${base}.${nanoStr.slice(0, 3)}${tzSuffix}`;
  }
  return `${base}.${nanoStr}${tzSuffix}`;
}
