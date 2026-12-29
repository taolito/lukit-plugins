import { escHtml } from "@lukit-plugins/shared";
import type {
  ClipboardFileEntry,
  ClipboardHistoryItem,
  LukitClient,
  OpenPluginWindowOptions,
} from "@taolito/lukit-plugin-sdk";
import { StickyIcons } from "./icons";

export const FEATURE_CODE = "clipboard-notes";
export const EDGE_PAGE_ID = "edge";
export const EDGE_WINDOW_LABEL = EDGE_PAGE_ID;

export type NoteType = "text" | "code" | "link" | "color" | "image" | "file";
export type FilterType = "all" | "pin" | NoteType;
export type EdgeDirection = "top" | "right" | "bottom" | "left";
export type TypeColors = Record<NoteType, string>;

export interface ClipboardSettings {
  closeOnCopy: boolean;
  edgeDirection: EdgeDirection;
  clearIncludePinned: boolean;
  typeColors: TypeColors;
}

export interface EdgeMetaEntry {
  label: string;
  short: string;
  horizontal: boolean;
}

export interface EdgeBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type EdgeWindowSpec = OpenPluginWindowOptions & {
  featureCode: string;
  shadow: boolean;
};

export interface PasteOptions {
  keepOpen?: boolean;
  pasteWhileOpen?: boolean;
}

export interface PinnedOrderController {
  reset(): void;
  markSelfCopied(id: string, currentItems: ClipboardHistoryItem[], isPinnedWindow: boolean): void;
  reconcile(serverItems: ClipboardHistoryItem[]): ClipboardHistoryItem[];
}

export interface SafeListController {
  isPointerDown(): boolean;
  requestDeferredRefresh(): void;
}

export interface ViewportImageLoader {
  observeNew(): void;
  disconnect(): void;
}

type ExtendedScreen = Screen & {
  availLeft?: number;
  availTop?: number;
};

export const NOTE_TYPES: readonly NoteType[] = ["text", "code", "link", "color", "image", "file"];

export const DEFAULT_TYPE_COLORS: TypeColors = {
  text: "#E6BF4A",
  code: "#5AD3A2",
  link: "#68C6F8",
  color: "#B89EF8",
  image: "#EA85A3",
  file: "#F2A66B",
};

export const DEFAULT_SETTINGS: ClipboardSettings = {
  closeOnCopy: true,
  edgeDirection: "right",
  clearIncludePinned: false,
  typeColors: { ...DEFAULT_TYPE_COLORS },
};

export const EDGE_META: Record<EdgeDirection, EdgeMetaEntry> = {
  top: { label: "顶部便签栏", short: "顶部", horizontal: true },
  right: { label: "右侧便签贴", short: "右侧", horizontal: false },
  bottom: { label: "底部便签栏", short: "底部", horizontal: true },
  left: { label: "左侧便签贴", short: "左侧", horizontal: false },
};

export const TYPE_META: Record<FilterType, { label: string }> = {
  all: { label: "全部" },
  pin: { label: "已置顶" },
  text: { label: "文本" },
  code: { label: "代码" },
  link: { label: "链接" },
  color: { label: "色值" },
  image: { label: "图片" },
  file: { label: "文件" },
};

export function isEdgeDirection(value: unknown): value is EdgeDirection {
  return value === "top" || value === "right" || value === "bottom" || value === "left";
}

export function isNoteType(value: unknown): value is NoteType {
  return (
    value === "text" ||
    value === "code" ||
    value === "link" ||
    value === "color" ||
    value === "image" ||
    value === "file"
  );
}

