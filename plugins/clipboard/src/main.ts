import "@lukit-plugins/shared/tokens.css";
import "./style.css";
import { bindLukitTheme, byId, resolveThemeMode } from "@lukit-plugins/shared";
import {
  createLukitClient,
  type ClipboardHistoryItem,
} from "@taolito/lukit-plugin-sdk";
import { StickyIcons } from "./icons";
import {
  DEFAULT_SETTINGS,
  DEFAULT_TYPE_COLORS,
  EDGE_META,
  EDGE_PAGE_ID,
  FEATURE_CODE,
  NOTE_TYPES,
  TYPE_META,
  applyTypeColorVars,
  bindSafeListInteractions,
  buildEdgeWindowSpec,
  classifyItem,
  computeListSignature,
  copyItemToClipboard,
  createPinnedOrderController,
  createViewportImageLoader,
  formatShortcutFromEvent,
  getEdgeShortcut,
  getSearchableText,
  isEdgeDirection,
  isFilterType,
  isNoteType,
  loadSettings,
  normalizeHex,
  pasteItemToCursor,
  renderNoteCard,
  saveSettings,
  type ClipboardSettings,
  type EdgeDirection,
  type FilterType,
  type NoteType,
  type SafeListController,
} from "./shared";

interface MainState {
  items: ClipboardHistoryItem[];
  filtered: ClipboardHistoryItem[];
  renderedCount: number;
  settings: ClipboardSettings;
  resolvedTheme: "dark" | "light";
  edgeShortcut: string;
  query: string;
  typeFilter: FilterType;
  subView: "notes" | "settings";
  openedSettingsFromEdge: boolean;
  mainPinned: boolean;
  clearConfirm: boolean;
  isRecordingShortcut: boolean;
  imageCache: Map<string, string>;
  lastRenderSig: string;
  isBusy: boolean;
}

function getTypeSettingIcon(type: NoteType, size = 13): string {
  switch (type) {
    case "code":
      return StickyIcons.code(size);
    case "link":
      return StickyIcons.link(size);
    case "color":
      return StickyIcons.color(size);
    case "image":
      return StickyIcons.image(size);
    case "file":
      return StickyIcons.file(size);
    case "text":
      return StickyIcons.text(size);
  }
}

