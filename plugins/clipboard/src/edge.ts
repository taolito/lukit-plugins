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
  EDGE_WINDOW_LABEL,
  FEATURE_CODE,
  NOTE_TYPES,
  TYPE_META,
  applyTypeColorVars,
  bindSafeListInteractions,
  buildEdgeWindowSpec,
  classifyItem,
  computeEdgeLogicalBounds,
  computeListSignature,
  copyItemToClipboard,
  createPinnedOrderController,
  createViewportImageLoader,
  getEdgeShortcut,
  getSearchableText,
  isEdgeDirection,
  isNoteType,
  loadSettings,
  normalizeHex,
  pasteItemToCursor,
  renderNoteCard,
  type ClipboardSettings,
  type EdgeDirection,
  type NoteType,
  type SafeListController,
} from "./shared";

interface EdgeState {
  items: ClipboardHistoryItem[];
  filtered: ClipboardHistoryItem[];
  renderedCount: number;
  settings: ClipboardSettings;
  resolvedTheme: "dark" | "light";
  edgeShortcut: string;
  query: string;
  typeFilter: "all" | NoteType;
  drawerPinned: boolean;
  clearConfirm: boolean;
  imageCache: Map<string, string>;
  lastRenderSig: string;
  isBusy: boolean;
}

const lukit = createLukitClient({
  defaultTimeoutMs: 12000,
  bindEscapeKey: false,
});

const PAGE_SIZE = 30;
const ctx = lukit.getWindowContext();
const label = ctx.label ?? EDGE_WINDOW_LABEL;

const state: EdgeState = {
  items: [],
  filtered: [],
  renderedCount: 0,
  settings: { ...DEFAULT_SETTINGS, typeColors: { ...DEFAULT_TYPE_COLORS } },
  resolvedTheme: resolveThemeMode(document.documentElement.getAttribute("data-resolved-theme")),
  edgeShortcut: "",
  query: "",
  typeFilter: "all",
  drawerPinned: false,
  clearConfirm: false,
  imageCache: new Map<string, string>(),
  lastRenderSig: "",
  isBusy: false,
};

let clearTimer: number | undefined;
let searchTimer: number | undefined;
let scrollObserver: IntersectionObserver | null = null;
let listCtrl: SafeListController | null = null;

const orderCtrl = createPinnedOrderController();
const listEl = byId("edgeNotesList");
const imgLoader = createViewportImageLoader(listEl, state.imageCache, lukit);

function hydrateIcons(): void {
  byId("btnEdgeSettings").innerHTML = StickyIcons.settings(14);
  byId("btnEdgeToMain").innerHTML = StickyIcons.maximize(14);
  byId("btnCloseEdge").innerHTML = StickyIcons.x(15);
}

function applyColors(): void {
  applyTypeColorVars(state.settings.typeColors, state.resolvedTheme);
}

async function ensureProperEdgeBounds(direction: EdgeDirection): Promise<void> {
  try {
    const target = computeEdgeLogicalBounds(direction);
    const dw = Math.abs((window.innerWidth || 0) - target.width);
    const dh = Math.abs((window.innerHeight || 0) - target.height);
    const dx = typeof window.screenX === "number" ? Math.abs(window.screenX - target.x) : 999;
    if (dw > 8 || dh > 8 || dx > 16) {
      await lukit.window.setBounds({
        label,
        x: target.x,
        y: target.y,
        width: target.width,
        height: target.height,
      });
    }
  } catch {
    // ignore
  }
}

function computeFilteredItems(): ClipboardHistoryItem[] {
  const q = state.query.trim().toLowerCase();
  const out: ClipboardHistoryItem[] = [];
  for (let i = 0; i < state.items.length; i += 1) {
    const item = state.items[i];
    if (state.typeFilter !== "all" && classifyItem(item) !== state.typeFilter) continue;
    if (q && !getSearchableText(item).includes(q)) continue;
    out.push(item);
  }
  return out;
}

