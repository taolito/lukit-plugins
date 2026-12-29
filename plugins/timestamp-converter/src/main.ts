import "@lukit-plugins/shared/tokens.css";
import "./style.css";

import { createLukitClient, type HostEnterEvent } from "@taolito/lukit-plugin-sdk";
import { applyLukitTheme, bindLukitTheme, byId } from "@lukit-plugins/shared";
import {
  NS_PER_MS,
  TRIGGER_KEYWORDS,
  buildTimeZoneOptions,
  convertDateTimeToTimestamp,
  convertTimestampToDateTime,
  floorDiv,
  formatDateTimeFromParts,
  getNowNanoBigInt,
  getSystemTimeZone,
  getZonedParts,
  isTimeUnit,
  isValidTimeZone,
  nanoToUnitBigInt,
  pad2,
  parseDateTimeString,
  rescaleDateTimeString,
  rescaleTimestampString,
  splitDateTimeDisplay,
  splitTimestampDisplay,
  timestampBigIntToParts,
  wallClockToEpochSec,
  type ConversionResult,
  type SplitDisplayValue,
  type TimeUnit,
  type TimeZoneOption,
  type ZonedParts,
} from "./time-utils";

type TimeField = "hour" | "minute" | "second";

interface PickerDraft extends ZonedParts {
  subStr: string;
  viewYear: number;
  viewMonth: number;
}

interface AppState {
  unit: TimeUnit;
  preferredUnit: TimeUnit;
  timeZone: string;
  timezoneOptions: TimeZoneOption[];
  tzOpen: boolean;
  tzActiveIndex: number;
  isPaused: boolean;
  lastLiveNano: bigint;
  pickerOpen: boolean;
  pickerDraft: PickerDraft;
}

interface SavedPrefs {
  unit?: unknown;
  timeZone?: unknown;
}

const STORAGE_KEY = "lukit:timestamp-converter:prefs";

// =========================================================================
// Lukit SDK Bridge & Host Detection
// =========================================================================

const lukit = createLukitClient({ bindEscapeKey: false });
const isInLukitHost = Boolean(
  "__lukitNativeInvoke" in window || (window.parent && window.parent !== window)
);

// =========================================================================
// Application State
// =========================================================================

const systemTimeZone = getSystemTimeZone();
const state: AppState = {
  unit: "ms",
  preferredUnit: "ms",
  timeZone: systemTimeZone,
  timezoneOptions: [],
  tzOpen: false,
  tzActiveIndex: 0,
  isPaused: false,
  lastLiveNano: getNowNanoBigInt(),
  pickerOpen: false,
  pickerDraft: {
    year: 2026,
    month: 1,
    day: 1,
    hour: 0,
    minute: 0,
    second: 0,
    subStr: "",
    viewYear: 2026,
    viewMonth: 1,
  },
};

// =========================================================================
// DOM References
// =========================================================================

const el = {
  segButtons: Array.from(document.querySelectorAll<HTMLButtonElement>(".seg-btn")),
  timezoneTrigger: byId<HTMLButtonElement>("timezoneTrigger"),
  timezoneTriggerLabel: byId<HTMLElement>("timezoneTriggerLabel"),
  timezoneTriggerSysBadge: byId<HTMLElement>("timezoneTriggerSysBadge"),
  timezonePopover: byId<HTMLElement>("timezonePopover"),
  timezoneListbox: byId<HTMLElement>("timezoneListbox"),

  liveIndicator: byId<HTMLElement>("liveIndicator"),
  togglePauseBtn: byId<HTMLButtonElement>("togglePauseBtn"),
  fillAboveBtn: byId<HTMLButtonElement>("fillAboveBtn"),
  nowTimestampBox: byId<HTMLElement>("nowTimestampBox"),
  nowTimestampValue: byId<HTMLElement>("nowTimestampValue"),
  copyNowTsMsBtn: byId<HTMLButtonElement>("copyNowTsMsBtn"),
  nowDatetimeBox: byId<HTMLElement>("nowDatetimeBox"),
  nowDatetimeValue: byId<HTMLElement>("nowDatetimeValue"),
  copyNowDtSecBtn: byId<HTMLButtonElement>("copyNowDtSecBtn"),

  tsInputBox: byId<HTMLElement>("tsInputBox"),
  tsInput: byId<HTMLInputElement>("tsInput"),
  clearTsBtn: byId<HTMLButtonElement>("clearTsBtn"),
  tsToDtResultBox: byId<HTMLElement>("tsToDtResultBox"),
  tsToDtResultValue: byId<HTMLElement>("tsToDtResultValue"),
  copyTsToDtSecBtn: byId<HTMLButtonElement>("copyTsToDtSecBtn"),

  dtInputBox: byId<HTMLElement>("dtInputBox"),
  dtInput: byId<HTMLInputElement>("dtInput"),
  clearDtBtn: byId<HTMLButtonElement>("clearDtBtn"),
  dtPickerTrigger: byId<HTMLButtonElement>("dtPickerTrigger"),
  dtToTsResultBox: byId<HTMLElement>("dtToTsResultBox"),
  dtToTsResultValue: byId<HTMLElement>("dtToTsResultValue"),
  copyDtToTsMsBtn: byId<HTMLButtonElement>("copyDtToTsMsBtn"),

  pickerPopover: byId<HTMLElement>("dtPickerPopover"),
  calPrevYearBtn: byId<HTMLButtonElement>("calPrevYearBtn"),
  calPrevMonthBtn: byId<HTMLButtonElement>("calPrevMonthBtn"),
  calNextMonthBtn: byId<HTMLButtonElement>("calNextMonthBtn"),
  calNextYearBtn: byId<HTMLButtonElement>("calNextYearBtn"),
  calHeaderLabel: byId<HTMLElement>("calHeaderLabel"),
  calendarGrid: byId<HTMLElement>("calendarGrid"),
  hourWheel: byId<HTMLElement>("hourWheel"),
  minuteWheel: byId<HTMLElement>("minuteWheel"),
  secondWheel: byId<HTMLElement>("secondWheel"),
  pickerSubsecondRow: byId<HTMLElement>("pickerSubsecondRow"),
  pickerSubsecondLabel: byId<HTMLLabelElement>("pickerSubsecondLabel"),
  pickerSubsecondInput: byId<HTMLInputElement>("pickerSubsecondInput"),
  pickerNowBtn: byId<HTMLButtonElement>("pickerNowBtn"),
  pickerConfirmBtn: byId<HTMLButtonElement>("pickerConfirmBtn"),
};

