import "@lukit-plugins/shared/tokens.css";
import "./style.css";

import {
  createLukitClient,
  type HostEnterEvent,
  type HostInputKeyEvent,
  type HostInputSubmitEvent,
  type HostLifecycleEvent,
  type PluginRouteEvent,
} from "@taolito/lukit-plugin-sdk";
import { bindLukitTheme, byId, escHtml, escapeAttr } from "@lukit-plugins/shared";
import {
  applySettingsPatch,
  buildAggregateExpression,
  cleanFloat,
  evaluateSingle,
  formatNumber,
  isMathExpression,
  isPrecisionMode,
  parseHistoryRows,
  resolveInputExpression,
  type CalcSettings,
  type FeatureCode,
} from "./calc-engine";

interface CalcRow {
  id: number;
  expr: string;
  updatedAt: number;
}

interface AppState extends CalcSettings {
  mode: "calculator" | "settings";
  activeFeature: FeatureCode;
  lastSubmitSeq: number;
  liveQuery: string;
  loadedCount: number;
  activeRowId: number | null;
  selectedIds: Set<number>;
  lastCheckedIdx: number | null;
  rows: CalcRow[];
}

const PAGE_SIZE = 12;
const DAY_MS = 24 * 60 * 60 * 1000;
const STORAGE_KEY_SETTINGS = "lukit_calc_settings_v1";
const STORAGE_KEY_HISTORY = "lukit_calc_history_v1";

const lukit = createLukitClient({ bindEscapeKey: false });
const isInLukit = Boolean(
  "__lukitNativeInvoke" in window || (window.parent && window.parent !== window)
);

// ========== 1. 插件状态 ==========
let nextRowId = 1;
const state: AppState = {
  mode: "calculator",
  activeFeature: "calculator",
  lastSubmitSeq: 0,
  liveQuery: "",
  precision: "auto",
  useGrouping: true,
  copyWithGrouping: false,
  maxHistory: 50,
  expireDays: 7,
  loadedCount: PAGE_SIZE,
  activeRowId: null,
  selectedIds: new Set<number>(),
  lastCheckedIdx: null,
  rows: [],
};

// ========== 2. DOM 引用 ==========
const pluginRoot = byId<HTMLElement>("pluginRoot");
const pluginView = byId<HTMLElement>("pluginView");
const livePreviewArea = byId<HTMLElement>("livePreviewArea");
const exprList = byId<HTMLElement>("exprList");
const calcFooter = document.querySelector<HTMLElement>(".calc-footer");
const btnOpenSettings = byId<HTMLButtonElement>("btnOpenSettings");
const btnClearAll = byId<HTMLButtonElement>("btnClearAll");
const clearConfirmGroup = byId<HTMLElement>("clearConfirmGroup");
const btnConfirmClear = byId<HTMLButtonElement>("btnConfirmClear");
const btnCancelClear = byId<HTMLButtonElement>("btnCancelClear");
const selectedCountLabel = byId<HTMLElement>("selectedCountLabel");
const btnCopySummary = byId<HTMLButtonElement>("btnCopySummary");
const summaryValueText = byId<HTMLElement>("summaryValueText");
const btnClearSelection = byId<HTMLButtonElement>("btnClearSelection");

const settingsView = byId<HTMLElement>("settingsView");
const btnBackToCalc = byId<HTMLButtonElement>("btnBackToCalc");
const precisionSeg = byId<HTMLElement>("precisionSeg");
const groupingToggleWrap = byId<HTMLElement>("groupingToggleWrap");
const groupingToggleBtn = byId<HTMLButtonElement>("groupingToggleBtn");
const groupingToggleLabel = byId<HTMLElement>("groupingToggleLabel");
const copyGroupingToggleWrap = byId<HTMLElement>("copyGroupingToggleWrap");
const copyGroupingToggleBtn = byId<HTMLButtonElement>("copyGroupingToggleBtn");
const copyGroupingToggleLabel = byId<HTMLElement>("copyGroupingToggleLabel");
const maxHistorySeg = byId<HTMLElement>("maxHistorySeg");
const expireDaysSeg = byId<HTMLElement>("expireDaysSeg");

// ========== 3. 宿主能力与类型守卫 ==========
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

function extractParamInput(params: unknown): string {
  if (
    params &&
    typeof params === "object" &&
    "input" in params &&
    typeof params.input === "string"
  ) {
    return params.input;
  }
  return "";
}