function renderHeaderState(): void {
  const dir: EdgeDirection = isEdgeDirection(state.settings.edgeDirection)
    ? state.settings.edgeDirection
    : "right";
  const meta = EDGE_META[dir];
  byId("edgeTitle").textContent = meta.label;

  const badge = byId("edgeShortcutBadge");
  if (state.edgeShortcut) {
    badge.textContent = state.edgeShortcut;
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }

  const pinBtn = byId("btnPinEdge");
  pinBtn.innerHTML = StickyIcons.pin(state.drawerPinned, 14);
  pinBtn.classList.toggle("is-active", state.drawerPinned);
  pinBtn.title = state.drawerPinned ? "取消钉住独立窗口" : "钉住独立窗口";

  const clrBtn = byId("btnClearEdge");
  clrBtn.classList.toggle("is-danger", state.clearConfirm);
  clrBtn.innerHTML = state.clearConfirm
    ? `${StickyIcons.trash(13)}<span>确认</span>`
    : StickyIcons.trash(14);

  listEl.className = meta.horizontal
    ? "notes-horizontal soft-scroll"
    : "notes-vertical soft-scroll";
}

function renderTypeColorDots(): void {
  const typeColors = state.settings.typeColors;
  const allBtn = `<button class="color-dot color-dot-all ${state.typeFilter === "all" ? "is-active" : ""}" data-type="all" title="全部类型"></button>`;
  const dots = NOTE_TYPES.map((t) => {
    const hex = normalizeHex(typeColors[t], DEFAULT_TYPE_COLORS[t]);
    return `<button class="color-dot ${state.typeFilter === t ? "is-active" : ""}" data-type="${t}" style="background:${hex};" title="${TYPE_META[t].label}"></button>`;
  }).join("");
  byId("edgeTypeFilters").innerHTML = allBtn + dots;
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
    { root: listEl, rootMargin: "200px" }
  );
}

function appendNextBatch(): void {
  if (state.renderedCount >= state.filtered.length) return;
  const oldSentinel = listEl.querySelector(".load-sentinel");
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
  listEl.insertAdjacentHTML("beforeend", parts.join(""));

  const newSentinel = listEl.querySelector(".load-sentinel");
  if (newSentinel) {
    ensureScrollObserver();
    scrollObserver?.observe(newSentinel);
  }
  imgLoader.observeNew();
}