// =========================================================================
// Theme Sync (Automatic Host / System Follow, No Manual Toggle)
// =========================================================================

function initThemeSync(): void {
  bindLukitTheme(lukit);

  if (!isInLukitHost && typeof window.matchMedia === "function") {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", () => {
        applyLukitTheme({
          resolvedTheme: mediaQuery.matches ? "dark" : "light",
          material: "mica",
        });
      });
    }
  }
}

// =========================================================================
// Preferences Persistence (Lukit SDK fs.read/write -> localStorage fallback)
// =========================================================================

function readLocalPrefs(): SavedPrefs | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        unit: "unit" in parsed ? parsed.unit : undefined,
        timeZone: "timeZone" in parsed ? parsed.timeZone : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeLocalPrefs(prefs: { unit: TimeUnit; timeZone: string }): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

async function loadPreferences(): Promise<void> {
  let saved: SavedPrefs | null = null;
  if (isInLukitHost) {
    try {
      const data = await lukit.fs.read();
      if (data && typeof data === "object") {
        saved = {
          unit: data.unit,
          timeZone: data.timeZone,
        };
      }
    } catch {
      // fallback to localStorage
    }
  }

  if (!saved || (!saved.unit && !saved.timeZone)) {
    saved = readLocalPrefs();
  }

  if (saved) {
    if (isTimeUnit(saved.unit)) {
      state.preferredUnit = saved.unit;
      state.unit = saved.unit;
    }
    if (isValidTimeZone(saved.timeZone)) {
      state.timeZone = saved.timeZone;
    }
  }
}

function savePreferences(): void {
  const payload = {
    unit: state.preferredUnit,
    timeZone: state.timeZone,
  };
  writeLocalPrefs(payload);
  if (isInLukitHost) {
    void lukit.fs.write(payload).catch(() => {});
  }
}

// =========================================================================
// Custom Fluent Timezone Dropdown (WebView2 / Sandboxed Iframe Safe)
// =========================================================================

function refreshTimeZoneOptions(): void {
  state.timezoneOptions = buildTimeZoneOptions(systemTimeZone, state.timeZone);
}

function renderTimeZoneTrigger(): void {
  const current =
    state.timezoneOptions.find((z) => z.id === state.timeZone) ||
    state.timezoneOptions[0];
  if (!current) return;
  el.timezoneTriggerLabel.textContent = `${current.label} (${current.offset})`;
  el.timezoneTriggerSysBadge.hidden = !current.isSystem;
}

function renderTimeZoneList(): void {
  const frag = document.createDocumentFragment();
  state.timezoneOptions.forEach((opt, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tz-option";
    btn.role = "option";
    btn.dataset.tz = opt.id;
    btn.dataset.index = String(idx);

    const isSelected = opt.id === state.timeZone;
    if (isSelected) btn.classList.add("is-selected");
    if (idx === state.tzActiveIndex) btn.classList.add("is-active");
    btn.setAttribute("aria-selected", isSelected ? "true" : "false");

    const left = document.createElement("span");
    left.className = "tz-option-left";

    const nameSpan = document.createElement("span");
    nameSpan.className = "tz-option-name";
    nameSpan.textContent = opt.label;
    left.appendChild(nameSpan);

    if (opt.isSystem) {
      const badge = document.createElement("span");
      badge.className = "tz-system-badge";
      badge.textContent = "当前系统";
      left.appendChild(badge);
    }

    const offsetSpan = document.createElement("span");
    offsetSpan.className = "tz-option-offset";
    offsetSpan.textContent = opt.offset;

    btn.appendChild(left);
    btn.appendChild(offsetSpan);

    btn.addEventListener("mouseenter", () => {
      state.tzActiveIndex = idx;
      syncTimeZoneActiveHighlight();
    });

    btn.addEventListener("click", () => {
      selectTimeZone(opt.id);
      closeTimeZoneDropdown();
    });

    frag.appendChild(btn);
  });

  el.timezoneListbox.innerHTML = "";
  el.timezoneListbox.appendChild(frag);
}

