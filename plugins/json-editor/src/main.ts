import "@lukit-plugins/shared/tokens.css";
import "./style.css";

import { createLukitClient } from "@taolito/lukit-plugin-sdk";
import { applyLukitTheme, bindLukitTheme, byId } from "@lukit-plugins/shared";
import { computeFoldRanges, renderCodeView, type FoldRange } from "./editor";
import {
  DEFAULT_SETTINGS,
  JsonSyntaxError,
  SETTINGS_STORAGE_KEY,
  byteLength,
  countKeys,
  decodeUnicodeEscapes,
  encodeUnicodeNonAscii,
  evaluateJSONPath,
  formatBytes,
  indentLabel,
  isRecord,
  looksLikeJavaToString,
  looksLikeJsonPayload,
  normalizeSettings,
  parseJSON5,
  parseJavaToString,
  sortKeysDeep,
  type EditorSettings,
  type IndentValue,
  type JsonValue,
  type ParseErrorInfo,
} from "./json-utils";
import { collectCollapsePaths, renderTreeView } from "./tree-view";

type ViewMode = "code" | "tree";

interface EditorState {
  rawText: string;
  parsedOk: boolean;
  parsedValue: JsonValue;
  json5Features: string[];
  error: ParseErrorInfo | null;
  viewMode: ViewMode;
  settingsOpen: boolean;
  indent: IndentValue;
  wordWrap: boolean;
  autoSortOnFormat: boolean;
  searchQuery: string;
  selectedPath: string;
  selectedValue: JsonValue;
  lastLoadedHostPayload: string;
  collapsedPaths: Set<string>;
  foldRanges: Map<number, FoldRange>;
  foldedLines: Set<number>;
}

interface LukitJsonEditorHook {
  setEditorText: (newText: string) => void;
  setViewMode: (mode: ViewMode) => void;
  setSettingsOpen: (open: boolean) => void;
  setActiveFeatureCode: (code: string) => void;
  getActiveFeatureCode: () => string;
  toggleFoldAtLine: (ln: number) => void;
  handleHostInput: (rawValue: string, featureOverride?: string) => void;
  doMinifyCopy: () => Promise<void>;
  applyThemePayload: typeof applyLukitTheme;
}

declare global {
  interface Window {
    __LUKIT_JSON_EDITOR__?: LukitJsonEditorHook;
  }
}

/* ------------------------------------------------------------
 * 0. Lukit SDK Initialization & Feature Routing
 * ------------------------------------------------------------ */
let activeFeatureCode = "json-editor";

function isJavaToJsonEntry(): boolean {
  return activeFeatureCode === "java-to-json";
}

const lukit = createLukitClient({ defaultTimeoutMs: 10000, bindEscapeKey: false });
bindLukitTheme(lukit);

/* ------------------------------------------------------------
 * 1. Clipboard & Synced Settings
 * ------------------------------------------------------------ */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await lukit.clipboard.write(text);
    return true;
  } catch {
    // Fall through to browser clipboard APIs.
  }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback.
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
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

async function readClipboard(): Promise<string> {
  try {
    const res = await lukit.clipboard.read();
    if (res && typeof res.text === "string") return res.text;
  } catch {
    // Fall through to browser clipboard API.
  }
  try {
    if (navigator.clipboard && navigator.clipboard.readText) {
      return await navigator.clipboard.readText();
    }
  } catch {
    // Ignore clipboard permission errors.
  }
  return "";
}

function loadLocalSettings(): EditorSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    return raw ? normalizeSettings(JSON.parse(raw)) : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

const initialSettings = loadLocalSettings();

const state: EditorState = {
  rawText: "",
  parsedOk: false,
  parsedValue: null,
  json5Features: [],
  error: null,
  viewMode: "code",
  settingsOpen: false,
  indent: initialSettings.indent,
  wordWrap: initialSettings.wordWrap,
  autoSortOnFormat: initialSettings.autoSortOnFormat,
  searchQuery: "",
  selectedPath: "$",
  selectedValue: null,
  lastLoadedHostPayload: "",
  collapsedPaths: new Set(),
  foldRanges: new Map(),
  foldedLines: new Set(),
};

async function hydrateSyncedSettings(): Promise<void> {
  try {
    const data = await lukit.sync.read();
    if (isRecord(data) && Object.keys(data).length > 0) {
      const merged = normalizeSettings(data);
      state.indent = merged.indent;
      state.wordWrap = merged.wordWrap;
      state.autoSortOnFormat = merged.autoSortOnFormat;
      syncSettingsUI();
    }
  } catch {
    // Ignore sync errors when offline or unconfigured.
  }
}