function resolveFeatureCode(
  featureCode?: string | null,
  route?: string | null
): FeatureCode {
  if (featureCode === "sum" || featureCode === "avg") return featureCode;
  if (route === "sum" || route === "avg") return route;
  return "calculator";
}

function notify(message: string): void {
  if (isInLukit) {
    void lukit.ui.notify(message).catch(() => {});
  }
}

async function copyText(text: string, successMsg?: string): Promise<void> {
  if (!text) return;
  if (isInLukit) {
    try {
      await lukit.clipboard.write(text);
      notify(successMsg || `已复制 ${text}`);
      return;
    } catch {
      // fallback below
    }
  }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      notify(successMsg || `已复制 ${text}`);
      return;
    } catch {
      // fallback below
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
  } catch {
    // ignore
  }
  document.body.removeChild(ta);
  notify(successMsg || `已复制 ${text}`);
}

let saveHistoryTimer: number | null = null;

function scheduleSaveHistory(): void {
  if (saveHistoryTimer !== null) window.clearTimeout(saveHistoryTimer);
  saveHistoryTimer = window.setTimeout(persistHistory, 220);
}

function persistHistory(): void {
  const payload = {
    rows: state.rows.map((r) => ({ expr: r.expr, updatedAt: r.updatedAt })),
  };
  try {
    localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
  if (isInLukit) {
    void lukit.fs.write(payload).catch(() => {});
  }
}

function persistSettings(): void {
  const payload = {
    precision: state.precision,
    useGrouping: state.useGrouping,
    copyWithGrouping: state.copyWithGrouping,
    maxHistory: state.maxHistory,
    expireDays: state.expireDays,
  };
  try {
    localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
  if (isInLukit) {
    void lukit.sync.write(payload).catch(() => {});
  }
}

function applyHistoryObject(obj: unknown): void {
  const parsed = parseHistoryRows(obj);
  if (!parsed) return;
  state.rows = parsed.map((item) => ({
    id: ++nextRowId,
    expr: item.expr,
    updatedAt: item.updatedAt,
  }));
  state.loadedCount = Math.min(PAGE_SIZE, state.rows.length);
}

async function hydrateFromStorage(): Promise<void> {
  try {
    const localS = localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (localS) applySettingsPatch(state, JSON.parse(localS));
  } catch {
    // ignore invalid local cache
  }
  try {
    const localH = localStorage.getItem(STORAGE_KEY_HISTORY);
    if (localH) applyHistoryObject(JSON.parse(localH));
  } catch {
    // ignore invalid local cache
  }

  if (isInLukit) {
    try {
      const synced = await lukit.sync.read();
      if (synced && Object.keys(synced).length > 0) applySettingsPatch(state, synced);
    } catch {
      // ignore sync error
    }
    try {
      const fsData = await lukit.fs.read();
      if (fsData && Array.isArray(fsData.rows)) applyHistoryObject(fsData);
    } catch {
      // ignore fs error
    }
  }

  pruneHistory(false);
  renderMode();
}

// ========== 4. 历史过期清理与上限截断 ==========
function pruneHistory(notifyIfPruned = false): void {
  const beforeCount = state.rows.length;
  const now = Date.now();
  if (state.expireDays > 0) {
    const cutoff = now - state.expireDays * DAY_MS;
    state.rows = state.rows.filter((r) => r.updatedAt >= cutoff);
  }
  if (state.rows.length > state.maxHistory) {
    state.rows = state.rows.slice(0, state.maxHistory);
  }
  const validIdSet = new Set(state.rows.map((r) => r.id));
  state.selectedIds.forEach((id) => {
    if (!validIdSet.has(id)) state.selectedIds.delete(id);
  });
  state.loadedCount = Math.min(
    Math.max(state.loadedCount, PAGE_SIZE),
    Math.max(state.rows.length, 0)
  );
  if (state.rows.length !== beforeCount) {
    scheduleSaveHistory();
    if (notifyIfPruned) {
      notify(`已清理 ${beforeCount - state.rows.length} 条旧记录`);
    }
  }
}

// ========== 5. 渲染各视图 ==========
function renderLivePreview(): void {
  const resolved = resolveInputExpression(state.liveQuery, state.activeFeature);
  if (!resolved) {
    const idleTip =
      state.activeFeature === "sum"
        ? "粘贴数字串自动生成求和算式"
        : state.activeFeature === "avg"
          ? "粘贴数字串自动生成均值算式"
          : "输入算式实时计算";
    livePreviewArea.innerHTML = `<span class="live-placeholder">${idleTip}</span>`;
    return;
  }
  const res = evaluateSingle(resolved);
  if (res.ok) {
    const displayVal = formatNumber(res.value, state.precision, state.useGrouping);
    const copyVal = formatNumber(res.value, state.precision, state.copyWithGrouping);
    livePreviewArea.innerHTML = `
      <button type="button" class="live-result-chip" id="btnCopyLivePreview" data-live-val="${escapeAttr(copyVal)}" title="点击复制 ${escapeAttr(copyVal)}">
        <span class="eq">=</span>
        <span>${displayVal}</span>
      </button>
      <button type="button" class="live-save-btn" id="btnSaveLiveExpr" title="置顶到下方首行 (Enter)">
        <span class="kbd">Enter</span> 置顶
      </button>
    `;
  } else if (!res.empty) {
    livePreviewArea.innerHTML = `<span class="live-error-pill">${escHtml(res.error)}</span>`;
  }
}

function buildRowHtml(row: CalcRow): string {
  const res = evaluateSingle(row.expr);
  const isActive = row.id === state.activeRowId;
  const isChecked = state.selectedIds.has(row.id);
  let pillClass = "expr-result-pill";
  let pillContent = `<span class="eq-sign">=</span> <span>—</span>`;
  let copyVal = "";

  if (res.empty) {
    pillClass += " is-empty";
    pillContent = `<span>—</span>`;
  } else if (res.ok) {
    const displayVal = formatNumber(res.value, state.precision, state.useGrouping);
    copyVal = formatNumber(res.value, state.precision, state.copyWithGrouping);
    pillContent = `<span class="eq-sign">=</span> <span>${displayVal}</span>`;
  } else {
    pillClass += " is-error";
    pillContent = `<span>${escHtml(res.error)}</span>`;
  }

  return `
    <div class="expr-row ${isActive ? "is-active" : ""} ${isChecked ? "is-checked" : ""}" data-row-id="${row.id}">
      <input
        type="text"
        class="expr-input"
        data-row-input="${row.id}"
        value="${escapeAttr(row.expr)}"
        placeholder="输入算式"
        autocomplete="off"
        spellcheck="false"
      />
      <div class="expr-result-col">
        <button
          type="button"
          class="${pillClass}"
          data-copy-result="${escapeAttr(copyVal)}"
          title="${copyVal ? `复制 ${escapeAttr(copyVal)}` : ""}"
        >${pillContent}</button>
        <button type="button" class="row-del-btn" data-del-row="${row.id}" title="删除" aria-label="删除">
          <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">
            <path d="M3.5 3.5L10.5 10.5M10.5 3.5L3.5 10.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
          </svg>
        </button>
      </div>
    </div>
  `;
}

function buildLazySentinelHtml(): string {
  const total = state.rows.length;
  const loaded = Math.min(state.loadedCount, total);
  if (total === 0 || loaded >= total) return "";
  return `<div class="lazy-sentinel" id="lazySentinel">加载更多</div>`;
}

function renderPluginRows(
  preserveFocusId: number | null = null,
  caretPos: number | null = null
): void {
  const total = state.rows.length;
  pluginView.classList.toggle("is-empty-list", total === 0);
  if (total === 0) {
    exprList.innerHTML = "";
    exprList.classList.add("hidden");
    if (calcFooter) calcFooter.classList.add("hidden");
    clearConfirmGroup.classList.add("hidden");
    btnClearAll.classList.add("hidden");
    updateFooterSummary();
    return;
  }
  exprList.classList.remove("hidden");
  if (calcFooter) calcFooter.classList.remove("hidden");
  if (clearConfirmGroup.classList.contains("hidden")) {
    btnClearAll.classList.remove("hidden");
  }
  const visibleCount = Math.min(state.loadedCount, total);
  const visibleRows = state.rows.slice(0, visibleCount);
  exprList.innerHTML = visibleRows.map(buildRowHtml).join("") + buildLazySentinelHtml();
  updateFooterSummary();

  if (preserveFocusId !== null) {
    const inp = exprList.querySelector<HTMLInputElement>(
      `input[data-row-input="${preserveFocusId}"]`
    );
    if (inp) {
      inp.focus();
      if (typeof caretPos === "number") inp.setSelectionRange(caretPos, caretPos);
    }
  }
}

function loadMoreRows(): void {
  const total = state.rows.length;
  if (state.loadedCount >= total) return;
  const start = state.loadedCount;
  const end = Math.min(start + PAGE_SIZE, total);
  state.loadedCount = end;

  const oldSentinel = document.getElementById("lazySentinel");
  if (oldSentinel) oldSentinel.remove();

  const fragHtml =
    state.rows.slice(start, end).map(buildRowHtml).join("") + buildLazySentinelHtml();
  exprList.insertAdjacentHTML("beforeend", fragHtml);
  updateFooterSummary();
}

function updateFooterSummary(): void {
  const selectedRows = state.rows.filter((r) => state.selectedIds.has(r.id));
  const selectedCount = selectedRows.length;
  let sumVal = 0;
  for (const row of selectedRows) {
    const res = evaluateSingle(row.expr);
    if (res.ok) sumVal += res.value;
  }
  const cleanSum = cleanFloat(sumVal);
  const displaySum = formatNumber(cleanSum, state.precision, state.useGrouping);
  const copySum = formatNumber(cleanSum, state.precision, state.copyWithGrouping);

  selectedCountLabel.textContent = `已选 ${selectedCount} 条 · 合计`;
  summaryValueText.textContent = displaySum;
  btnCopySummary.dataset.summaryVal = selectedCount > 0 ? copySum : "";
  btnClearSelection.classList.toggle("hidden", selectedCount === 0);
}

function updateSingleRowResultInPlace(rowId: number): void {
  const row = state.rows.find((r) => r.id === rowId);
  const rowEl = exprList.querySelector<HTMLElement>(`.expr-row[data-row-id="${rowId}"]`);
  if (!row || !rowEl) return;
  const pill = rowEl.querySelector<HTMLButtonElement>(".expr-result-pill");
  if (!pill) return;

  const res = evaluateSingle(row.expr);
  if (res.empty) {
    pill.className = "expr-result-pill is-empty";
    pill.innerHTML = `<span>—</span>`;
    pill.dataset.copyResult = "";
    pill.title = "";
  } else if (res.ok) {
    const displayVal = formatNumber(res.value, state.precision, state.useGrouping);
    const copyVal = formatNumber(res.value, state.precision, state.copyWithGrouping);
    pill.className = "expr-result-pill";
    pill.innerHTML = `<span class="eq-sign">=</span> <span>${displayVal}</span>`;
    pill.dataset.copyResult = copyVal;
    pill.title = `复制 ${copyVal}`;
  } else {
    pill.className = "expr-result-pill is-error";
    pill.innerHTML = `<span>${escHtml(res.error)}</span>`;
    pill.dataset.copyResult = "";
    pill.title = "";
  }
  updateFooterSummary();
}

function focusRowInput(rowId: number | null, atEnd = true): void {
  if (rowId === null) return;
  const inp = exprList.querySelector<HTMLInputElement>(
    `input[data-row-input="${rowId}"]`
  );
  if (inp) {
    inp.focus();
    if (atEnd) {
      const len = inp.value.length;
      inp.setSelectionRange(len, len);
    }
  }
}

function prependRow(exprText = "", showNotify = false): void {
  const trimmed = String(exprText || "").trim();
  if (trimmed) {
    const existingIdx = state.rows.findIndex((r) => r.expr.trim() === trimmed);
    if (existingIdx !== -1) {
      const [existing] = state.rows.splice(existingIdx, 1);
      existing.updatedAt = Date.now();
      state.rows.unshift(existing);
      state.activeRowId = existing.id;
      pruneHistory(false);
      scheduleSaveHistory();
      if (state.mode !== "calculator") {
        state.mode = "calculator";
        renderMode();
      } else {
        renderLivePreview();
        renderPluginRows();
      }
      exprList.scrollTop = 0;
      if (showNotify) notify("已置顶");
      return;
    }
  }
  const newId = ++nextRowId;
  state.rows.unshift({ id: newId, expr: trimmed, updatedAt: Date.now() });
  state.loadedCount = Math.min(
    Math.max(state.loadedCount + 1, PAGE_SIZE),
    state.rows.length
  );
  pruneHistory(false);
  scheduleSaveHistory();
  state.activeRowId = newId;
  if (state.mode !== "calculator") {
    state.mode = "calculator";
    renderMode();
  } else {
    renderLivePreview();
    renderPluginRows();
  }
  exprList.scrollTop = 0;
  if (showNotify) notify("已置顶");
}

function commitLiveQuery(
  overrideRaw: string | null = null,
  showNotify = false,
  featureOverride: FeatureCode | null = null
): boolean {
  const raw = overrideRaw !== null ? overrideRaw : state.liveQuery;
  const expr = resolveInputExpression(raw, featureOverride ?? state.activeFeature);
  if (!expr) return false;
  state.liveQuery = "";
  state.activeFeature = "calculator";
  if (isInLukit) {
    lukit.input.clear({ silent: true, focus: true });
  }
  prependRow(expr, showNotify);
  syncHostPlaceholder();
  return true;
}

function deleteRow(rowId: number): void {
  const idx = state.rows.findIndex((r) => r.id === rowId);
  if (idx === -1) return;
  state.rows.splice(idx, 1);
  state.selectedIds.delete(rowId);
  state.loadedCount = Math.min(state.loadedCount, state.rows.length);
  if (state.rows.length > 0) {
    const nextIdx = Math.max(0, Math.min(idx, state.rows.length - 1));
    state.activeRowId = state.rows[nextIdx].id;
  } else {
    state.activeRowId = null;
  }
  scheduleSaveHistory();
  renderPluginRows();
}

function renderSettingsState(): void {
  precisionSeg.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.precision === state.precision);
  });
  groupingToggleBtn.classList.toggle("is-on", state.useGrouping);
  groupingToggleWrap.setAttribute("aria-checked", String(state.useGrouping));
  groupingToggleLabel.textContent = state.useGrouping ? "开" : "关";

  copyGroupingToggleBtn.classList.toggle("is-on", state.copyWithGrouping);
  copyGroupingToggleWrap.setAttribute("aria-checked", String(state.copyWithGrouping));
  copyGroupingToggleLabel.textContent = state.copyWithGrouping ? "开" : "关";

  maxHistorySeg.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((btn) => {
    btn.classList.toggle(
      "active",
      Number.parseInt(btn.dataset.max ?? "", 10) === state.maxHistory
    );
  });
  expireDaysSeg.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((btn) => {
    btn.classList.toggle(
      "active",
      Number.parseInt(btn.dataset.days ?? "", 10) === state.expireDays
    );
  });
}