function syncTimeZoneActiveHighlight(): void {
  const items = el.timezoneListbox.querySelectorAll<HTMLElement>(".tz-option");
  items.forEach((item, i) => {
    const active = i === state.tzActiveIndex;
    item.classList.toggle("is-active", active);
    if (active) {
      item.scrollIntoView({ block: "nearest" });
    }
  });
}

function positionTimeZonePopover(): void {
  if (!state.tzOpen) return;
  const anchorRect = el.timezoneTrigger.getBoundingClientRect();
  const pop = el.timezonePopover;
  const margin = 10;
  const gap = 6;

  const targetW = Math.max(anchorRect.width, 320);
  pop.style.width = `${Math.min(targetW, window.innerWidth - margin * 2)}px`;

  const popRect = pop.getBoundingClientRect();
  const popW = popRect.width || targetW;
  const popH = popRect.height || 260;

  const spaceBelow = window.innerHeight - anchorRect.bottom - margin;
  const spaceAbove = anchorRect.top - margin;

  let top: number;
  if (spaceBelow >= popH + gap || spaceBelow >= spaceAbove) {
    top = Math.min(anchorRect.bottom + gap, window.innerHeight - popH - margin);
  } else {
    top = Math.max(margin, anchorRect.top - popH - gap);
  }

  let left = anchorRect.right - popW;
  if (left < margin) left = margin;
  if (left + popW > window.innerWidth - margin) {
    left = window.innerWidth - popW - margin;
  }

  pop.style.top = `${Math.round(top)}px`;
  pop.style.left = `${Math.round(left)}px`;
}

function openTimeZoneDropdown(): void {
  if (state.pickerOpen) closePicker();
  refreshTimeZoneOptions();
  const selIdx = state.timezoneOptions.findIndex((z) => z.id === state.timeZone);
  state.tzActiveIndex = selIdx >= 0 ? selIdx : 0;
  renderTimeZoneList();

  state.tzOpen = true;
  el.timezonePopover.hidden = false;
  el.timezoneTrigger.setAttribute("aria-expanded", "true");

  window.requestAnimationFrame(() => {
    positionTimeZonePopover();
    const selectedEl = el.timezoneListbox.querySelector<HTMLElement>(
      ".tz-option.is-selected"
    );
    if (selectedEl) {
      selectedEl.scrollIntoView({ block: "nearest" });
    }
  });
}

function closeTimeZoneDropdown(): void {
  if (!state.tzOpen) return;
  state.tzOpen = false;
  el.timezonePopover.hidden = true;
  el.timezoneTrigger.setAttribute("aria-expanded", "false");
}

function selectTimeZone(tz: string): void {
  if (!isValidTimeZone(tz)) return;
  state.timeZone = tz;
  savePreferences();
  renderTimeZoneTrigger();
  renderLiveNow(true);
  convertTsToDt();
  convertDtToTs();
}

// =========================================================================
// Precision & Placeholders Sync
// =========================================================================

function updatePrecisionUI(): void {
  document.documentElement.dataset.precision = state.unit;

  for (const btn of el.segButtons) {
    const active = btn.dataset.unit === state.unit;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", active ? "true" : "false");
  }

  if (state.unit === "s") {
    el.tsInput.placeholder = "输入秒级时间戳，如 1735689600";
    el.dtInput.placeholder = "YYYY-MM-DD HH:mm:ss";
  } else if (state.unit === "ms") {
    el.tsInput.placeholder = "输入毫秒时间戳，如 1735689600000";
    el.dtInput.placeholder = "YYYY-MM-DD HH:mm:ss.000";
  } else {
    el.tsInput.placeholder = "输入纳秒时间戳，如 1735689600000000000";
    el.dtInput.placeholder = "YYYY-MM-DD HH:mm:ss.000000000";
  }

  syncPickerSubsecondField();
}

function setPrecision(
  unit: TimeUnit,
  options: { persist?: boolean; adjustInputs?: boolean } = {}
): void {
  const { persist = true, adjustInputs = true } = options;
  const prevUnit = state.unit;
  state.unit = unit;
  if (persist) {
    state.preferredUnit = unit;
    savePreferences();
  }
  if (adjustInputs && prevUnit !== unit) {
    if (el.tsInput.value.trim()) {
      el.tsInput.value = rescaleTimestampString(el.tsInput.value, prevUnit, unit);
    }
    if (el.dtInput.value.trim()) {
      el.dtInput.value = rescaleDateTimeString(el.dtInput.value, unit);
    }
    updateClearBtnVisibility();
  }
  updatePrecisionUI();
  renderLiveNow(true);
  convertTsToDt();
  convertDtToTs();
  if (state.pickerOpen) {
    window.requestAnimationFrame(positionPopover);
  }
}