function persistSettings(): void {
  const payload = {
    indent: state.indent,
    wordWrap: state.wordWrap,
    autoSortOnFormat: state.autoSortOnFormat,
  };
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors.
  }
  void lukit.sync.write(payload).catch(() => {});
}

/* ------------------------------------------------------------
 * 2. DOM References
 * ------------------------------------------------------------ */
const el = {
  mainPanel: byId("mainPanel"),
  settingsPanel: byId("settingsPanel"),
  btnOpenSettings: byId<HTMLButtonElement>("btnOpenSettings"),
  btnBackFromSettings: byId<HTMLButtonElement>("btnBackFromSettings"),
  tabCode: byId<HTMLButtonElement>("tabCode"),
  tabTree: byId<HTMLButtonElement>("tabTree"),
  indentBtns: document.querySelectorAll<HTMLButtonElement>(".indent-opt"),
  toggleWordWrap: byId<HTMLButtonElement>("toggleWordWrap"),
  lblWrapToggle: byId("lblWrapToggle"),
  toggleAutoSort: byId<HTMLButtonElement>("toggleAutoSort"),
  lblSortToggle: byId("lblSortToggle"),
  btnFormat: byId<HTMLButtonElement>("btnFormat"),
  btnMinifyCopy: byId<HTMLButtonElement>("btnMinifyCopy"),
  btnEscapeCopy: byId<HTMLButtonElement>("btnEscapeCopy"),
  btnUnescape: byId<HTMLButtonElement>("btnUnescape"),
  btnMore: byId<HTMLButtonElement>("btnMore"),
  moreMenu: byId("moreMenu"),
  actSortKeys: byId<HTMLButtonElement>("actSortKeys"),
  actToStrict: byId<HTMLButtonElement>("actToStrict"),
  actJavaToJson: byId<HTMLButtonElement>("actJavaToJson"),
  actUnicodeDecode: byId<HTMLButtonElement>("actUnicodeDecode"),
  actUnicodeEncode: byId<HTMLButtonElement>("actUnicodeEncode"),
  actPasteClipboard: byId<HTMLButtonElement>("actPasteClipboard"),
  actClear: byId<HTMLButtonElement>("actClear"),
  queryBanner: byId("queryBanner"),
  queryBadge: byId("queryBadge"),
  queryPreview: byId("queryPreview"),
  btnCopyQueryResult: byId<HTMLButtonElement>("btnCopyQueryResult"),
  codeView: byId("codeView"),
  treeView: byId("treeView"),
  lineGutter: byId("lineGutter"),
  editorStage: byId("editorStage"),
  editorHighlight: byId<HTMLPreElement>("editorHighlight"),
  editorTextarea: byId<HTMLTextAreaElement>("editorTextarea"),
  btnFoldToggleAll: byId<HTMLButtonElement>("btnFoldToggleAll"),
  btnToggleWrap: byId<HTMLButtonElement>("btnToggleWrap"),
  btnCopyRaw: byId<HTMLButtonElement>("btnCopyRaw"),
  diagnosticBar: byId("diagnosticBar"),
  diagnosticText: byId("diagnosticText"),
  btnJumpError: byId<HTMLButtonElement>("btnJumpError"),
  treeBreadcrumb: byId("treeBreadcrumb"),
  treeScroll: byId("treeScroll"),
  btnCopyPath: byId<HTMLButtonElement>("btnCopyPath"),
  btnCopyNode: byId<HTMLButtonElement>("btnCopyNode"),
  btnExpandAll: byId<HTMLButtonElement>("btnExpandAll"),
  btnCollapseAll: byId<HTMLButtonElement>("btnCollapseAll"),
  statusPill: byId("statusPill"),
  featureTags: byId("featureTags"),
  statIndentBtn: byId<HTMLButtonElement>("statIndentBtn"),
  statBytes: byId("statBytes"),
  statNodes: byId("statNodes"),
  statCursor: byId("statCursor"),
};

const codeEls = {
  lineGutter: el.lineGutter,
  editorStage: el.editorStage,
  editorHighlight: el.editorHighlight,
  editorTextarea: el.editorTextarea,
  btnFoldToggleAll: el.btnFoldToggleAll,
  diagnosticBar: el.diagnosticBar,
  diagnosticText: el.diagnosticText,
};