function syncHostPlaceholder(): void {
  if (!isInLukit) return;
  if (state.mode === "settings") {
    lukit.input.setPlaceholder("按 Esc 返回计算器");
  } else if (state.activeFeature === "sum") {
    lukit.input.setPlaceholder("粘贴数字串，自动生成求和算式");
  } else if (state.activeFeature === "avg") {
    lukit.input.setPlaceholder("粘贴数字串，自动生成均值算式");
  } else {
    lukit.input.setPlaceholder("输入算式，回车置顶");
  }
}

function renderMode(): void {
  const isCalc = state.mode === "calculator";
  const isSettings = state.mode === "settings";

  pluginView.classList.toggle("hidden", !isCalc);
  settingsView.classList.toggle("hidden", !isSettings);

  syncHostPlaceholder();

  if (isCalc) {
    renderLivePreview();
    renderPluginRows();
  } else if (isSettings) {
    renderSettingsState();
  }
}

// ========== 6. 路由与宿主事件接入（Protocol v2） ==========
function handleIncomingPayload(rawPayload: string, featureCode: FeatureCode): boolean {
  const trimmed = rawPayload.trim();
  if (!trimmed) return false;

  if (featureCode === "sum" || featureCode === "avg") {
    const expr = buildAggregateExpression(trimmed, featureCode);
    if (expr) {
      state.mode = "calculator";
      state.activeFeature = "calculator";
      state.liveQuery = expr;
      if (isInLukit) {
        lukit.input.set(expr, { silent: true, focus: true });
      }
      renderMode();
      return true;
    }
    return false;
  }

  if (isMathExpression(trimmed)) {
    state.mode = "calculator";
    state.activeFeature = "calculator";
    state.liveQuery = trimmed;
    if (isInLukit) {
      lukit.input.set(trimmed, { silent: true, focus: true });
    }
    renderMode();
    return true;
  }
  return false;
}