// =========================================================================
// Live Current Timestamp (Bottom Card)
// =========================================================================

let liveTimer: number | null = null;

function renderSplitValue(valueEl: HTMLElement, split: SplitDisplayValue): void {
  const mainSpan = document.createElement("span");
  mainSpan.className = "val-main";
  mainSpan.textContent = split.main;
  if (!split.sub) {
    valueEl.replaceChildren(mainSpan);
    return;
  }
  const subSpan = document.createElement("span");
  subSpan.className = "val-sub";
  subSpan.textContent = split.sub;
  valueEl.replaceChildren(mainSpan, subSpan);
}

function renderLiveNow(forceRead = false): void {
  if ((!state.isPaused || forceRead) && !state.isPaused) {
    state.lastLiveNano = getNowNanoBigInt();
  }
  const tsBigInt = nanoToUnitBigInt(state.lastLiveNano, state.unit);
  const { epochSec, subNano } = timestampBigIntToParts(tsBigInt, state.unit);
  const zoned = getZonedParts(new Date(Number(epochSec) * 1000), state.timeZone);
  const formattedDt = formatDateTimeFromParts(zoned, subNano, state.unit);

  const tsSplit = splitTimestampDisplay(tsBigInt.toString(), state.unit);
  renderSplitValue(el.nowTimestampValue, tsSplit);
  el.nowTimestampBox.dataset.copyValue = tsSplit.copyFull;
  el.copyNowTsMsBtn.dataset.copyValue = tsSplit.copyPrimary;
  el.copyNowTsMsBtn.hidden = !tsSplit.sub;

  const dtSplit = splitDateTimeDisplay(formattedDt);
  renderSplitValue(el.nowDatetimeValue, dtSplit);
  el.nowDatetimeBox.dataset.copyValue = dtSplit.copyFull;
  el.copyNowDtSecBtn.dataset.copyValue = dtSplit.copyPrimary;
  el.copyNowDtSecBtn.hidden = !dtSplit.sub;
}

function startLiveClock(): void {
  if (liveTimer !== null) window.clearInterval(liveTimer);
  renderLiveNow();
  liveTimer = window.setInterval(() => {
    if (!state.isPaused) {
      renderLiveNow();
    }
  }, 100);
}

function togglePause(): void {
  state.isPaused = !state.isPaused;
  el.togglePauseBtn.textContent = state.isPaused ? "继续" : "暂停";
  el.togglePauseBtn.setAttribute("aria-pressed", state.isPaused ? "true" : "false");
  el.liveIndicator.classList.toggle("is-paused", state.isPaused);
  el.liveIndicator.title = state.isPaused ? "已暂停刷新" : "实时刷新中";
  if (!state.isPaused) {
    renderLiveNow();
  }
}

function fillAboveFromNow(): void {
  const currentTs = el.nowTimestampBox.dataset.copyValue || "";
  const currentDt = el.nowDatetimeBox.dataset.copyValue || "";

  if (currentTs) {
    el.tsInput.value = currentTs;
    updateClearBtnVisibility();
    convertTsToDt();
  }
  if (currentDt) {
    el.dtInput.value = currentDt;
    updateClearBtnVisibility();
    convertDtToTs();
  }
}

// =========================================================================
// Bidirectional Conversion Modules
// =========================================================================

function setCopyBoxState(
  box: HTMLElement,
  valueEl: HTMLElement,
  primaryBtn: HTMLButtonElement,
  res: ConversionResult,
  emptyText: string,
  kind: "datetime" | "timestamp"
): void {
  box.classList.toggle("is-empty", Boolean(res.empty));
  box.classList.toggle("is-error", Boolean(res.error));
  if (res.empty) {
    valueEl.textContent = emptyText;
    delete box.dataset.copyValue;
    delete primaryBtn.dataset.copyValue;
    primaryBtn.hidden = true;
  } else if (res.error !== undefined) {
    valueEl.textContent = res.error;
    delete box.dataset.copyValue;
    delete primaryBtn.dataset.copyValue;
    primaryBtn.hidden = true;
  } else {
    const split =
      kind === "timestamp"
        ? splitTimestampDisplay(res.value, state.unit)
        : splitDateTimeDisplay(res.value);
    renderSplitValue(valueEl, split);
    box.dataset.copyValue = split.copyFull;
    primaryBtn.dataset.copyValue = split.copyPrimary;
    primaryBtn.hidden = !split.sub;
  }
}

function convertTsToDt(): void {
  const res = convertTimestampToDateTime(el.tsInput.value, state.unit, state.timeZone);
  el.tsInputBox.classList.toggle("is-error", Boolean(res.error));
  setCopyBoxState(
    el.tsToDtResultBox,
    el.tsToDtResultValue,
    el.copyTsToDtSecBtn,
    res,
    "等待输入时间戳",
    "datetime"
  );
}