const treeEls = {
  treeBreadcrumb: el.treeBreadcrumb,
  treeScroll: el.treeScroll,
};

const treeCallbacks = {
  onCopyText: writeClipboard,
};

function updatePlaceholderForFeature(): void {
  el.editorTextarea.placeholder = isJavaToJsonEntry()
    ? "当前为「Java转Json」入口：粘贴 Java toString() 自动转换，或直接编辑 JSON / JSON5..."
    : "在此粘贴或输入 JSON / JSON5（支持注释与尾逗号）...";
}

function setActiveFeatureCode(code: string): void {
  const normalized = code.trim() ? code.trim() : "json-editor";
  if (normalized !== activeFeatureCode) {
    activeFeatureCode = normalized;
    state.lastLoadedHostPayload = "";
    updatePlaceholderForFeature();
  }
}

(function detectInitialFeatureCode() {
  try {
    const ctx = lukit.getWindowContext();
    if (typeof ctx.featureCode === "string" && ctx.featureCode.trim()) {
      setActiveFeatureCode(ctx.featureCode);
      return;
    }
  } catch {
    // Ignore context errors outside host iframe.
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("feature") || params.get("featureCode");
    if (q && q.trim()) setActiveFeatureCode(q);
  } catch {
    // Ignore invalid URL search strings.
  }
})();

/* ------------------------------------------------------------
 * 3. UI Helpers & Render Pipeline
 * ------------------------------------------------------------ */
function flashButtonCopied(btn: HTMLButtonElement, label: string): void {
  const original = btn.innerHTML;
  btn.classList.add("copied");
  btn.textContent = `✓ ${label}`;
  window.setTimeout(() => {
    btn.classList.remove("copied");
    btn.innerHTML = original;
  }, 1300);
}

function syncSettingsUI(): void {
  el.indentBtns.forEach((btn) => {
    const v = btn.getAttribute("data-indent");
    const active = (v === "tab" && state.indent === "\t") || Number(v) === state.indent;
    btn.classList.toggle("active", active);
  });
  el.statIndentBtn.textContent = `缩进：${indentLabel(state.indent)}`;
  const tabSize = state.indent === "\t" ? 4 : state.indent;
  el.editorHighlight.style.tabSize = String(tabSize);
  el.editorTextarea.style.tabSize = String(tabSize);

  el.editorStage.classList.toggle("wrap-on", state.wordWrap);
  el.btnToggleWrap.classList.toggle("active", state.wordWrap);
  el.toggleWordWrap.setAttribute("aria-checked", String(state.wordWrap));
  el.lblWrapToggle.textContent = state.wordWrap ? "开" : "关";

  el.toggleAutoSort.setAttribute("aria-checked", String(state.autoSortOnFormat));
  el.lblSortToggle.textContent = state.autoSortOnFormat ? "开" : "关";
}

function closePopover(): void {
  el.moreMenu.classList.remove("open");
  el.btnMore.setAttribute("aria-expanded", "false");
}

function setSettingsOpen(open: boolean): void {
  state.settingsOpen = open;
  el.mainPanel.classList.toggle("hidden", open);
  el.settingsPanel.classList.toggle("active", open);
  if (open) closePopover();
}

function renderCode(): void {
  renderCodeView(codeEls, state);
}

function renderTree(): void {
  renderTreeView(treeEls, state, treeCallbacks);
}

function toggleFoldAtLine(ln: number): void {
  if (!state.foldRanges.has(ln)) return;
  if (state.foldedLines.has(ln)) state.foldedLines.delete(ln);
  else state.foldedLines.add(ln);
  renderCode();
}

let lastQueryExtractedText = "";

function renderQueryBanner(): void {
  const q = state.searchQuery.trim();
  if (!q || !state.parsedOk) {
    el.queryBanner.classList.remove("visible");
    return;
  }
  const isExplicitPath = q.startsWith("$") || q.startsWith(".") || q.startsWith("[");
  const pathRes = evaluateJSONPath(state.parsedValue, q);
  if (pathRes.ok) {
    el.queryBanner.classList.add("visible");
    el.queryBadge.textContent = "路径命中";
    lastQueryExtractedText =
      typeof pathRes.value === "string"
        ? pathRes.value
        : JSON.stringify(pathRes.value, null, state.indent);
    el.queryPreview.textContent =
      typeof pathRes.value === "string"
        ? `"${pathRes.value}"`
        : JSON.stringify(pathRes.value);
    el.btnCopyQueryResult.style.display = "inline-flex";
    return;
  }
  if (isExplicitPath) {
    el.queryBanner.classList.add("visible");
    el.queryBadge.textContent = "路径查询";
    el.queryPreview.textContent = pathRes.error || "未命中路径";
    el.btnCopyQueryResult.style.display = "none";
    lastQueryExtractedText = "";
    return;
  }
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = state.rawText.match(new RegExp(escaped, "gi"));
  const count = matches ? matches.length : 0;
  el.queryBanner.classList.add("visible");
  el.queryBadge.textContent = "关键词检索";
  el.queryPreview.textContent =
    count > 0 ? `找到 ${count} 处匹配 "${q}"` : `未找到包含 "${q}" 的内容`;
  el.btnCopyQueryResult.style.display = "none";
  lastQueryExtractedText = "";
}