bindLukitTheme(lukit);

if (isInLukit) {
  lukit.input.configure({
    debounceMs: 0,
    emitDuringComposition: false,
    forwardKeys: ["ArrowDown"],
  });
  lukit.window.observeAutoHeight(pluginRoot, { minHeight: 46, maxHeight: 460 });
}

lukit.onEnter((ev: HostEnterEvent) => {
  if (ev.route === "settings" || ev.featureCode === "settings") {
    state.mode = "settings";
    renderMode();
    return;
  }

  state.mode = "calculator";
  const feat = resolveFeatureCode(ev.featureCode, ev.route);
  state.activeFeature = feat;

  const attText = extractAttachmentText(ev.attachment);
  const inputVal = ev.input && typeof ev.input.value === "string" ? ev.input.value : "";
  const paramInput = extractParamInput(ev.params);
  const rawPayload = attText || paramInput || inputVal;

  if (handleIncomingPayload(rawPayload, feat)) {
    return;
  }

  state.liveQuery = inputVal;
  renderMode();
});

lukit.onInput((value: string) => {
  state.liveQuery = typeof value === "string" ? value : "";
  if (state.mode !== "settings") {
    state.mode = "calculator";
    renderLivePreview();
  }
});

lukit.input.onSubmit((event: HostInputSubmitEvent) => {
  if (typeof event.seq === "number" && event.seq > 0) {
    if (event.seq === state.lastSubmitSeq) return;
    state.lastSubmitSeq = event.seq;
  }
  const raw = typeof event.value === "string" ? event.value : "";
  const feat: FeatureCode =
    event.featureCode === "sum" || event.featureCode === "avg"
      ? event.featureCode
      : state.activeFeature;
  if (!raw.trim() && !state.liveQuery.trim()) return;
  commitLiveQuery(raw.trim() ? raw : null, false, feat);
});