function convertDtToTs(): void {
  const res = convertDateTimeToTimestamp(el.dtInput.value, state.unit, state.timeZone);
  el.dtInputBox.classList.toggle("is-error", Boolean(res.error));
  setCopyBoxState(
    el.dtToTsResultBox,
    el.dtToTsResultValue,
    el.copyDtToTsMsBtn,
    res,
    "等待输入日期时间",
    "timestamp"
  );
}

function updateClearBtnVisibility(): void {
  el.clearTsBtn.hidden = el.tsInput.value.length === 0;
  el.clearDtBtn.hidden = el.dtInput.value.length === 0;
}

// =========================================================================
// Click-to-Copy
// =========================================================================

async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  if (isInLukitHost) {
    try {
      await lukit.clipboard.write(text);
      return true;
    } catch {
      // fallback below
    }
  }

  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback below
    }
  }

  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const copyFeedbackTimers = new WeakMap<HTMLElement, number>();

function flashCopiedState(target: HTMLElement, labelOverride?: { el: HTMLElement; original: string }): void {
  const prev = copyFeedbackTimers.get(target);
  if (prev !== undefined) window.clearTimeout(prev);
  target.classList.add("is-copied");
  if (labelOverride) labelOverride.el.textContent = "已复制";
  const timer = window.setTimeout(() => {
    target.classList.remove("is-copied");
    if (labelOverride) labelOverride.el.textContent = labelOverride.original;
    copyFeedbackTimers.delete(target);
  }, 1100);
  copyFeedbackTimers.set(target, timer);
}

function bindCopyBox(box: HTMLElement): void {
  const triggerCopy = (): void => {
    const val = box.dataset.copyValue;
    if (!val) return;
    void copyText(val).then((ok) => {
      if (ok) flashCopiedState(box);
    });
  };

  box.addEventListener("click", triggerCopy);
  box.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      triggerCopy();
    }
  });
}

function bindPrimaryCopyButton(btn: HTMLButtonElement): void {
  const originalLabel = btn.textContent?.trim() || "复制";
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    const val = btn.dataset.copyValue;
    if (!val) return;
    void copyText(val).then((ok) => {
      if (ok) flashCopiedState(btn, { el: btn, original: originalLabel });
    });
  });
  btn.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.stopPropagation();
    }
  });
}

// =========================================================================
// Host Incoming Text Smart Routing (Does NOT overwrite preferredUnit)
// =========================================================================

let lastRoutedInput: string | null = null;

function extractAttachmentText(attachment: unknown): string {
  if (
    attachment &&
    typeof attachment === "object" &&
    "kind" in attachment &&
    attachment.kind === "text" &&
    "text" in attachment &&
    typeof attachment.text === "string"
  ) {
    return attachment.text;
  }
  return "";
}

function routeHostInput(rawValue: string): void {
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed === lastRoutedInput) return;
  if (TRIGGER_KEYWORDS.has(trimmed.toLowerCase())) return;

  if (/^-?\d{1,20}$/.test(trimmed)) {
    const digitCount = trimmed.startsWith("-") ? trimmed.length - 1 : trimmed.length;
    let detectedUnit: TimeUnit = "ms";
    if (digitCount <= 10) {
      detectedUnit = "s";
    } else if (digitCount <= 14) {
      detectedUnit = "ms";
    } else {
      detectedUnit = "ns";
    }

    lastRoutedInput = trimmed;
    setPrecision(detectedUnit, { persist: false, adjustInputs: false });
    el.tsInput.value = trimmed;
    updateClearBtnVisibility();
    convertTsToDt();
    return;
  }

  const parsed = parseDateTimeString(trimmed);
  if (parsed) {
    let detectedUnit: TimeUnit = "s";
    if (parsed.fracLen >= 4) {
      detectedUnit = "ns";
    } else if (parsed.fracLen >= 1) {
      detectedUnit = "ms";
    } else {
      detectedUnit = "s";
    }

    lastRoutedInput = trimmed;
    setPrecision(detectedUnit, { persist: false, adjustInputs: false });
    el.dtInput.value = trimmed;
    updateClearBtnVisibility();
    convertDtToTs();
  }
}

// =========================================================================
// Custom Fluent Date & Time Picker Popover
// =========================================================================

function buildTimeWheels(): void {
  const buildCol = (container: HTMLElement, count: number, field: TimeField): void => {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i += 1) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "time-item";
      btn.role = "option";
      btn.dataset.value = String(i);
      btn.textContent = pad2(i);
      btn.addEventListener("click", () => {
        state.pickerDraft[field] = i;
        syncTimeWheelSelection(false);
      });
      frag.appendChild(btn);
    }
    container.innerHTML = "";
    container.appendChild(frag);
  };

  buildCol(el.hourWheel, 24, "hour");
  buildCol(el.minuteWheel, 60, "minute");
  buildCol(el.secondWheel, 60, "second");
}