function renderStatusBar(): void {
  const rawBytes = byteLength(state.rawText);
  if (!state.rawText.trim()) {
    el.statusPill.className = "status-pill json5";
    el.statusPill.textContent = "等待输入";
    el.featureTags.textContent = "支持标准 JSON 与 JSON5 注释";
    el.statBytes.innerHTML = "<strong>0 B</strong>";
    el.statNodes.innerHTML = "<strong>0</strong> 键";
    return;
  }
  if (state.parsedOk) {
    const minBytes = byteLength(JSON.stringify(state.parsedValue));
    const savedPct = rawBytes > 0 ? Math.max(0, Math.round((1 - minBytes / rawBytes) * 100)) : 0;
    if (state.json5Features.length > 0) {
      el.statusPill.className = "status-pill json5";
      el.statusPill.textContent = "✓ JSON5 兼容";
      el.featureTags.textContent = `已识别：${state.json5Features.slice(0, 3).join(" · ")}`;
    } else {
      el.statusPill.className = "status-pill ok";
      el.statusPill.textContent = "✓ 标准 JSON";
      el.featureTags.textContent = "RFC 8259 校验通过";
    }
    el.statBytes.innerHTML =
      `<strong>${formatBytes(rawBytes)}</strong> → 压缩 ${formatBytes(minBytes)}${savedPct > 0 ? ` (-${savedPct}%)` : ""}`;
    el.statNodes.innerHTML = `<strong>${countKeys(state.parsedValue)}</strong> 键`;
  } else if (state.error) {
    el.statusPill.className = "status-pill err";
    el.statusPill.textContent = "✕ 语法错误";
    el.featureTags.textContent = `第 ${state.error.line} 行，第 ${state.error.column} 列`;
    el.statBytes.innerHTML = `<strong>${formatBytes(rawBytes)}</strong>`;
    el.statNodes.innerHTML = "--";
  }
}

function updateCursorStat(): void {
  const pos = el.editorTextarea.selectionStart || 0;
  const lines = state.rawText.slice(0, pos).split("\n");
  el.statCursor.textContent = `行 ${lines.length}, 列 ${lines[lines.length - 1].length + 1}`;
}

function renderAll(): void {
  renderCode();
  if (state.viewMode === "tree") renderTree();
  renderQueryBanner();
  renderStatusBar();
  updateCursorStat();
}