lukit.input.onKeyDown((event: HostInputKeyEvent) => {
  if (state.mode !== "calculator") return;
  if (event.key === "ArrowDown" && state.rows.length > 0) {
    state.activeRowId = state.rows[0].id;
    focusRowInput(state.activeRowId, true);
  }
});

lukit.onRouteChange((event: PluginRouteEvent) => {
  if (event.route === "settings" || event.pageId === "settings") {
    state.mode = "settings";
    renderMode();
    return;
  }
  state.mode = "calculator";
  state.activeFeature = resolveFeatureCode(event.pageId, event.route);
  const paramInput = extractParamInput(event.params);
  if (!handleIncomingPayload(paramInput, state.activeFeature)) {
    renderMode();
  }
});

lukit.onLifecycle((ev: HostLifecycleEvent) => {
  if (ev.state === "hidden") {
    clearConfirmGroup.classList.add("hidden");
    if (state.rows.length > 0) btnClearAll.classList.remove("hidden");
  } else if (ev.state === "shown") {
    pruneHistory(false);
    renderMode();
  }
});

// ========== 7. UI 事件绑定 ==========
livePreviewArea.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const chip = e.target.closest<HTMLElement>("#btnCopyLivePreview");
  if (chip && chip.dataset.liveVal) {
    void copyText(chip.dataset.liveVal, `已复制 ${chip.dataset.liveVal}`);
    return;
  }
  const saveBtn = e.target.closest("#btnSaveLiveExpr");
  if (saveBtn) {
    commitLiveQuery(null, true);
  }
});