function createDayCell(
  y: number,
  m: number,
  d: number,
  isOutside: boolean,
  today: ZonedParts,
  selY: number,
  selM: number,
  selD: number
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "cal-day-btn";
  btn.textContent = String(d);
  if (isOutside) btn.classList.add("is-outside");
  if (y === today.year && m === today.month && d === today.day) {
    btn.classList.add("is-today");
  }
  if (y === selY && m === selM && d === selD) {
    btn.classList.add("is-selected");
    btn.setAttribute("aria-selected", "true");
  }
  btn.addEventListener("click", () => {
    state.pickerDraft.year = y;
    state.pickerDraft.month = m;
    state.pickerDraft.day = d;
    state.pickerDraft.viewYear = y;
    state.pickerDraft.viewMonth = m;
    renderCalendarGrid();
  });
  return btn;
}

function renderCalendarGrid(): void {
  const { viewYear, viewMonth, year, month, day } = state.pickerDraft;
  el.calHeaderLabel.textContent = `${viewYear}年 ${pad2(viewMonth)}月`;

  const today = getZonedParts(new Date(), state.timeZone);
  const firstWeekday = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();
  const prevMonthDays = new Date(Date.UTC(viewYear, viewMonth - 1, 0)).getUTCDate();

  const frag = document.createDocumentFragment();

  for (let i = firstWeekday - 1; i >= 0; i -= 1) {
    const d = prevMonthDays - i;
    const py = viewMonth === 1 ? viewYear - 1 : viewYear;
    const pm = viewMonth === 1 ? 12 : viewMonth - 1;
    frag.appendChild(createDayCell(py, pm, d, true, today, year, month, day));
  }

  for (let d = 1; d <= daysInMonth; d += 1) {
    frag.appendChild(createDayCell(viewYear, viewMonth, d, false, today, year, month, day));
  }

  const totalCells = firstWeekday + daysInMonth;
  const trailing = totalCells <= 35 ? 35 - totalCells : 42 - totalCells;
  for (let d = 1; d <= trailing; d += 1) {
    const ny = viewMonth === 12 ? viewYear + 1 : viewYear;
    const nm = viewMonth === 12 ? 1 : viewMonth + 1;
    frag.appendChild(createDayCell(ny, nm, d, true, today, year, month, day));
  }

  el.calendarGrid.innerHTML = "";
  el.calendarGrid.appendChild(frag);
}

function syncTimeWheelSelection(scrollIntoView = true): void {
  const syncCol = (container: HTMLElement, selectedVal: number): void => {
    const items = container.querySelectorAll<HTMLButtonElement>(".time-item");
    let activeBtn: HTMLButtonElement | null = null;
    items.forEach((btn) => {
      const isSel = Number(btn.dataset.value) === selectedVal;
      btn.classList.toggle("is-selected", isSel);
      btn.setAttribute("aria-selected", isSel ? "true" : "false");
      if (isSel) activeBtn = btn;
    });
    if (scrollIntoView && activeBtn) {
      const target = activeBtn as HTMLButtonElement;
      const targetTop =
        target.offsetTop - container.clientHeight / 2 + target.clientHeight / 2;
      container.scrollTop = Math.max(0, targetTop);
    }
  };

  syncCol(el.hourWheel, state.pickerDraft.hour);
  syncCol(el.minuteWheel, state.pickerDraft.minute);
  syncCol(el.secondWheel, state.pickerDraft.second);
}

function syncPickerSubsecondField(): void {
  if (state.unit === "s") {
    el.pickerSubsecondRow.hidden = true;
    return;
  }

  el.pickerSubsecondRow.hidden = false;
  if (state.unit === "ms") {
    el.pickerSubsecondLabel.textContent = "毫秒 (000–999，留空为 0)";
    el.pickerSubsecondInput.placeholder = "000";
    el.pickerSubsecondInput.maxLength = 3;
  } else {
    el.pickerSubsecondLabel.textContent = "纳秒 (9 位，留空为 0)";
    el.pickerSubsecondInput.placeholder = "000000000";
    el.pickerSubsecondInput.maxLength = 9;
  }
}

function loadDraftFromNow(): void {
  const nowNano = getNowNanoBigInt();
  const { epochSec, subNano } = timestampBigIntToParts(
    nanoToUnitBigInt(nowNano, state.unit),
    state.unit
  );
  const zoned = getZonedParts(new Date(Number(epochSec) * 1000), state.timeZone);
  state.pickerDraft.year = zoned.year;
  state.pickerDraft.month = zoned.month;
  state.pickerDraft.day = zoned.day;
  state.pickerDraft.hour = zoned.hour;
  state.pickerDraft.minute = zoned.minute;
  state.pickerDraft.second = zoned.second;
  state.pickerDraft.viewYear = zoned.year;
  state.pickerDraft.viewMonth = zoned.month;

  if (state.unit === "ms") {
    state.pickerDraft.subStr = String(floorDiv(subNano, NS_PER_MS)).padStart(3, "0");
  } else if (state.unit === "ns") {
    state.pickerDraft.subStr = String(subNano).padStart(9, "0");
  } else {
    state.pickerDraft.subStr = "";
  }
}