function parseAndUpdate(): void {
  const txt = state.rawText;
  state.foldRanges = computeFoldRanges(txt);
  for (const ln of Array.from(state.foldedLines)) {
    if (!state.foldRanges.has(ln)) state.foldedLines.delete(ln);
  }

  if (!txt.trim()) {
    state.parsedOk = false;
    state.parsedValue = null;
    state.json5Features = [];
    state.error = null;
  } else {
    try {
      const res = parseJSON5(txt);
      state.parsedOk = true;
      state.parsedValue = res.value;
      state.json5Features = res.features;
      state.error = null;
      state.selectedPath = "$";
      state.selectedValue = res.value;
    } catch (err) {
      state.parsedOk = false;
      state.parsedValue = null;
      state.json5Features = [];
      if (err instanceof JsonSyntaxError) {
        state.error = {
          line: err.line,
          column: err.column,
          index: err.index,
          message: err.message,
        };
      } else {
        state.error = {
          line: 1,
          column: 1,
          index: 0,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }
  }
  renderAll();
}

function setEditorText(newText: string): void {
  state.rawText = newText;
  el.editorTextarea.value = newText;
  state.collapsedPaths.clear();
  state.foldedLines.clear();
  parseAndUpdate();
}

/* ------------------------------------------------------------
 * 4. Core Actions
 * ------------------------------------------------------------ */
function doFormat(): void {
  if (!state.parsedOk) return;
  const targetVal = state.autoSortOnFormat ? sortKeysDeep(state.parsedValue) : state.parsedValue;
  setEditorText(JSON.stringify(targetVal, null, state.indent));
}

async function doMinifyCopy(): Promise<void> {
  if (!state.parsedOk) return;
  await writeClipboard(JSON.stringify(state.parsedValue));
  flashButtonCopied(el.btnMinifyCopy, "已压缩复制");
}

async function doEscapeCopy(): Promise<void> {
  if (!state.parsedOk) return;
  await writeClipboard(JSON.stringify(JSON.stringify(state.parsedValue)));
  flashButtonCopied(el.btnEscapeCopy, "已转义复制");
}

function doUnescape(): void {
  const trimmed = state.rawText.trim();
  if (!trimmed) return;
  try {
    let candidate: JsonValue;
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      candidate = parseJSON5(trimmed).value;
    } else {
      const parsed: unknown = JSON.parse(
        `"${trimmed.replace(/"/g, '\\"').replace(/\\\\"/g, '\\"')}"`
      );
      if (typeof parsed !== "string") return;
      candidate = parsed;
    }
    if (typeof candidate !== "string") return;
    try {
      const inner = parseJSON5(candidate);
      setEditorText(JSON.stringify(inner.value, null, state.indent));
    } catch {
      setEditorText(candidate);
    }
  } catch {
    // Keep original text when unescaping fails.
  }
}

function doSortKeys(): void {
  if (!state.parsedOk) return;
  setEditorText(JSON.stringify(sortKeysDeep(state.parsedValue), null, state.indent));
}

function doJavaToJson(): void {
  const trimmed = state.rawText.trim();
  if (!trimmed) return;
  try {
    const parsed = parseJavaToString(trimmed);
    const targetVal = state.autoSortOnFormat ? sortKeysDeep(parsed) : parsed;
    setEditorText(JSON.stringify(targetVal, null, state.indent));
  } catch {
    // Keep current text when input is not valid Java toString output.
  }
}

function doToStrictJSON(): void {
  if (!state.parsedOk) return;
  setEditorText(JSON.stringify(state.parsedValue, null, state.indent));
}

function doUnicodeDecode(): void {
  const decoded = decodeUnicodeEscapes(state.rawText);
  if (decoded === state.rawText) return;
  setEditorText(decoded);
}

function doUnicodeEncode(): void {
  const encoded = encodeUnicodeNonAscii(state.rawText);
  if (encoded === state.rawText) return;
  setEditorText(encoded);
}

function setViewMode(mode: ViewMode): void {
  state.viewMode = mode;
  const isCode = mode === "code";
  el.tabCode.classList.toggle("active", isCode);
  el.tabTree.classList.toggle("active", !isCode);
  el.tabCode.setAttribute("aria-selected", String(isCode));
  el.tabTree.setAttribute("aria-selected", String(!isCode));
  el.codeView.classList.toggle("hidden", !isCode);
  el.treeView.classList.toggle("active", !isCode);
  if (!isCode) renderTree();
}

/* ------------------------------------------------------------
 * 5. Host Input Smart Routing (JSON Payload vs Search/JSONPath)
 * ------------------------------------------------------------ */
function requestClearHostInput(): void {
  try {
    lukit.input.set("");
  } catch {
    // Ignore when detached from host.
  }
}

function requestBlurHostInput(): void {
  try {
    lukit.input.blur();
  } catch {
    // Ignore when detached from host.
  }
}

let enterFocusTimer: number | null = null;
let lastNonEmptyHostInputAt = 0;

function cancelEnterFocus(): void {
  if (enterFocusTimer !== null) {
    window.clearTimeout(enterFocusTimer);
    enterFocusTimer = null;
  }
}

function scheduleEnterFocus(delayMs = 60): void {
  cancelEnterFocus();
  enterFocusTimer = window.setTimeout(() => {
    enterFocusTimer = null;
    if (Date.now() - lastNonEmptyHostInputAt < 250) return;
    if (state.settingsOpen || state.viewMode !== "code" || state.foldedLines.size > 0) return;
    requestBlurHostInput();
    try {
      window.focus();
    } catch {
      // Ignore focus errors.
    }
    try {
      el.editorTextarea.focus({ preventScroll: true });
    } catch {
      try {
        el.editorTextarea.focus();
      } catch {
        // Ignore focus errors.
      }
    }
  }, delayMs);
}

function handleHostInput(rawValue: string, featureOverride?: string): void {
  if (typeof featureOverride === "string" && featureOverride.trim()) {
    setActiveFeatureCode(featureOverride);
  }
  const val = typeof rawValue === "string" ? rawValue : "";
  if (val.trim()) {
    lastNonEmptyHostInputAt = Date.now();
    cancelEnterFocus();
  }
  if (!val.trim()) {
    state.searchQuery = "";
    renderCode();
    if (state.viewMode === "tree") renderTree();
    renderQueryBanner();
    return;
  }

  const trimmed = val.trim();
  const javaEntry = isJavaToJsonEntry();
  const isJsonCandidate = looksLikeJsonPayload(val);
  const isJavaCandidate = javaEntry && looksLikeJavaToString(val);

  if (isJsonCandidate || isJavaCandidate) {
    if (val === state.lastLoadedHostPayload) return;

    if (javaEntry && isJavaCandidate) {
      try {
        const parsedJava = parseJavaToString(trimmed);
        state.lastLoadedHostPayload = val;
        if (state.settingsOpen) setSettingsOpen(false);
        state.searchQuery = "";
        const targetVal = state.autoSortOnFormat ? sortKeysDeep(parsedJava) : parsedJava;
        setEditorText(JSON.stringify(targetVal, null, state.indent));
        requestClearHostInput();
        return;
      } catch {
        // Fall through to JSON5 parsing if valid JSON was entered.
      }
    }

    if (isJsonCandidate) {
      try {
        let parsed = parseJSON5(trimmed).value;
        if (typeof parsed === "string") {
          const inner = parseJSON5(parsed.trim()).value;
          if (inner && typeof inner === "object") parsed = inner;
        }
        if (parsed !== null && typeof parsed === "object") {
          state.lastLoadedHostPayload = val;
          if (state.settingsOpen) setSettingsOpen(false);
          state.searchQuery = "";
          const targetVal = state.autoSortOnFormat ? sortKeysDeep(parsed) : parsed;
          setEditorText(JSON.stringify(targetVal, null, state.indent));
          requestClearHostInput();
          return;
        }
      } catch {
        // Load raw text below for syntax diagnostics.
      }

      state.lastLoadedHostPayload = val;
      if (state.settingsOpen) setSettingsOpen(false);
      state.searchQuery = "";
      setEditorText(val);
      requestClearHostInput();
      return;
    }

    if (isJavaCandidate) {
      state.lastLoadedHostPayload = val;
      if (state.settingsOpen) setSettingsOpen(false);
      state.searchQuery = "";
      setEditorText(val);
      requestClearHostInput();
      return;
    }
  }

  if (state.settingsOpen) setSettingsOpen(false);
  state.searchQuery = val;
  renderCode();
  if (state.viewMode === "tree") renderTree();
  renderQueryBanner();
}

/* ------------------------------------------------------------
 * 6. Event Listeners
 * ------------------------------------------------------------ */
el.editorTextarea.addEventListener("input", () => {
  state.rawText = el.editorTextarea.value;
  parseAndUpdate();
});

el.editorTextarea.addEventListener("scroll", () => {
  el.editorHighlight.scrollTop = el.editorTextarea.scrollTop;
  el.editorHighlight.scrollLeft = el.editorTextarea.scrollLeft;
  el.lineGutter.scrollTop = el.editorTextarea.scrollTop;
});

el.editorHighlight.addEventListener("scroll", () => {
  if (state.foldedLines.size > 0) {
    el.lineGutter.scrollTop = el.editorHighlight.scrollTop;
  }
});

el.lineGutter.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const btn = e.target.closest("[data-fold-line]");
  if (!btn) return;
  toggleFoldAtLine(Number(btn.getAttribute("data-fold-line")));
});