exprList.addEventListener("scroll", () => {
  if (state.loadedCount >= state.rows.length) return;
  if (exprList.scrollTop + exprList.clientHeight >= exprList.scrollHeight - 48) {
    loadMoreRows();
  }
});

exprList.addEventListener("input", (e) => {
  if (!(e.target instanceof Element)) return;
  const inp = e.target.closest<HTMLInputElement>("input[data-row-input]");
  if (!inp || !inp.dataset.rowInput) return;
  const rowId = Number.parseInt(inp.dataset.rowInput, 10);
  const row = state.rows.find((r) => r.id === rowId);
  if (row) {
    row.expr = inp.value;
    row.updatedAt = Date.now();
    updateSingleRowResultInPlace(rowId);
    scheduleSaveHistory();
  }
});

exprList.addEventListener("focusin", (e) => {
  if (!(e.target instanceof Element)) return;
  const rowEl = e.target.closest<HTMLElement>(".expr-row");
  if (!rowEl || !rowEl.dataset.rowId) return;
  const rowId = Number.parseInt(rowEl.dataset.rowId, 10);
  if (state.activeRowId !== rowId) {
    state.activeRowId = rowId;
    exprList.querySelectorAll<HTMLElement>(".expr-row").forEach((el) => {
      el.classList.toggle(
        "is-active",
        Number.parseInt(el.dataset.rowId ?? "", 10) === rowId
      );
    });
  }
});