function startMain(): void {
  const lukit = createLukitClient({
    defaultTimeoutMs: 12000,
    bindEscapeKey: false,
  });

  if (lukit.getWindowContext().standalone) {
    window.location.replace("edge.html");
    return;
  }

  const PAGE_SIZE = 30;
  const state: MainState = {
    items: [],
    filtered: [],
    renderedCount: 0,
    settings: { ...DEFAULT_SETTINGS, typeColors: { ...DEFAULT_TYPE_COLORS } },
    resolvedTheme: resolveThemeMode(document.documentElement.getAttribute("data-resolved-theme")),
    edgeShortcut: "",
    query: "",
    typeFilter: "all",
    subView: "notes",
    openedSettingsFromEdge: false,
    mainPinned: false,
    clearConfirm: false,
    isRecordingShortcut: false,
    imageCache: new Map<string, string>(),
    lastRenderSig: "",
    isBusy: false,
  };

  let clearTimer: number | undefined;
  let searchTimer: number | undefined;
  let colorSaveTimer: number | undefined;
  let scrollObserver: IntersectionObserver | null = null;
  let listCtrl: SafeListController | null = null;

  const orderCtrl = createPinnedOrderController();
  const gridEl = byId("notesGrid");
  const imgLoader = createViewportImageLoader(gridEl, state.imageCache, lukit);

  function hydrateStaticIcons(): void {
    byId("btnNewSticky").innerHTML = `${StickyIcons.plus(13)}<span>新建便签</span>`;
    byId("btnOpenEdge").innerHTML = StickyIcons.panelRight(15);
    byId("btnOpenSettings").innerHTML = StickyIcons.settings(15);
    byId("btnBackFromSettings").innerHTML = `${StickyIcons.arrowLeft(13)}<span>返回</span>`;
    byId("btnCloseNewNote").innerHTML = StickyIcons.x(15);
    byId("btnClearShortcut").innerHTML = StickyIcons.x(13);

    byId("icoCloseOnCopy").innerHTML = StickyIcons.checkCircle(16);
    byId("icoEdgeDir").innerHTML = StickyIcons.panelRight(16);
    byId("icoShortcut").innerHTML = StickyIcons.keyboard(16);
    byId("icoClearPinned").innerHTML = StickyIcons.pinOff(16);
    byId("icoTypeColors").innerHTML = StickyIcons.palette(16);
  }

  function applyColors(): void {
    applyTypeColorVars(state.settings.typeColors, state.resolvedTheme);
  }

  function computeFilteredItems(): ClipboardHistoryItem[] {
    const q = state.query.trim().toLowerCase();
    const out: ClipboardHistoryItem[] = [];
    for (let i = 0; i < state.items.length; i += 1) {
      const item = state.items[i];
      if (state.typeFilter === "pin") {
        if (!item.pinned) continue;
      } else if (state.typeFilter !== "all") {
        if (classifyItem(item) !== state.typeFilter) continue;
      }
      if (q && !getSearchableText(item).includes(q)) continue;
      out.push(item);
    }
    return out;
  }

  function renderFilters(): void {
    const typeKeys: FilterType[] = ["all", "pin", "text", "code", "link", "color", "image", "file"];
    byId("typeFilters").innerHTML = typeKeys
      .map(
        (k) => `
      <button class="filter-pill ${state.typeFilter === k ? "is-active" : ""}" data-type="${k}">
        ${TYPE_META[k].label}
      </button>
    `
      )
      .join("");
  }

  async function refreshHistory(force = false): Promise<void> {
    if (!force && listCtrl?.isPointerDown()) {
      listCtrl.requestDeferredRefresh();
      return;
    }
    try {
      const res = await lukit.clipboardHistory.list({ limit: 120, offset: 0 });
      if (Array.isArray(res?.items)) {
        state.items = orderCtrl.reconcile(res.items);
      }
    } catch {
      // ignore
    }
    renderNotes(force);
  }

  function renderToolbarState(): void {
    const pinBtn = byId("btnPinMain");
    pinBtn.innerHTML = StickyIcons.pin(state.mainPinned, 15);
    pinBtn.classList.toggle("is-active", state.mainPinned);
    pinBtn.title = state.mainPinned ? "取消钉住主界面" : "钉住主界面";

    const clrBtn = byId("btnClearMain");
    clrBtn.classList.toggle("is-danger", state.clearConfirm);
    clrBtn.innerHTML = state.clearConfirm
      ? `${StickyIcons.trash(14)}<span>确认清空</span>`
      : StickyIcons.trash(15);

    const pill = byId("shortcutStatusPill");
    pill.textContent = state.edgeShortcut
      ? `独立窗口：${state.edgeShortcut}`
      : "独立窗口快捷键：未设置";
  }

  function ensureScrollObserver(): void {
    if (scrollObserver || typeof IntersectionObserver !== "function") return;
    scrollObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            appendNextBatch();
            break;
          }
        }
      },
      { root: gridEl, rootMargin: "240px" }
    );
  }

  function appendNextBatch(): void {
    if (state.renderedCount >= state.filtered.length) return;
    const oldSentinel = gridEl.querySelector(".load-sentinel");
    if (oldSentinel) oldSentinel.remove();

    const start = state.renderedCount;
    const end = Math.min(state.filtered.length, start + PAGE_SIZE);
    const parts: string[] = [];
    for (let i = start; i < end; i += 1) {
      parts.push(renderNoteCard(state.filtered[i], i, state.imageCache));
    }
    state.renderedCount = end;

    if (end < state.filtered.length) {
      parts.push('<div class="load-sentinel"></div>');
    }
    gridEl.insertAdjacentHTML("beforeend", parts.join(""));

    const newSentinel = gridEl.querySelector(".load-sentinel");
    if (newSentinel) {
      ensureScrollObserver();
      scrollObserver?.observe(newSentinel);
    }
    imgLoader.observeNew();
  }

  function renderNotes(force = false): void {
    const filtered = computeFilteredItems();
    state.filtered = filtered;
    byId("countLabel").textContent = `共 ${filtered.length} 张便签`;

    const sig = computeListSignature(filtered, `${state.typeFilter}:${state.query}`);
    if (!force && sig === state.lastRenderSig) return;
    state.lastRenderSig = sig;

    scrollObserver?.disconnect();
    imgLoader.disconnect();

    if (filtered.length === 0) {
      state.renderedCount = 0;
      gridEl.innerHTML = `
        <div class="empty-state">
          ${StickyIcons.sticky(30)}
          <div class="empty-title">${state.items.length === 0 ? "剪切板还是空的" : "没有匹配的便签"}</div>
          <div style="font-size:12px;">${state.items.length === 0 ? "复制内容后会以彩色便签呈现" : "尝试切换分类或清空搜索词"}</div>
        </div>
      `;
      return;
    }

    const firstEnd = Math.min(filtered.length, PAGE_SIZE);
    const parts: string[] = [];
    for (let i = 0; i < firstEnd; i += 1) {
      parts.push(renderNoteCard(filtered[i], i, state.imageCache));
    }
    state.renderedCount = firstEnd;
    if (firstEnd < filtered.length) {
      parts.push('<div class="load-sentinel"></div>');
    }

    gridEl.innerHTML = parts.join("");
    const sentinel = gridEl.querySelector(".load-sentinel");
    if (sentinel) {
      ensureScrollObserver();
      scrollObserver?.observe(sentinel);
    }
    imgLoader.observeNew();
  }

  function renderTypeColorsSettings(): void {
    const grid = byId("typeColorsGrid");
    const typeColors = state.settings.typeColors;
    grid.innerHTML = NOTE_TYPES.map((t) => {
      const hex = normalizeHex(typeColors[t], DEFAULT_TYPE_COLORS[t]);
      const isDefault = hex === DEFAULT_TYPE_COLORS[t];
      return `
        <div class="type-color-item" data-color-type="${t}">
          <div class="type-color-meta">
            ${getTypeSettingIcon(t, 13)}
            <span>${TYPE_META[t].label}</span>
          </div>
          <div class="type-color-controls">
            <label class="color-picker-wrap" title="自定义${TYPE_META[t].label}便签颜色">
              <span class="color-picker-swatch" style="background:${hex};"></span>
              <span class="color-picker-hex">${hex}</span>
              <input class="color-picker-input" type="color" value="${hex}" data-color-input="${t}" />
            </label>
            <button class="type-reset-btn ${isDefault ? "is-hidden" : ""}" type="button" data-color-reset="${t}" title="恢复默认">
              ${StickyIcons.rotateCcw(12)}
            </button>
          </div>
        </div>
      `;
    }).join("");
  }

  function renderSettingsView(): void {
    byId("toggleCloseOnCopy").classList.toggle("is-on", state.settings.closeOnCopy);
    byId("toggleClearIncludePinned").classList.toggle("is-on", state.settings.clearIncludePinned);

    const dirs: EdgeDirection[] = ["top", "right", "bottom", "left"];
    byId("edgeDirGroup").innerHTML = dirs
      .map(
        (d) => `
      <button class="edge-seg-btn ${state.settings.edgeDirection === d ? "is-active" : ""}" data-dir="${d}">
        ${EDGE_META[d].short}
      </button>
    `
      )
      .join("");

    const recBtn = byId("btnRecordShortcut");
    const clrBtn = byId("btnClearShortcut");
    recBtn.classList.toggle("is-recording", state.isRecordingShortcut);
    if (state.isRecordingShortcut) {
      recBtn.textContent = "请按下组合键...";
      clrBtn.classList.add("hidden");
    } else if (state.edgeShortcut) {
      recBtn.textContent = state.edgeShortcut;
      clrBtn.classList.remove("hidden");
    } else {
      recBtn.textContent = "未设置，点击录制";
      clrBtn.classList.add("hidden");
    }

    renderTypeColorsSettings();
  }

  function switchSubView(view: "notes" | "settings", fromEdge = false): void {
    state.subView = view;
    state.openedSettingsFromEdge = fromEdge;
    state.isRecordingShortcut = false;
    byId("notesView").classList.toggle("hidden", view !== "notes");
    byId("settingsView").classList.toggle("hidden", view !== "settings");
    if (view === "settings") {
      renderSettingsView();
    } else {
      renderToolbarState();
      renderNotes(true);
    }
  }

  async function handleCopyNote(item: ClipboardHistoryItem): Promise<void> {
    if (state.isBusy) return;
    state.isBusy = true;
    orderCtrl.markSelfCopied(item.id, state.items, state.mainPinned);
    try {
      await copyItemToClipboard(lukit, item);
      if (state.settings.closeOnCopy && !state.mainPinned) {
        await lukit.window.hide().catch(() => lukit.escape());
      }
    } catch {
      // ignore
    } finally {
      window.setTimeout(() => {
        state.isBusy = false;
      }, 120);
    }
  }

  async function handlePasteNote(item: ClipboardHistoryItem): Promise<void> {
    if (state.isBusy) return;
    state.isBusy = true;
    orderCtrl.markSelfCopied(item.id, state.items, state.mainPinned);
    const keepOpen = state.mainPinned;
    try {
      await pasteItemToCursor(lukit, item, {
        keepOpen,
        pasteWhileOpen: keepOpen,
      });
    } catch {
      // ignore
    } finally {
      window.setTimeout(() => {
        state.isBusy = false;
      }, 140);
    }
  }

  async function handleTogglePinItem(item: ClipboardHistoryItem): Promise<void> {
    try {
      await lukit.clipboardHistory.pin(item.id, !item.pinned);
      orderCtrl.reset();
      await refreshHistory(true);
    } catch {
      // ignore
    }
  }

  async function handleDeleteItem(item: ClipboardHistoryItem): Promise<void> {
    try {
      await lukit.clipboardHistory.delete(item.id);
      state.imageCache.delete(item.id);
      await refreshHistory(true);
    } catch {
      // ignore
    }
  }

  async function handleClear(): Promise<void> {
    if (!state.clearConfirm) {
      state.clearConfirm = true;
      renderToolbarState();
      window.clearTimeout(clearTimer);
      clearTimer = window.setTimeout(() => {
        state.clearConfirm = false;
        renderToolbarState();
      }, 3200);
      return;
    }
    window.clearTimeout(clearTimer);
    state.clearConfirm = false;
    renderToolbarState();
    try {
      await lukit.clipboardHistory.clear(state.settings.clearIncludePinned);
      state.imageCache.clear();
      orderCtrl.reset();
      await refreshHistory(true);
    } catch {
      // ignore
    }
  }

  async function openEdgeDrawer(): Promise<void> {
    const spec = buildEdgeWindowSpec(state.settings.edgeDirection, false);
    try {
      await lukit.window.setLayout(spec);
      await lukit.window.open(spec);
    } catch {
      // ignore
    }
  }

  function openNewNoteModal(): void {
    const input = byId<HTMLTextAreaElement>("newNoteInput");
    input.value = "";
    byId("newNoteModal").classList.remove("hidden");
    window.setTimeout(() => input.focus(), 20);
  }

  function closeNewNoteModal(): void {
    byId("newNoteModal").classList.add("hidden");
  }

  async function saveNewNote(): Promise<void> {
    const val = byId<HTMLTextAreaElement>("newNoteInput").value.trim();
    if (!val) return;
    try {
      await lukit.clipboard.write(val);
      closeNewNoteModal();
      window.setTimeout(() => void refreshHistory(true), 220);
    } catch {
      // ignore
    }
  }

  // Event Bindings
  byId("typeFilters").addEventListener("click", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const btn = target?.closest<HTMLElement>(".filter-pill");
    if (!btn || !isFilterType(btn.dataset.type)) return;
    state.typeFilter = btn.dataset.type;
    renderFilters();
    renderNotes(true);
  });

  listCtrl = bindSafeListInteractions(gridEl, (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const card = target?.closest<HTMLElement>(".note-card");
    if (!card) return;
    const id = card.dataset.id;
    const item = state.items.find((x) => x.id === id);
    if (!item) return;

    const actBtn = target?.closest<HTMLElement>("[data-act]");
    if (actBtn) {
      e.stopPropagation();
      const act = actBtn.dataset.act;
      if (act === "paste") void handlePasteNote(item);
      else if (act === "pin") void handleTogglePinItem(item);
      else if (act === "delete") void handleDeleteItem(item);
      return;
    }
    void handleCopyNote(item);
  });

  gridEl.addEventListener("sticky:deferred-refresh", () => {
    void refreshHistory(false);
  });

  byId("btnNewSticky").addEventListener("click", openNewNoteModal);
  byId("btnCloseNewNote").addEventListener("click", closeNewNoteModal);
  byId("btnCancelNewNote").addEventListener("click", closeNewNoteModal);
  byId("btnSaveNewNote").addEventListener("click", () => {
    void saveNewNote();
  });

  byId("btnPinMain").addEventListener("click", async () => {
    const next = !state.mainPinned;
    try {
      const res = await lukit.window.setPinned(next, { target: "main" });
      state.mainPinned = typeof res?.pinned === "boolean" ? res.pinned : next;
    } catch {
      state.mainPinned = next;
    }
    renderToolbarState();
  });

  byId("btnOpenEdge").addEventListener("click", () => {
    void openEdgeDrawer();
  });
  byId("btnClearMain").addEventListener("click", () => {
    void handleClear();
  });
  byId("btnOpenSettings").addEventListener("click", () => switchSubView("settings", false));
  byId("btnBackFromSettings").addEventListener("click", () => {
    const fromEdge = state.openedSettingsFromEdge;
    switchSubView("notes", false);
    if (fromEdge) void openEdgeDrawer();
  });

  byId("toggleCloseOnCopy").addEventListener("click", async () => {
    state.settings.closeOnCopy = !state.settings.closeOnCopy;
    renderSettingsView();
    await saveSettings(lukit, state.settings);
  });

  byId("toggleClearIncludePinned").addEventListener("click", async () => {
    state.settings.clearIncludePinned = !state.settings.clearIncludePinned;
    renderSettingsView();
    await saveSettings(lukit, state.settings);
  });

  byId("edgeDirGroup").addEventListener("click", async (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const btn = target?.closest<HTMLElement>(".edge-seg-btn");
    if (!btn || !isEdgeDirection(btn.dataset.dir)) return;
    state.settings.edgeDirection = btn.dataset.dir;
    renderSettingsView();
    await saveSettings(lukit, state.settings);
    try {
      await lukit.window.setLayout(buildEdgeWindowSpec(state.settings.edgeDirection, false));
    } catch {
      // ignore
    }
  });

  byId("typeColorsGrid").addEventListener("input", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const input = target?.closest<HTMLInputElement>("[data-color-input]");
    if (!input || !isNoteType(input.dataset.colorInput)) return;
    const type = input.dataset.colorInput;
    const hex = normalizeHex(input.value, DEFAULT_TYPE_COLORS[type]);
    state.settings.typeColors[type] = hex;
    applyColors();
    const row = input.closest(".type-color-item");
    if (row) {
      const sw = row.querySelector<HTMLElement>(".color-picker-swatch");
      const hx = row.querySelector(".color-picker-hex");
      const rst = row.querySelector("[data-color-reset]");
      if (sw) sw.style.background = hex;
      if (hx) hx.textContent = hex;
      if (rst) rst.classList.toggle("is-hidden", hex === DEFAULT_TYPE_COLORS[type]);
    }
    window.clearTimeout(colorSaveTimer);
    colorSaveTimer = window.setTimeout(() => {
      void saveSettings(lukit, state.settings);
    }, 180);
  });

  byId("typeColorsGrid").addEventListener("click", async (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const btn = target?.closest<HTMLElement>("[data-color-reset]");
    if (!btn || !isNoteType(btn.dataset.colorReset)) return;
    const type = btn.dataset.colorReset;
    state.settings.typeColors[type] = DEFAULT_TYPE_COLORS[type];
    applyColors();
    renderTypeColorsSettings();
    await saveSettings(lukit, state.settings);
  });

  byId("btnResetAllColors").addEventListener("click", async () => {
    state.settings.typeColors = { ...DEFAULT_TYPE_COLORS };
    applyColors();
    renderTypeColorsSettings();
    await saveSettings(lukit, state.settings);
  });

  byId("btnRecordShortcut").addEventListener("click", () => {
    state.isRecordingShortcut = !state.isRecordingShortcut;
    renderSettingsView();
  });

  byId("btnClearShortcut").addEventListener("click", async () => {
    try {
      await lukit.shortcuts.unbind({ featureCode: EDGE_PAGE_ID });
      void lukit.shortcuts.unbind({ featureCode: FEATURE_CODE, openMode: "window" }).catch(() => {});
      state.edgeShortcut = "";
      state.isRecordingShortcut = false;
      renderSettingsView();
      renderToolbarState();
    } catch {
      // ignore
    }
  });

  window.addEventListener("keydown", async (e) => {
    if (!byId("newNoteModal").classList.contains("hidden")) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeNewNoteModal();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void saveNewNote();
      }
      return;
    }

    if (state.subView === "settings" && state.isRecordingShortcut) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        state.isRecordingShortcut = false;
        renderSettingsView();
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        try {
          await lukit.shortcuts.unbind({ featureCode: EDGE_PAGE_ID });
          void lukit.shortcuts.unbind({ featureCode: FEATURE_CODE, openMode: "window" }).catch(() => {});
          state.edgeShortcut = "";
        } catch {
          // ignore
        }
        state.isRecordingShortcut = false;
        renderSettingsView();
        renderToolbarState();
        return;
      }
      const combo = formatShortcutFromEvent(e);
      if (!combo || (!e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey)) return;
      try {
        await lukit.window.setLayout(buildEdgeWindowSpec(state.settings.edgeDirection, false));
        // 兼容当前宿主读取的 hotkey 字段与 SDK v0.2.57 类型声明的 shortcut 字段
        const bindPayload = {
          hotkey: combo,
          shortcut: combo,
          featureCode: EDGE_PAGE_ID,
        };
        await lukit.shortcuts.bind(bindPayload);
        state.edgeShortcut = combo;
        state.isRecordingShortcut = false;
        renderSettingsView();
        renderToolbarState();
      } catch {
        // ignore
      }
      return;
    }

    if (e.key === "Escape") {
      if (state.subView === "settings") {
        e.preventDefault();
        const fromEdge = state.openedSettingsFromEdge;
        switchSubView("notes", false);
        if (fromEdge) void openEdgeDrawer();
      } else {
        lukit.escape();
      }
      return;
    }

    if (state.subView !== "notes") return;
    if (!state.filtered.length) return;

    if (e.ctrlKey && !e.altKey && !e.shiftKey && /^[1-9]$/.test(e.key)) {
      const idx = parseInt(e.key, 10) - 1;
      const targetItem = state.filtered[idx];
      if (targetItem) {
        e.preventDefault();
        void handleCopyNote(targetItem);
      }
    }
  });

  bindLukitTheme(lukit, ({ resolvedTheme }) => {
    state.resolvedTheme = resolvedTheme;
    applyColors();
  });

  lukit.onInput((val) => {
    state.query = val || "";
    if (state.query && state.subView === "settings") {
      switchSubView("notes", false);
    }
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => renderNotes(false), 45);
  });

  lukit.onRouteChange(({ route, params, pageId }) => {
    if (route === "settings" || pageId === "settings") {
      const fromEdge = params?.from === "edge";
      switchSubView("settings", fromEdge);
    } else {
      orderCtrl.reset();
      switchSubView("notes", false);
      void refreshHistory(true);
    }
  });

  lukit.onLifecycle(({ state: lifeState, pinned }) => {
    if (typeof pinned === "boolean") {
      state.mainPinned = pinned;
      renderToolbarState();
    }
    if (lifeState === "hidden") {
      orderCtrl.reset();
    } else if (lifeState === "shown") {
      orderCtrl.reset();
      void refreshHistory(true);
    }
  });

  lukit.onPinnedChange(({ pinned }) => {
    if (state.mainPinned !== pinned) {
      state.mainPinned = pinned;
      renderToolbarState();
    }
  });

  lukit.onClipboardChange(() => {
    if (state.subView === "notes") {
      void refreshHistory(false);
    }
  });

  async function init(): Promise<void> {
    hydrateStaticIcons();
    state.resolvedTheme = resolveThemeMode(document.documentElement.getAttribute("data-resolved-theme"));
    state.settings = await loadSettings(lukit);
    applyColors();
    state.edgeShortcut = await getEdgeShortcut(lukit);
    void lukit.window
      .setLayout(buildEdgeWindowSpec(state.settings.edgeDirection, false))
      .catch(() => {});
    try {
      const p = await lukit.window.getPinned({ target: "main" });
      state.mainPinned = Boolean(p?.pinned);
    } catch {
      // ignore
    }
    renderFilters();
    renderToolbarState();
    await refreshHistory(true);
  }

  void init();
}

startMain();