function loadDraftFromInputOrNow(): void {
  const parsed = parseDateTimeString(el.dtInput.value);
  if (parsed) {
    let displayParts: ZonedParts = parsed;
    if (parsed.offsetMinutes !== null) {
      const sec = wallClockToEpochSec(parsed, state.timeZone);
      displayParts = getZonedParts(new Date(Number(sec) * 1000), state.timeZone);
    }
    state.pickerDraft.year = displayParts.year;
    state.pickerDraft.month = displayParts.month;
    state.pickerDraft.day = displayParts.day;
    state.pickerDraft.hour = displayParts.hour;
    state.pickerDraft.minute = displayParts.minute;
    state.pickerDraft.second = displayParts.second;
    state.pickerDraft.viewYear = displayParts.year;
    state.pickerDraft.viewMonth = displayParts.month;

    if (state.unit === "ms") {
      const msVal = Number(floorDiv(parsed.subNano, NS_PER_MS));
      state.pickerDraft.subStr =
        parsed.fracLen > 0 ? String(msVal).padStart(3, "0") : "";
    } else if (state.unit === "ns") {
      state.pickerDraft.subStr =
        parsed.fracLen > 0 ? String(parsed.subNano).padStart(9, "0") : "";
    } else {
      state.pickerDraft.subStr = "";
    }
    return;
  }

  loadDraftFromNow();
}

function applyPickerDraftToInput(): void {
  const rawSub = el.pickerSubsecondInput.value.replace(/\D/g, "");
  let subNano = 0n;

  if (state.unit === "ms") {
    const msDigits = rawSub ? rawSub.slice(0, 3) : "0";
    const msNum = Math.min(999, Number(msDigits) || 0);
    subNano = BigInt(msNum) * NS_PER_MS;
  } else if (state.unit === "ns") {
    const nsDigits = rawSub ? rawSub.slice(0, 9) : "0";
    subNano = BigInt(nsDigits || "0");
  }

  const formatted = formatDateTimeFromParts(state.pickerDraft, subNano, state.unit);
  el.dtInput.value = formatted;
  updateClearBtnVisibility();
  convertDtToTs();
}

function positionPopover(): void {
  if (!state.pickerOpen) return;
  const anchorRect = el.dtInputBox.getBoundingClientRect();
  const pop = el.pickerPopover;
  const margin = 10;
  const gap = 6;

  const popRect = pop.getBoundingClientRect();
  const popW = popRect.width || 444;
  const popH = popRect.height || 340;

  const spaceBelow = window.innerHeight - anchorRect.bottom - margin;
  const spaceAbove = anchorRect.top - margin;

  let top: number;
  if (spaceBelow >= popH + gap || spaceBelow >= spaceAbove) {
    top = Math.min(anchorRect.bottom + gap, window.innerHeight - popH - margin);
  } else {
    top = Math.max(margin, anchorRect.top - popH - gap);
  }

  let left = anchorRect.left;
  if (left + popW > window.innerWidth - margin) {
    left = window.innerWidth - popW - margin;
  }
  if (left < margin) {
    left = margin;
  }

  pop.style.top = `${Math.round(top)}px`;
  pop.style.left = `${Math.round(left)}px`;
}

function openPicker(): void {
  if (state.tzOpen) closeTimeZoneDropdown();
  loadDraftFromInputOrNow();
  syncPickerSubsecondField();
  el.pickerSubsecondInput.value = state.pickerDraft.subStr;
  renderCalendarGrid();

  state.pickerOpen = true;
  el.pickerPopover.hidden = false;
  el.dtPickerTrigger.setAttribute("aria-expanded", "true");

  window.requestAnimationFrame(() => {
    positionPopover();
    syncTimeWheelSelection(true);
  });
}

function closePicker(): void {
  if (!state.pickerOpen) return;
  state.pickerOpen = false;
  el.pickerPopover.hidden = true;
  el.dtPickerTrigger.setAttribute("aria-expanded", "false");
}

// =========================================================================
// Event Binding
// =========================================================================