exprList.addEventListener("keydown", (e) => {
  if (!(e.target instanceof Element)) return;
  const inp = e.target.closest<HTMLInputElement>("input[data-row-input]");
  if (!inp || !inp.dataset.rowInput) return;
  const rowId = Number.parseInt(inp.dataset.rowInput, 10);
  const idx = state.rows.findIndex((r) => r.id === rowId);

  if (e.key === "Enter") {
    e.preventDefault();
    prependRow("", false);
    focusRowInput(state.activeRowId, true);
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    if (idx < Math.min(state.loadedCount, state.rows.length) - 1) {
      state.activeRowId = state.rows[idx + 1].id;
      focusRowInput(state.activeRowId, true);
    } else if (state.loadedCount < state.rows.length) {
      loadMoreRows();
      const nextRow = state.rows[idx + 1];
      if (nextRow) {
        state.activeRowId = nextRow.id;
        focusRowInput(state.activeRowId, true);
      }
    }
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    if (idx > 0) {
      state.activeRowId = state.rows[idx - 1].id;
      focusRowInput(state.activeRowId, true);
    } else if (isInLukit) {
      lukit.input.focus();
    }
  } else if (e.key === "Backspace" && inp.value === "") {
    e.preventDefault();
    deleteRow(rowId);
  }
});

exprList.addEventListener("mousedown", (e) => {
  if (!(e.target instanceof Element)) return;
  if (
    e.target.closest("[data-copy-result]") ||
    e.target.closest("[data-del-row]") ||
    e.target.closest("#lazySentinel")
  ) {
    return;
  }
  const rowEl = e.target.closest<HTMLElement>(".expr-row");
  if (!rowEl || !rowEl.dataset.rowId) return;
  const rowId = Number.parseInt(rowEl.dataset.rowId, 10);
  const idx = state.rows.findIndex((r) => r.id === rowId);
  if (idx === -1) return;

  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    if (state.selectedIds.has(rowId)) state.selectedIds.delete(rowId);
    else state.selectedIds.add(rowId);
    state.lastCheckedIdx = idx;
    renderPluginRows();
  } else if (e.shiftKey) {
    e.preventDefault();
    const anchor = typeof state.lastCheckedIdx === "number" ? state.lastCheckedIdx : idx;
    const start = Math.min(anchor, idx);
    const end = Math.max(anchor, idx);
    state.selectedIds.clear();
    for (let i = start; i <= end; i += 1) {
      state.selectedIds.add(state.rows[i].id);
    }
    renderPluginRows();
  } else {
    state.selectedIds.clear();
    state.selectedIds.add(rowId);
    exprList.querySelectorAll<HTMLElement>(".expr-row").forEach((el) => {
      el.classList.toggle(
        "is-checked",
        Number.parseInt(el.dataset.rowId ?? "", 10) === rowId
      );
    });
    updateFooterSummary();
    state.lastCheckedIdx = idx;
  }
});

exprList.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  if (e.target.closest("#lazySentinel")) {
    loadMoreRows();
    return;
  }
  const copyPill = e.target.closest<HTMLElement>("[data-copy-result]");
  if (copyPill && copyPill.dataset.copyResult) {
    void copyText(copyPill.dataset.copyResult, `已复制 ${copyPill.dataset.copyResult}`);
    return;
  }
  const delBtn = e.target.closest<HTMLElement>("[data-del-row]");
  if (delBtn && delBtn.dataset.delRow) {
    deleteRow(Number.parseInt(delBtn.dataset.delRow, 10));
  }
});