function renderNotes(force = false): void {
  const filtered = computeFilteredItems();
  state.filtered = filtered;
  const sig = computeListSignature(filtered, `${state.typeFilter}:${state.query}`);
  if (!force && sig === state.lastRenderSig) return;
  state.lastRenderSig = sig;

  scrollObserver?.disconnect();
  imgLoader.disconnect();

  if (filtered.length === 0) {
    state.renderedCount = 0;
    listEl.innerHTML = `
      <div class="empty-state" style="padding:36px 12px;">
        ${StickyIcons.sticky(26)}
        <div class="empty-title">${state.items.length === 0 ? "剪切板为空" : "无匹配便签"}</div>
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

  listEl.innerHTML = parts.join("");
  const sentinel = listEl.querySelector(".load-sentinel");
  if (sentinel) {
    ensureScrollObserver();
    scrollObserver?.observe(sentinel);
  }
  imgLoader.observeNew();
}

async function refreshHistoryOnly(force = false): Promise<void> {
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

async function refreshAll(force = false): Promise<void> {
  if (!force && listCtrl?.isPointerDown()) {
    listCtrl.requestDeferredRefresh();
    return;
  }
  state.settings = await loadSettings(lukit);
  applyColors();
  state.edgeShortcut = await getEdgeShortcut(lukit);
  try {
    const p = await lukit.window.getPinned({ target: "plugin", label });
    state.drawerPinned = Boolean(p?.pinned);
  } catch {
    // ignore
  }
  try {
    const res = await lukit.clipboardHistory.list({ limit: 120, offset: 0 });
    if (Array.isArray(res?.items)) {
      state.items = orderCtrl.reconcile(res.items);
    }
  } catch {
    // ignore
  }
  renderHeaderState();
  renderTypeColorDots();
  renderNotes(force);
}

async function handleCopyNote(item: ClipboardHistoryItem): Promise<void> {
  if (state.isBusy) return;
  state.isBusy = true;
  orderCtrl.markSelfCopied(item.id, state.items, state.drawerPinned);
  try {
    await copyItemToClipboard(lukit, item);
    if (state.settings.closeOnCopy && !state.drawerPinned) {
      await lukit.window.close(label).catch(() => {});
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
  orderCtrl.markSelfCopied(item.id, state.items, state.drawerPinned);
  const keepOpen = state.drawerPinned;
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
    await refreshHistoryOnly(true);
  } catch {
    // ignore
  }
}

async function handleDeleteItem(item: ClipboardHistoryItem): Promise<void> {
  try {
    await lukit.clipboardHistory.delete(item.id);
    state.imageCache.delete(item.id);
    await refreshHistoryOnly(true);
  } catch {
    // ignore
  }
}

async function handleClear(): Promise<void> {
  if (!state.clearConfirm) {
    state.clearConfirm = true;
    renderHeaderState();
    window.clearTimeout(clearTimer);
    clearTimer = window.setTimeout(() => {
      state.clearConfirm = false;
      renderHeaderState();
    }, 3200);
    return;
  }
  window.clearTimeout(clearTimer);
  state.clearConfirm = false;
  renderHeaderState();
  try {
    await lukit.clipboardHistory.clear(state.settings.clearIncludePinned);
    state.imageCache.clear();
    orderCtrl.reset();
    await refreshHistoryOnly(true);
  } catch {
    // ignore
  }
}

const searchInput = byId<HTMLInputElement>("edgeSearchInput");
searchInput.addEventListener("input", () => {
  state.query = searchInput.value || "";
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => renderNotes(false), 45);
});

byId("edgeTypeFilters").addEventListener("click", (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const dot = target?.closest<HTMLElement>(".color-dot");
  if (!dot) return;
  const t = dot.dataset.type;
  if (t === "all") {
    state.typeFilter = "all";
  } else if (isNoteType(t)) {
    state.typeFilter = t;
  } else {
    return;
  }
  renderTypeColorDots();
  renderNotes(true);
});

listCtrl = bindSafeListInteractions(listEl, (e) => {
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

listEl.addEventListener("sticky:deferred-refresh", () => {
  void refreshHistoryOnly(false);
});

byId("btnPinEdge").addEventListener("click", async () => {
  const next = !state.drawerPinned;
  try {
    const res = await lukit.window.setPinned(next, { target: "plugin", label });
    state.drawerPinned = typeof res?.pinned === "boolean" ? res.pinned : next;
  } catch {
    state.drawerPinned = next;
  }
  try {
    await lukit.window.setLayout(
      buildEdgeWindowSpec(state.settings.edgeDirection, state.drawerPinned)
    );
  } catch {
    // ignore
  }
  renderHeaderState();
});

byId("btnClearEdge").addEventListener("click", () => {
  void handleClear();
});

byId("btnEdgeSettings").addEventListener("click", async () => {
  try {
    await lukit.window.openMain({
      featureCode: FEATURE_CODE,
      route: "settings",
      params: { from: "edge" },
      closeSelf: true,
      label,
    });
  } catch {
    // ignore
  }
});

byId("btnEdgeToMain").addEventListener("click", async () => {
  try {
    await lukit.window.openMain({
      featureCode: FEATURE_CODE,
      route: "notes",
      closeSelf: true,
      label,
    });
  } catch {
    // ignore
  }
});

byId("btnCloseEdge").addEventListener("click", () => {
  void lukit.window.close(label).catch(() => {});
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    void lukit.window.close(label).catch(() => {});
    return;
  }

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

lukit.onLifecycle(({ state: lifeState, pinned }) => {
  if (typeof pinned === "boolean") {
    state.drawerPinned = pinned;
    renderHeaderState();
  }
  if (lifeState === "hidden") {
    orderCtrl.reset();
  } else if (lifeState === "shown") {
    orderCtrl.reset();
    void refreshAll(true).then(() => ensureProperEdgeBounds(state.settings.edgeDirection));
  }
});

lukit.onPinnedChange(({ pinned }) => {
  if (state.drawerPinned !== pinned) {
    state.drawerPinned = pinned;
    renderHeaderState();
  }
});

lukit.onClipboardChange(() => {
  void refreshHistoryOnly(false);
});

async function init(): Promise<void> {
  hydrateIcons();
  state.resolvedTheme = resolveThemeMode(document.documentElement.getAttribute("data-resolved-theme"));
  await refreshAll(true);
  await ensureProperEdgeBounds(state.settings.edgeDirection);
  requestAnimationFrame(() => void ensureProperEdgeBounds(state.settings.edgeDirection));
  searchInput.focus();
}

void init();