export function isFilterType(value: unknown): value is FilterType {
  return value === "all" || value === "pin" || isNoteType(value);
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeHex(hex: unknown, fallback: string): string {
  if (typeof hex === "string" && HEX_RE.test(hex.trim())) {
    return hex.trim().toUpperCase();
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  ratio: number
): [number, number, number] {
  return [
    Math.round(a[0] * (1 - ratio) + b[0] * ratio),
    Math.round(a[1] * (1 - ratio) + b[1] * ratio),
    Math.round(a[2] * (1 - ratio) + b[2] * ratio),
  ];
}

function rgbToHex(rgb: [number, number, number]): string {
  return (
    "#" +
    rgb
      .map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

export function applyTypeColorVars(typeColors: TypeColors, resolvedTheme: "dark" | "light"): void {
  const isLight = resolvedTheme === "light";
  const rootStyle = document.documentElement?.style;
  if (!rootStyle) return;
  const baseSurface: [number, number, number] = isLight ? [255, 255, 255] : [32, 33, 38];
  const baseText: [number, number, number] = isLight ? [26, 28, 34] : [250, 250, 252];

  for (const t of NOTE_TYPES) {
    const hex = normalizeHex(typeColors[t], DEFAULT_TYPE_COLORS[t]);
    const rgb = hexToRgb(hex);
    const bg = rgbToHex(mixRgb(baseSurface, rgb, isLight ? 0.16 : 0.15));
    const textRgb = mixRgb(baseText, rgb, isLight ? 0.24 : 0.14);
    const textHex = rgbToHex(textRgb);
    const borderAlpha = isLight ? 0.22 : 0.26;
    const foldAlpha = isLight ? 0.28 : 0.24;

    rootStyle.setProperty(`--type-${t}-bg`, bg);
    rootStyle.setProperty(`--type-${t}-top`, hex);
    rootStyle.setProperty(`--type-${t}-border`, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${borderAlpha})`);
    rootStyle.setProperty(`--type-${t}-fold`, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${foldAlpha})`);
    rootStyle.setProperty(`--type-${t}-text`, textHex);
    rootStyle.setProperty(`--type-${t}-sub`, `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, 0.64)`);
  }
}

const IMAGE_EXTS = new Set([
  "jpg", "jpeg", "png", "webp", "gif", "bmp", "svg", "ico", "avif", "heic", "heif", "tif", "tiff", "jfif",
]);

function isImageFileEntry(f: ClipboardFileEntry | null | undefined): boolean {
  if (!f || f.isDir) return false;
  const ext = String(f.ext || "").replace(/^\./, "").toLowerCase();
  if (ext && IMAGE_EXTS.has(ext)) return true;
  const name = String(f.name || f.path || "");
  const m = name.match(/\.([a-z0-9]+)$/i);
  return Boolean(m && IMAGE_EXTS.has(m[1].toLowerCase()));
}

export function isFilesItem(item: ClipboardHistoryItem | null | undefined): boolean {
  return Boolean(item && (item.kind === "files" || (Array.isArray(item.files) && item.files.length > 0)));
}

function isImageFilesItem(item: ClipboardHistoryItem): boolean {
  if (!isFilesItem(item)) return false;
  const files = Array.isArray(item.files) ? item.files : [];
  return files.length > 0 && files.every((f) => isImageFileEntry(f));
}

export function hasPreviewImage(item: ClipboardHistoryItem | null | undefined): boolean {
  if (!item) return false;
  if (item.kind === "image") return true;
  if (isImageFilesItem(item)) return true;
  return false;
}

const classifyCache = new Map<string, NoteType>();
const searchTextCache = new Map<string, string>();

function cacheKeyFor(item: ClipboardHistoryItem): string {
  return `${item.id}:${item.updatedAt || 0}:${item.kind || ""}`;
}

export function classifyItem(item: ClipboardHistoryItem | null | undefined): NoteType {
  if (!item) return "text";
  const key = cacheKeyFor(item);
  const cached = classifyCache.get(key);
  if (cached) return cached;

  let result: NoteType = "text";
  if (item.kind === "image") {
    result = "image";
  } else if (isFilesItem(item)) {
    result = isImageFilesItem(item) ? "image" : "file";
  } else {
    const raw = (item.text ?? item.preview ?? "").trim();
    if (/^(#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\([^)]+\)|hsla?\([^)]+\))$/.test(raw)) {
      result = "color";
    } else if (/^https?:\/\/\S+$/i.test(raw)) {
      result = "link";
    } else if (
      /^([A-Za-z]:\\|\\\\|\/(Users|home|etc|var|opt|tmp|Applications)\/)/.test(raw) &&
      !raw.includes("\n") &&
      raw.length < 260
    ) {
      result = "file";
    } else if (
      (raw.startsWith("{") && raw.endsWith("}")) ||
      (raw.startsWith("[") && raw.endsWith("]")) ||
      /\b(const|let|var|function|async|await|import|export|return|class|interface|struct|fn|pub|def|SELECT|INSERT|UPDATE|DELETE|CREATE)\b/.test(raw) ||
      /[;{}()=>]{2,}/.test(raw) ||
      (raw.includes("\n") && /^\s{2,}/m.test(raw))
    ) {
      result = "code";
    }
  }

  if (classifyCache.size > 400) classifyCache.clear();
  classifyCache.set(key, result);
  return result;
}

export function getSearchableText(item: ClipboardHistoryItem | null | undefined): string {
  if (!item) return "";
  const key = cacheKeyFor(item);
  const cached = searchTextCache.get(key);
  if (cached !== undefined) return cached;

  let text: string;
  if (isFilesItem(item)) {
    const files = Array.isArray(item.files) ? item.files : [];
    const parts: string[] = [item.preview ?? "", item.text ?? ""];
    for (const f of files) {
      if (f?.name) parts.push(f.name);
      if (f?.path) parts.push(f.path);
      if (f?.ext) parts.push(f.ext);
    }
    text = parts.join(" ").toLowerCase();
  } else {
    text = String(item.text ?? item.preview ?? "").toLowerCase();
  }

  if (searchTextCache.size > 400) searchTextCache.clear();
  searchTextCache.set(key, text);
  return text;
}

function formatFileSize(bytes?: number | null): string {
  const n = Number(bytes ?? 0);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getParentDir(fullPath?: string): string {
  if (!fullPath) return "";
  const trimmed = String(fullPath).replace(/[\\/]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return idx > 0 ? trimmed.slice(0, idx) : "";
}

function formatRelativeTime(ts?: number): string {
  if (!ts) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return `${Math.floor(diffSec / 86400)} 天前`;
}

export function buildEdgeWindowSpec(direction: EdgeDirection, pinned = false): EdgeWindowSpec {
  const dir: EdgeDirection = isEdgeDirection(direction) ? direction : "right";
  const isHoriz = EDGE_META[dir].horizontal;
  const base: EdgeWindowSpec = {
    pageId: EDGE_PAGE_ID,
    featureCode: EDGE_PAGE_ID,
    mode: "custom",
    entry: "edge.html",
    label: EDGE_WINDOW_LABEL,
    title: `剪切板 · ${EDGE_META[dir].label}`,
    anchor: dir,
    margin: 12,
    transparent: true,
    shadow: false,
    alwaysOnTop: true,
    hideOnBlur: !pinned,
    hideMainWindow: true,
    decorations: false,
    resizable: false,
    skipTaskbar: true,
    reusable: true,
  };
  if (isHoriz) {
    return { ...base, widthPercent: 94, height: 268 };
  }
  return { ...base, width: 356, heightPercent: 86 };
}

export function computeEdgeLogicalBounds(direction: EdgeDirection): EdgeBounds {
  const dir: EdgeDirection = isEdgeDirection(direction) ? direction : "right";
  const isHoriz = EDGE_META[dir].horizontal;
  const scr: ExtendedScreen = window.screen;
  const availLeft = typeof scr.availLeft === "number" && Number.isFinite(scr.availLeft) ? scr.availLeft : 0;
  const availTop = typeof scr.availTop === "number" && Number.isFinite(scr.availTop) ? scr.availTop : 0;
  const availW = Number.isFinite(scr.availWidth) && scr.availWidth > 320 ? scr.availWidth : 1920;
  const availH = Number.isFinite(scr.availHeight) && scr.availHeight > 240 ? scr.availHeight : 1040;
  const margin = 12;

  if (isHoriz) {
    const width = Math.max(320, Math.round(availW * 0.94));
    const height = 268;
    const x = Math.round(availLeft + (availW - width) / 2);
    const y = dir === "top" ? Math.round(availTop + margin) : Math.round(availTop + availH - height - margin);
    return { x, y, width, height };
  }
  const width = 356;
  const height = Math.max(360, Math.round(availH * 0.86));
  const x = dir === "left" ? Math.round(availLeft + margin) : Math.round(availLeft + availW - width - margin);
  const y = Math.round(availTop + (availH - height) / 2);
  return { x, y, width, height };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export async function loadSettings(client: LukitClient): Promise<ClipboardSettings> {
  try {
    const raw = await client.sync.read();
    if (isRecord(raw)) {
      const mergedColors: TypeColors = { ...DEFAULT_TYPE_COLORS };
      if (isRecord(raw.typeColors)) {
        for (const t of NOTE_TYPES) {
          mergedColors[t] = normalizeHex(raw.typeColors[t], DEFAULT_TYPE_COLORS[t]);
        }
      }
      return {
        closeOnCopy: typeof raw.closeOnCopy === "boolean" ? raw.closeOnCopy : DEFAULT_SETTINGS.closeOnCopy,
        edgeDirection: isEdgeDirection(raw.edgeDirection) ? raw.edgeDirection : DEFAULT_SETTINGS.edgeDirection,
        clearIncludePinned: Boolean(raw.clearIncludePinned),
        typeColors: mergedColors,
      };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_SETTINGS, typeColors: { ...DEFAULT_TYPE_COLORS } };
}

export async function saveSettings(client: LukitClient, settings: ClipboardSettings): Promise<void> {
  try {
    const payload: Record<string, unknown> = {
      closeOnCopy: settings.closeOnCopy,
      edgeDirection: settings.edgeDirection,
      clearIncludePinned: settings.clearIncludePinned,
      typeColors: { ...settings.typeColors },
    };
    await client.sync.write(payload);
  } catch {
    // ignore
  }
}

export async function getEdgeShortcut(client: LukitClient): Promise<string> {
  try {
    const res = await client.shortcuts.list();
    const items = Array.isArray(res?.items) ? res.items : [];
    const hit =
      items.find((it) => it.featureCode === EDGE_PAGE_ID) ??
      items.find((it) => it.openMode === "window");
    if (!hit) return "";
    // 兼容当前宿主返回的 hotkey 字段与 SDK 类型声明的 shortcut 字段
    const raw = hit as { shortcut?: string; hotkey?: string };
    return raw.hotkey ?? raw.shortcut ?? "";
  } catch {
    return "";
  }
}

export function formatShortcutFromEvent(e: KeyboardEvent): string | null {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Super");
  const ignore = new Set(["Control", "Alt", "Shift", "Meta"]);
  if (ignore.has(e.key)) return null;
  let key = e.key;
  if (key === " ") key = "Space";
  else if (key.length === 1) key = key.toUpperCase();
  parts.push(key);
  return parts.join("+");
}

function getTypeIcon(type: NoteType, size = 12): string {
  switch (type) {
    case "code":
      return StickyIcons.code(size);
    case "link":
      return StickyIcons.link(size);
    case "image":
      return StickyIcons.image(size);
    case "file":
      return StickyIcons.file(size);
    case "color":
      return StickyIcons.color(size);
    case "text":
      return StickyIcons.text(size);
  }
}

export function renderNoteCard(
  item: ClipboardHistoryItem,
  idx: number,
  imageCache: Map<string, string>
): string {
  const type = classifyItem(item);
  const typeIcon = getTypeIcon(type, 12);

  const filesList = isFilesItem(item) && Array.isArray(item.files) ? item.files : [];
  let labelText = TYPE_META[type].label;
  if (item.kind === "image") {
    const sz = formatFileSize(item.sizeBytes);
    labelText = `${item.width ?? "?"} × ${item.height ?? "?"}${sz ? ` · ${sz}` : ""}`;
  } else if (filesList.length === 1) {
    const f0 = filesList[0];
    const sz = formatFileSize(f0.size ?? item.sizeBytes);
    const isImgFile = isImageFileEntry(f0);
    const kindLabel = f0.isDir
      ? "文件夹"
      : f0.ext
        ? `${f0.ext.toUpperCase()} ${isImgFile ? "图片" : "文件"}`
        : isImgFile
          ? "图片"
          : "文件";
    labelText = sz ? `${kindLabel} · ${sz}` : kindLabel;
  } else if (filesList.length > 1) {
    const sz = formatFileSize(item.sizeBytes);
    const unit = isImageFilesItem(item) ? "张图片" : "个文件";
    labelText = `${filesList.length} ${unit}${sz ? ` · ${sz}` : ""}`;
  }

  const text = item.text ?? item.preview ?? "";
  let bodyHtml = "";
  if (item.kind === "image") {
    const cached = imageCache.get(item.id);
    const dataUrl = cached && cached !== "__ERR__" ? cached : "";
    bodyHtml = `
      <div class="note-img-wrap" data-lazy-img="${escHtml(item.id)}">
        ${
          dataUrl
            ? `<img src="${escHtml(dataUrl)}" alt="剪贴板图片" decoding="async" />`
            : `<span class="note-sub" style="font-size:11px;">${cached === "__ERR__" ? "暂无预览" : "加载中..."}</span>`
        }
      </div>
    `;
  } else if (filesList.length > 0) {
    if (isImageFilesItem(item) || (filesList.length === 1 && hasPreviewImage(item))) {
      const f0 = filesList[0];
      const cached = imageCache.get(item.id);
      const hasValidImg = Boolean(cached && cached !== "__ERR__");
      const pathLabel =
        filesList.length > 1 ? `${f0.path} 等 ${filesList.length} 张` : f0.path || f0.name || "";
      const extBadge = (f0.ext || "IMG").toUpperCase();
      bodyHtml = `
        <div class="note-img-file-wrap">
          <div class="note-img-wrap note-img-wrap-compact" data-lazy-img="${escHtml(item.id)}">
            ${
              hasValidImg && cached
                ? `<img src="${escHtml(cached)}" alt="${escHtml(f0.name)}" decoding="async" />`
                : `<span class="note-img-placeholder">${StickyIcons.image(15)}<span>${escHtml(extBadge)}</span></span>`
            }
          </div>
          <div class="note-sub note-img-path" title="${escHtml(pathLabel)}">${escHtml(pathLabel)}</div>
        </div>
      `;
    } else if (filesList.length === 1) {
      const f0 = filesList[0];
      const badge = f0.isDir ? "DIR" : f0.ext ? f0.ext.slice(0, 5).toUpperCase() : "FILE";
      const parent = getParentDir(f0.path);
      bodyHtml = `
        <div class="note-file-list">
          <div class="note-file-row">
            <span class="note-file-ext">${escHtml(badge)}</span>
            <span class="note-file-name" title="${escHtml(f0.path)}">${escHtml(f0.name)}</span>
          </div>
          ${parent ? `<div class="note-sub note-file-sub" title="${escHtml(parent)}">${escHtml(parent)}</div>` : ""}
        </div>
      `;
    } else {
      const shown = filesList.slice(0, 2);
      const extra = filesList.length - shown.length;
      bodyHtml = `
        <div class="note-file-list">
          ${shown
            .map((f) => {
              const badge = f.isDir ? "DIR" : f.ext ? f.ext.slice(0, 4).toUpperCase() : "FILE";
              return `
              <div class="note-file-row">
                <span class="note-file-ext">${escHtml(badge)}</span>
                <span class="note-file-name" title="${escHtml(f.path)}">${escHtml(f.name)}</span>
              </div>
            `;
            })
            .join("")}
          ${extra > 0 ? `<div class="note-sub note-file-sub">另有 ${extra} 项</div>` : ""}
        </div>
      `;
    }
  } else if (type === "color") {
    bodyHtml = `
      <div class="note-color-chip">
        <div class="note-swatch" style="background:${escHtml(text.trim())};"></div>
        <div style="min-width:0;">
          <div class="note-color-hex">${escHtml(text.trim())}</div>
          <div class="note-sub">点击复制色值</div>
        </div>
      </div>
    `;
  } else if (type === "code") {
    bodyHtml = `<div class="note-code">${escHtml(text)}</div>`;
  } else if (type === "link") {
    bodyHtml = `<div class="note-link">${escHtml(text)}</div>`;
  } else if (type === "file") {
    const parts = text.trim().split(/[\\/]/);
    const name = parts[parts.length - 1] || text.trim();
    bodyHtml = `<div class="note-text" style="font-weight:600;">${escHtml(name)}</div><div class="note-sub">${escHtml(text.trim())}</div>`;
  } else {
    bodyHtml = `<div class="note-text">${escHtml(text)}</div>`;
  }

  return `
    <div class="note-card ${item.pinned ? "is-pinned" : ""}"
         data-note-type="${type}" data-id="${escHtml(item.id)}" data-idx="${idx}">
      <div class="note-head">
        <span class="note-badge">${typeIcon}<span>${escHtml(labelText)}</span></span>
        <div class="note-actions">
          <button class="note-mini-btn" data-act="paste" title="直接输入到光标处">${StickyIcons.pasteInput(13)}</button>
          <button class="note-mini-btn" data-act="delete" title="删除">${StickyIcons.trash(13)}</button>
          <button class="note-mini-btn ${item.pinned ? "is-pinned" : ""}" data-act="pin" title="${item.pinned ? "取消置顶" : "置顶便签"}">${StickyIcons.pin(item.pinned, 13)}</button>
        </div>
      </div>
      <div class="note-body">${bodyHtml}</div>
      <div class="note-foot">
        <span>${formatRelativeTime(item.updatedAt)}</span>
        ${idx < 9 ? `<span class="note-kbd">Ctrl+${idx + 1}</span>` : ""}
      </div>
    </div>
  `;
}

export async function copyItemToClipboard(
  client: LukitClient,
  item: ClipboardHistoryItem
): Promise<boolean> {
  const isRich = item.kind === "image" || isFilesItem(item);
  try {
    await client.clipboardHistory.copy(item.id);
    return true;
  } catch (err) {
    const text = item.text ?? item.preview;
    if (!isRich && text) {
      try {
        await client.clipboard.write(text);
        return true;
      } catch {
        // rethrow original error below
      }
    }
    throw err;
  }
}

export async function pasteItemToCursor(
  client: LukitClient,
  item: ClipboardHistoryItem,
  options: PasteOptions = {}
): Promise<boolean> {
  const keepOpen = Boolean(options.keepOpen);
  const pasteWhileOpen = Boolean(options.pasteWhileOpen);
  const isRich = item.kind === "image" || isFilesItem(item);
  try {
    const payload: { id: string; keepOpen: boolean; pasteWhileOpen: boolean } = {
      id: item.id,
      keepOpen,
      pasteWhileOpen,
    };
    await client.invoke("clipboardHistory.paste", payload);
    return true;
  } catch (err) {
    const text = item.text ?? item.preview;
    if (!isRich && text) {
      if (!keepOpen) {
        try {
          await client.window.hideAndPaste({ text });
          return true;
        } catch {
          // fallback to clipboard write
        }
      }
      await client.clipboard.write(text);
      return true;
    }
    throw err;
  }
}

export function createPinnedOrderController(): PinnedOrderController {
  let lockedOrder: string[] | null = null;
  const suppressedIds = new Set<string>();

  return {
    reset(): void {
      lockedOrder = null;
      suppressedIds.clear();
    },
    markSelfCopied(id: string, currentItems: ClipboardHistoryItem[], isPinnedWindow: boolean): void {
      if (!isPinnedWindow || !id) return;
      suppressedIds.add(id);
      if (!lockedOrder && currentItems.length > 0) {
        lockedOrder = currentItems.map((it) => it.id);
      }
    },
    reconcile(serverItems: ClipboardHistoryItem[]): ClipboardHistoryItem[] {
      if (!Array.isArray(serverItems)) return [];
      if (!lockedOrder) return serverItems;

      const byIdMap = new Map(serverItems.map((it) => [it.id, it]));
      const knownSet = new Set(lockedOrder);
      const newExternal: ClipboardHistoryItem[] = [];
      for (const it of serverItems) {
        if (!knownSet.has(it.id)) newExternal.push(it);
      }

      const existingOrdered: ClipboardHistoryItem[] = [];
      for (const id of lockedOrder) {
        const found = byIdMap.get(id);
        if (found) existingOrdered.push(found);
      }

      const externalBumped: ClipboardHistoryItem[] = [];
      const serverIndexMap = new Map(serverItems.map((it, idx) => [it.id, idx]));
      const firstNonPinnedServerIdx = serverItems.findIndex((it) => !it.pinned);
      for (const it of existingOrdered) {
        if (suppressedIds.has(it.id)) continue;
        const sIdx = serverIndexMap.get(it.id);
        const lIdx = lockedOrder.indexOf(it.id);
        if (
          sIdx !== undefined &&
          ((it.pinned && sIdx === 0 && lIdx > 0) ||
            (!it.pinned && sIdx === firstNonPinnedServerIdx && lIdx > firstNonPinnedServerIdx))
        ) {
          externalBumped.push(it);
        }
      }

      const bumpedSet = new Set(externalBumped.map((it) => it.id));
      const pinnedFinal: ClipboardHistoryItem[] = [];
      const normalFinal: ClipboardHistoryItem[] = [];
      for (const it of [
        ...newExternal,
        ...externalBumped,
        ...existingOrdered.filter((x) => !bumpedSet.has(x.id)),
      ]) {
        if (it.pinned) pinnedFinal.push(it);
        else normalFinal.push(it);
      }

      const merged = [...pinnedFinal, ...normalFinal];
      lockedOrder = merged.map((it) => it.id);
      return merged;
    },
  };
}

export function computeListSignature(items: ClipboardHistoryItem[], extras = ""): string {
  if (!items.length) return `0|${extras}`;
  const parts = [String(items.length), extras];
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    parts.push(`${it.id}:${it.pinned ? 1 : 0}:${it.updatedAt || 0}`);
  }
  return parts.join("|");
}

export function bindSafeListInteractions(
  container: HTMLElement,
  onInvoke: (event: MouseEvent) => void
): SafeListController {
  let pointerDown = false;
  let deferredRefresh = false;

  container.addEventListener(
    "pointerdown",
    () => {
      pointerDown = true;
    },
    true
  );

  const releasePointer = (): void => {
    if (!pointerDown) return;
    pointerDown = false;
    if (deferredRefresh) {
      deferredRefresh = false;
      container.dispatchEvent(new CustomEvent("sticky:deferred-refresh"));
    }
  };
  window.addEventListener("pointerup", releasePointer, true);
  window.addEventListener("pointercancel", releasePointer, true);

  container.addEventListener("click", (e) => {
    onInvoke(e);
  });

  return {
    isPointerDown: () => pointerDown,
    requestDeferredRefresh: () => {
      deferredRefresh = true;
    },
  };
}

export function createViewportImageLoader(
  container: HTMLElement,
  imageCache: Map<string, string>,
  client: LukitClient
): ViewportImageLoader {
  let observer: IntersectionObserver | null = null;
  let inFlight = 0;
  const MAX_CONCURRENT = 3;
  const queue: string[] = [];
  const queuedIds = new Set<string>();

  function pump(): void {
    while (inFlight < MAX_CONCURRENT && queue.length > 0) {
      const id = queue.shift();
      if (!id) continue;
      if (imageCache.has(id)) {
        queuedIds.delete(id);
        continue;
      }
      inFlight += 1;
      client.clipboardHistory
        .getImage(id, { full: false })
        .then((res) => {
          if (res?.dataUrl) {
            imageCache.set(id, res.dataUrl);
            const slot = container.querySelector(`[data-lazy-img="${CSS.escape(id)}"]`);
            if (slot) {
              slot.innerHTML = `<img src="${escHtml(res.dataUrl)}" alt="剪贴板图片" decoding="async" />`;
            }
          } else {
            imageCache.set(id, "__ERR__");
          }
        })
        .catch(() => {
          imageCache.set(id, "__ERR__");
        })
        .finally(() => {
          inFlight -= 1;
          queuedIds.delete(id);
          pump();
        });
    }
  }

  function ensureObserver(): void {
    if (observer || typeof IntersectionObserver !== "function") return;
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target;
          const id = el.getAttribute("data-lazy-img");
          observer?.unobserve(el);
          if (!id || imageCache.has(id) || queuedIds.has(id)) continue;
          queuedIds.add(id);
          queue.push(id);
        }
        pump();
      },
      { root: container, rootMargin: "160px" }
    );
  }

  return {
    observeNew(): void {
      const slots = container.querySelectorAll("[data-lazy-img]");
      if (!slots.length) return;
      ensureObserver();
      if (!observer) {
        slots.forEach((el) => {
          const id = el.getAttribute("data-lazy-img");
          if (id && !imageCache.has(id) && !queuedIds.has(id)) {
            queuedIds.add(id);
            queue.push(id);
          }
        });
        pump();
        return;
      }
      slots.forEach((el) => {
        const id = el.getAttribute("data-lazy-img");
        if (id && !imageCache.has(id) && !el.querySelector("img")) {
          observer?.observe(el);
        }
      });
    },
    disconnect(): void {
      observer?.disconnect();
      queue.length = 0;
      queuedIds.clear();
    },
  };
}