function bindEvents(): void {
  for (const btn of el.segButtons) {
    btn.addEventListener("click", () => {
      if (isTimeUnit(btn.dataset.unit)) {
        setPrecision(btn.dataset.unit, { persist: true });
      }
    });
  }

  el.timezoneTrigger.addEventListener("click", (event) => {
    event.stopPropagation();
    if (state.tzOpen) {
      closeTimeZoneDropdown();
    } else {
      openTimeZoneDropdown();
    }
  });

  el.timezoneTrigger.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!state.tzOpen) {
        openTimeZoneDropdown();
        return;
      }
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const len = state.timezoneOptions.length;
      state.tzActiveIndex = (state.tzActiveIndex + delta + len) % len;
      syncTimeZoneActiveHighlight();
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!state.tzOpen) {
        openTimeZoneDropdown();
      } else {
        const picked = state.timezoneOptions[state.tzActiveIndex];
        if (picked) selectTimeZone(picked.id);
        closeTimeZoneDropdown();
      }
    }
  });

  el.togglePauseBtn.addEventListener("click", togglePause);
  el.fillAboveBtn.addEventListener("click", fillAboveFromNow);

  el.tsInput.addEventListener("input", () => {
    updateClearBtnVisibility();
    convertTsToDt();
  });

  el.clearTsBtn.addEventListener("click", () => {
    el.tsInput.value = "";
    updateClearBtnVisibility();
    convertTsToDt();
    el.tsInput.focus();
  });

  el.dtInput.addEventListener("input", () => {
    updateClearBtnVisibility();
    convertDtToTs();
  });

  el.clearDtBtn.addEventListener("click", () => {
    el.dtInput.value = "";
    updateClearBtnVisibility();
    convertDtToTs();
    el.dtInput.focus();
  });

  el.dtPickerTrigger.addEventListener("click", (event) => {
    event.stopPropagation();
    if (state.pickerOpen) {
      closePicker();
    } else {
      openPicker();
    }
  });

  el.calPrevYearBtn.addEventListener("click", () => {
    state.pickerDraft.viewYear -= 1;
    renderCalendarGrid();
  });

  el.calNextYearBtn.addEventListener("click", () => {
    state.pickerDraft.viewYear += 1;
    renderCalendarGrid();
  });

  el.calPrevMonthBtn.addEventListener("click", () => {
    if (state.pickerDraft.viewMonth === 1) {
      state.pickerDraft.viewYear -= 1;
      state.pickerDraft.viewMonth = 12;
    } else {
      state.pickerDraft.viewMonth -= 1;
    }
    renderCalendarGrid();
  });

  el.calNextMonthBtn.addEventListener("click", () => {
    if (state.pickerDraft.viewMonth === 12) {
      state.pickerDraft.viewYear += 1;
      state.pickerDraft.viewMonth = 1;
    } else {
      state.pickerDraft.viewMonth += 1;
    }
    renderCalendarGrid();
  });

  el.pickerSubsecondInput.addEventListener("input", () => {
    const maxLen = state.unit === "ms" ? 3 : 9;
    el.pickerSubsecondInput.value = el.pickerSubsecondInput.value
      .replace(/\D/g, "")
      .slice(0, maxLen);
  });

  el.pickerSubsecondInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      applyPickerDraftToInput();
      closePicker();
    }
  });

  el.pickerNowBtn.addEventListener("click", () => {
    loadDraftFromNow();
    el.pickerSubsecondInput.value = state.pickerDraft.subStr;
    renderCalendarGrid();
    syncTimeWheelSelection(true);
    applyPickerDraftToInput();
    closePicker();
  });

  el.pickerConfirmBtn.addEventListener("click", () => {
    applyPickerDraftToInput();
    closePicker();
  });

  document.addEventListener("mousedown", (event) => {
    const target = event.target instanceof Node ? event.target : null;
    if (
      state.tzOpen &&
      (!target ||
        (!el.timezonePopover.contains(target) &&
          !el.timezoneTrigger.contains(target)))
    ) {
      closeTimeZoneDropdown();
    }
    if (
      state.pickerOpen &&
      (!target ||
        (!el.pickerPopover.contains(target) &&
          !el.dtPickerTrigger.contains(target)))
    ) {
      closePicker();
    }
  });

  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (state.tzOpen) {
      event.preventDefault();
      closeTimeZoneDropdown();
      el.timezoneTrigger.focus();
    } else if (state.pickerOpen) {
      event.preventDefault();
      closePicker();
      el.dtPickerTrigger.focus();
    } else if (isInLukitHost) {
      lukit.escape();
    }
  });

  window.addEventListener("resize", () => {
    positionTimeZonePopover();
    positionPopover();
  });

  window.addEventListener(
    "scroll",
    (event) => {
      if (
        event.target instanceof Node &&
        (el.timezonePopover.contains(event.target) ||
          el.pickerPopover.contains(event.target))
      ) {
        return;
      }
      positionTimeZonePopover();
      positionPopover();
    },
    true
  );

  bindCopyBox(el.nowTimestampBox);
  bindCopyBox(el.nowDatetimeBox);
  bindCopyBox(el.tsToDtResultBox);
  bindCopyBox(el.dtToTsResultBox);
  bindPrimaryCopyButton(el.copyNowTsMsBtn);
  bindPrimaryCopyButton(el.copyNowDtSecBtn);
  bindPrimaryCopyButton(el.copyTsToDtSecBtn);
  bindPrimaryCopyButton(el.copyDtToTsMsBtn);

  lukit.onEnter((ev: HostEnterEvent) => {
    if (ev.input && typeof ev.input.value === "string" && ev.input.value.trim()) {
      routeHostInput(ev.input.value);
    } else {
      const attText = extractAttachmentText(ev.attachment);
      if (attText.trim()) {
        routeHostInput(attText);
      }
    }
  });

  lukit.onInput((value: string) => {
    routeHostInput(value);
  });
}

// =========================================================================
// Initialization
// =========================================================================

async function init(): Promise<void> {
  initThemeSync();
  buildTimeWheels();
  bindEvents();

  await loadPreferences();

  refreshTimeZoneOptions();
  renderTimeZoneTrigger();
  updatePrecisionUI();
  updateClearBtnVisibility();
  startLiveClock();
  convertTsToDt();
  convertDtToTs();
}

void init();