el.editorHighlight.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const pill = e.target.closest("[data-unfold-line]");
  if (pill) toggleFoldAtLine(Number(pill.getAttribute("data-unfold-line")));
});

el.editorHighlight.addEventListener("dblclick", (e) => {
  if (e.target instanceof Element && e.target.closest("[data-unfold-line]")) return;
  if (state.foldedLines.size > 0) {
    state.foldedLines.clear();
    renderCode();
    el.editorTextarea.focus();
  }
});

el.btnFoldToggleAll.addEventListener("click", () => {
  if (state.foldedLines.size > 0) {
    state.foldedLines.clear();
    renderCode();
    return;
  }
  const allStarts = Array.from(state.foldRanges.keys()).sort((a, b) => a - b);
  if (allStarts.length === 0) return;
  const nested = allStarts.filter((ln) => ln > 1);
  (nested.length > 0 ? nested : allStarts).forEach((ln) => state.foldedLines.add(ln));
  renderCode();
});

el.editorTextarea.addEventListener("click", updateCursorStat);
el.editorTextarea.addEventListener("keyup", updateCursorStat);

el.editorTextarea.addEventListener("keydown", (e) => {
  if (e.key === "Tab") {
    e.preventDefault();
    const start = el.editorTextarea.selectionStart;
    const end = el.editorTextarea.selectionEnd;
    const pad = state.indent === "\t" ? "\t" : " ".repeat(state.indent);
    const val = el.editorTextarea.value;
    el.editorTextarea.value = val.slice(0, start) + pad + val.slice(end);
    el.editorTextarea.selectionStart = el.editorTextarea.selectionEnd = start + pad.length;
    state.rawText = el.editorTextarea.value;
    parseAndUpdate();
  }
});