// 单击算式项和右下角汇总栏以外的其他区域时，立即清除选中效果
document.addEventListener("mousedown", (e) => {
  if (state.mode !== "calculator" || state.selectedIds.size === 0) return;
  if (
    e.target instanceof Element &&
    (e.target.closest(".expr-row") || e.target.closest(".summary-bar"))
  ) {
    return;
  }
  state.selectedIds.clear();
  state.lastCheckedIdx = null;
  exprList
    .querySelectorAll<HTMLElement>(".expr-row.is-checked")
    .forEach((el) => el.classList.remove("is-checked"));
  updateFooterSummary();
});

// 全局键盘事件：Enter 提交顶部预览算式；Esc 返回或退出
window.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && state.mode === "calculator") {
    if (
      document.activeElement &&
      document.activeElement.matches("input[data-row-input]")
    ) {
      return;
    }
    if (state.liveQuery.trim()) {
      e.preventDefault();
      commitLiveQuery(null, false);
    }
    return;
  }
  if (e.key === "Escape") {
    e.preventDefault();
    if (state.mode === "settings") {
      state.mode = "calculator";
      renderMode();
    } else if (isInLukit) {
      lukit.escape();
    }
  }
});

// 清空确认
btnClearAll.addEventListener("click", () => {
  btnClearAll.classList.add("hidden");
  clearConfirmGroup.classList.remove("hidden");
});

btnCancelClear.addEventListener("click", () => {
  clearConfirmGroup.classList.add("hidden");
  btnClearAll.classList.remove("hidden");
});

btnConfirmClear.addEventListener("click", () => {
  clearConfirmGroup.classList.add("hidden");
  btnClearAll.classList.remove("hidden");
  state.rows = [];
  state.selectedIds.clear();
  state.loadedCount = 0;
  state.activeRowId = null;
  persistHistory();
  renderPluginRows();
  notify("已清空");
});

btnOpenSettings.addEventListener("click", () => {
  state.mode = "settings";
  renderMode();
});

btnBackToCalc.addEventListener("click", () => {
  state.mode = "calculator";
  renderMode();
});

btnCopySummary.addEventListener("click", () => {
  const val = btnCopySummary.dataset.summaryVal;
  if (val) void copyText(val, `已复制 ${val}`);
  else notify("请先选择算式");
});

btnClearSelection.addEventListener("click", () => {
  state.selectedIds.clear();
  state.lastCheckedIdx = null;
  renderPluginRows();
});

// 设置页交互
precisionSeg.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const btn = e.target.closest<HTMLButtonElement>(".seg-btn");
  if (!btn || !isPrecisionMode(btn.dataset.precision)) return;
  state.precision = btn.dataset.precision;
  renderSettingsState();
  persistSettings();
  notify(`小数位数：${btn.textContent ?? ""}`);
});

function toggleGrouping(): void {
  state.useGrouping = !state.useGrouping;
  renderSettingsState();
  persistSettings();
  notify(state.useGrouping ? "千分位已开启" : "千分位已关闭");
}

groupingToggleWrap.addEventListener("click", toggleGrouping);
groupingToggleWrap.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    toggleGrouping();
  }
});

function toggleCopyGrouping(): void {
  state.copyWithGrouping = !state.copyWithGrouping;
  renderSettingsState();
  persistSettings();
  notify(state.copyWithGrouping ? "复制保留千分位" : "复制纯数字");
}

copyGroupingToggleWrap.addEventListener("click", toggleCopyGrouping);
copyGroupingToggleWrap.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    toggleCopyGrouping();
  }
});

maxHistorySeg.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const btn = e.target.closest<HTMLButtonElement>(".seg-btn");
  if (!btn || !btn.dataset.max) return;
  const parsed = Number.parseInt(btn.dataset.max, 10);
  if (!Number.isFinite(parsed)) return;
  state.maxHistory = parsed;
  pruneHistory(true);
  renderSettingsState();
  persistSettings();
  notify(`最大保留 ${state.maxHistory} 条`);
});

expireDaysSeg.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const btn = e.target.closest<HTMLButtonElement>(".seg-btn");
  if (!btn || !btn.dataset.days) return;
  const parsed = Number.parseInt(btn.dataset.days, 10);
  if (!Number.isFinite(parsed)) return;
  state.expireDays = parsed;
  pruneHistory(true);
  renderSettingsState();
  persistSettings();
  notify(`自动清理周期：${state.expireDays} 天`);
});

// ========== 8. 初始化 ==========
void hydrateFromStorage();