el.btnCopyQueryResult.addEventListener("click", () => {
  if (!lastQueryExtractedText) return;
  void writeClipboard(lastQueryExtractedText);
});

el.btnOpenSettings.addEventListener("click", () => setSettingsOpen(true));
el.statIndentBtn.addEventListener("click", () => setSettingsOpen(true));
el.btnBackFromSettings.addEventListener("click", () => setSettingsOpen(false));

el.indentBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const v = btn.getAttribute("data-indent");
    state.indent = v === "tab" ? "\t" : Number(v) === 2 ? 2 : 4;
    persistSettings();
    syncSettingsUI();
    if (state.parsedOk && state.json5Features.length === 0) {
      setEditorText(JSON.stringify(state.parsedValue, null, state.indent));
    }
  });
});

el.toggleWordWrap.addEventListener("click", () => {
  state.wordWrap = !state.wordWrap;
  persistSettings();
  syncSettingsUI();
});

el.toggleAutoSort.addEventListener("click", () => {
  state.autoSortOnFormat = !state.autoSortOnFormat;
  persistSettings();
  syncSettingsUI();
});

el.tabCode.addEventListener("click", () => setViewMode("code"));
el.tabTree.addEventListener("click", () => setViewMode("tree"));

el.btnFormat.addEventListener("click", doFormat);
el.btnMinifyCopy.addEventListener("click", () => {
  void doMinifyCopy();
});
el.btnEscapeCopy.addEventListener("click", () => {
  void doEscapeCopy();
});
el.btnUnescape.addEventListener("click", doUnescape);

el.btnMore.addEventListener("click", (e) => {
  e.stopPropagation();
  const willOpen = !el.moreMenu.classList.contains("open");
  el.moreMenu.classList.toggle("open", willOpen);
  el.btnMore.setAttribute("aria-expanded", String(willOpen));
});

document.addEventListener("click", (e) => {
  if (e.target instanceof Node && !el.moreMenu.contains(e.target) && e.target !== el.btnMore) {
    closePopover();
  }
});

el.actSortKeys.addEventListener("click", () => {
  closePopover();
  doSortKeys();
});
el.actToStrict.addEventListener("click", () => {
  closePopover();
  doToStrictJSON();
});
el.actJavaToJson.addEventListener("click", () => {
  closePopover();
  doJavaToJson();
});
el.actUnicodeDecode.addEventListener("click", () => {
  closePopover();
  doUnicodeDecode();
});
el.actUnicodeEncode.addEventListener("click", () => {
  closePopover();
  doUnicodeEncode();
});
el.actPasteClipboard.addEventListener("click", () => {
  closePopover();
  void readClipboard().then((txt) => {
    if (txt) setEditorText(txt);
  });
});
el.actClear.addEventListener("click", () => {
  closePopover();
  setEditorText("");
  el.editorTextarea.focus();
});

el.btnToggleWrap.addEventListener("click", () => {
  state.wordWrap = !state.wordWrap;
  persistSettings();
  syncSettingsUI();
});

el.btnCopyRaw.addEventListener("click", () => {
  if (!state.rawText) return;
  void writeClipboard(state.rawText);
});

el.btnJumpError.addEventListener("click", () => {
  if (!state.error) return;
  state.foldedLines.clear();
  setViewMode("code");
  renderCode();
  el.editorTextarea.focus();
  const idx = Math.min(state.error.index, state.rawText.length);
  el.editorTextarea.setSelectionRange(idx, Math.min(idx + 1, state.rawText.length));
  const targetTop = Math.max(0, (state.error.line - 4) * 20);
  el.editorTextarea.scrollTop = targetTop;
  el.editorHighlight.scrollTop = targetTop;
  el.lineGutter.scrollTop = targetTop;
  updateCursorStat();
});

el.btnCopyPath.addEventListener("click", () => {
  void writeClipboard(state.selectedPath || "$");
});

el.btnCopyNode.addEventListener("click", () => {
  if (!state.parsedOk) return;
  const val = state.selectedValue !== undefined ? state.selectedValue : state.parsedValue;
  const txt = typeof val === "string" ? val : JSON.stringify(val, null, state.indent);
  void writeClipboard(txt);
});

el.btnExpandAll.addEventListener("click", () => {
  state.collapsedPaths.clear();
  renderTree();
});

el.btnCollapseAll.addEventListener("click", () => {
  if (!state.parsedOk) return;
  state.collapsedPaths.clear();
  collectCollapsePaths(state.parsedValue, "$", state.collapsedPaths);
  renderTree();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (el.moreMenu.classList.contains("open")) {
      closePopover();
      return;
    }
    if (state.settingsOpen) {
      setSettingsOpen(false);
      return;
    }
    lukit.escape();
    return;
  }
  if (!state.settingsOpen && (e.ctrlKey || e.metaKey) && e.shiftKey) {
    const k = e.key.toLowerCase();
    if (k === "f") {
      e.preventDefault();
      doFormat();
    } else if (k === "m") {
      e.preventDefault();
      void doMinifyCopy();
    } else if (k === "e") {
      e.preventDefault();
      void doEscapeCopy();
    }
  }
});

/* ------------------------------------------------------------
 * 7. Lukit Route & Input Subscriptions + Boot
 * ------------------------------------------------------------ */
function readTopLevelPageId(ev: object): string | undefined {
  const entry = Object.entries(ev).find(([k]) => k === "pageId");
  return typeof entry?.[1] === "string" ? entry[1] : undefined;
}

function isSettingsRoute(route: string | null | undefined, pageId?: string): boolean {
  return route === "settings" || pageId === "settings";
}

lukit.onEnter((ev) => {
  if (typeof ev.featureCode === "string" && ev.featureCode.trim()) {
    setActiveFeatureCode(ev.featureCode);
  }
  const evParams = isRecord(ev.params) ? ev.params : null;
  const pageId =
    readTopLevelPageId(ev) ?? (typeof evParams?.pageId === "string" ? evParams.pageId : undefined);
  setSettingsOpen(isSettingsRoute(ev.route, pageId));

  if (typeof ev.input.value === "string" && ev.input.value.trim()) {
    handleHostInput(ev.input.value, ev.featureCode);
  } else if (
    isRecord(ev.attachment) &&
    ev.attachment.kind === "text" &&
    typeof ev.attachment.text === "string" &&
    ev.attachment.text.trim()
  ) {
    handleHostInput(ev.attachment.text, ev.featureCode);
  } else {
    scheduleEnterFocus(60);
  }
});

lukit.onInput((value, meta) => {
  handleHostInput(value, typeof meta.featureCode === "string" ? meta.featureCode : undefined);
});

lukit.onRouteChange((ev) => {
  if (isRecord(ev.params) && typeof ev.params.featureCode === "string" && ev.params.featureCode.trim()) {
    setActiveFeatureCode(ev.params.featureCode);
  } else if (ev.route === "java-to-json" || ev.route === "json-editor") {
    setActiveFeatureCode(ev.route);
  }
  setSettingsOpen(isSettingsRoute(ev.route, ev.pageId));
});

lukit.onLifecycle((ev) => {
  if (ev.state === "shown") {
    scheduleEnterFocus(60);
  }
});

// Expose minimal hook for screenshot harness & debugging
window.__LUKIT_JSON_EDITOR__ = {
  setEditorText,
  setViewMode,
  setSettingsOpen,
  setActiveFeatureCode,
  getActiveFeatureCode: () => activeFeatureCode,
  toggleFoldAtLine,
  handleHostInput,
  doMinifyCopy,
  applyThemePayload: applyLukitTheme,
};

updatePlaceholderForFeature();
syncSettingsUI();
void hydrateSyncedSettings();
parseAndUpdate();
scheduleEnterFocus(60);
