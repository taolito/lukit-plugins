import "@lukit-plugins/shared/tokens.css";
import "./style.css";
import { bindLukitTheme, byId } from "@lukit-plugins/shared";
import { createLukitClient, type NotificationLevel } from "@taolito/lukit-plugin-sdk";
import {
  decodeImageDataUrl,
  encodeTextToQrCanvas,
  isErrorCorrectionLevel,
  type ErrorCorrectionLevel,
} from "./qr";

const URL_REGEX = /^(https?:\/\/[^\s/$.?#].[^\s]*|www\.[^\s/$.?#].[^\s]*)$/i;
const lukit = createLukitClient();

interface QrState {
  qrText: string;
  ecLevel: ErrorCorrectionLevel;
  qrSourceMode: "generated" | "parsed" | "empty";
  parsedSourceName: string;
  parsedImageDataUrl: string;
  parsedStatus: "idle" | "ok" | "error";
  capturing: boolean;
}

interface ContentTypeInfo {
  label: string;
  kind: "empty" | "url" | "wifi" | "mail" | "text";
  url: string | null;
}

interface QrAttachmentFile {
  name?: string;
}

interface QrAttachment {
  kind?: string;
  text?: string;
  dataUrl?: string;
  filePath?: string;
  files?: QrAttachmentFile[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function readAttachment(raw: unknown): QrAttachment | null {
  if (!isRecord(raw)) return null;
  const filesRaw = raw.files;
  const files: QrAttachmentFile[] | undefined = Array.isArray(filesRaw)
    ? filesRaw.map((entry) =>
        isRecord(entry) && typeof entry.name === "string" ? { name: entry.name } : {}
      )
    : undefined;
  return {
    kind: typeof raw.kind === "string" ? raw.kind : undefined,
    text: typeof raw.text === "string" ? raw.text : undefined,
    dataUrl: typeof raw.dataUrl === "string" ? raw.dataUrl : undefined,
    filePath: typeof raw.filePath === "string" ? raw.filePath : undefined,
    files,
  };
}

const state: QrState = {
  qrText: "",
  ecLevel: "M",
  qrSourceMode: "empty",
  parsedSourceName: "",
  parsedImageDataUrl: "",
  parsedStatus: "idle",
  capturing: false,
};

const el = {
  root: byId("pluginRoot"),
  contentTypeBadge: byId("contentTypeBadge"),
  charCounter: byId("charCounter"),
  qrTextarea: byId<HTMLTextAreaElement>("qrTextarea"),
  copyTextBtn: byId<HTMLButtonElement>("copyTextBtn"),
  openUrlBtn: byId<HTMLButtonElement>("openUrlBtn"),
  clearTextBtn: byId<HTMLButtonElement>("clearTextBtn"),
  bridgeBadge: byId("bridgeBadge"),
  qrStateBadge: byId("qrStateBadge"),
  ecLevelGroup: byId("ecLevelGroup"),
  qrDropStage: byId("qrDropStage"),
  qrFrame: byId("qrFrame"),
  qrCanvas: byId<HTMLCanvasElement>("qrCanvas"),
  parsedPreviewImg: byId<HTMLImageElement>("parsedPreviewImg"),
  qrEmptyState: byId("qrEmptyState"),
  sourceFileTag: byId("sourceFileTag"),
  sourceFileName: byId("sourceFileName"),
  copyQrImgBtn: byId<HTMLButtonElement>("copyQrImgBtn"),
  downloadQrBtn: byId<HTMLButtonElement>("downloadQrBtn"),
  captureQrBtn: byId<HTMLButtonElement>("captureQrBtn"),
};

let pulseTimer: number | undefined;

// ==================== UTILITIES ====================
function notifySystem(
  body: string,
  level: NotificationLevel = "error",
  tag = "qrcode-notice"
): void {
  void lukit.notification.send({ title: "二维码", body, level, tag }).catch(() => {});
}

function normalizeUrl(text: string): string | null {
  const trimmed = String(text || "").trim();
  if (!URL_REGEX.test(trimmed)) return null;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function detectContentType(text: string): ContentTypeInfo {
  const trimmed = String(text || "").trim();
  if (!trimmed) return { label: "待输入", kind: "empty", url: null };
  const url = normalizeUrl(trimmed);
  if (url) return { label: "链接", kind: "url", url };
  if (/^WIFI:/i.test(trimmed)) return { label: "Wi-Fi", kind: "wifi", url: null };
  if (/^mailto:/i.test(trimmed)) return { label: "邮箱", kind: "mail", url: null };
  return { label: "纯文本", kind: "text", url: null };
}

function pulseBridge(direction: "left" | "right"): void {
  el.bridgeBadge.classList.remove("is-pulse-right", "is-pulse-left");
  void el.bridgeBadge.offsetWidth;
  el.bridgeBadge.classList.add(direction === "left" ? "is-pulse-left" : "is-pulse-right");
  window.clearTimeout(pulseTimer);
  pulseTimer = window.setTimeout(() => {
    el.bridgeBadge.classList.remove("is-pulse-right", "is-pulse-left");
  }, 480);
}

function guessMimeFromName(name?: string): string {
  const lower = String(name || "").toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".bmp")) return "image/bmp";
  return "image/png";
}

// ==================== WORKBENCH ACTIONS ====================
function clearWorkbenchState(): void {
  state.qrText = "";
  state.qrSourceMode = "empty";
  state.parsedImageDataUrl = "";
  state.parsedSourceName = "";
  state.parsedStatus = "idle";
  lukit.input.clear({ silent: true });
  render();
}

async function parseImageDataUrl(dataUrl: string, fileName?: string): Promise<boolean> {
  const res = await decodeImageDataUrl(dataUrl, { maxDim: 1600, fillWhite: true });
  state.parsedSourceName = fileName || "图片";
  state.parsedImageDataUrl = dataUrl;
  state.qrSourceMode = "parsed";

  if (res.ok) {
    state.qrText = res.text;
    state.parsedStatus = "ok";
    render();
    pulseBridge("left");
    return true;
  }

  state.qrText = "";
  state.parsedStatus = "error";
  lukit.input.clear({ silent: true });
  render();
  return false;
}

function handleDroppedFile(file?: File | null): void {
  if (!file || !file.type.startsWith("image/")) {
    notifySystem("请选择 PNG / JPG / WebP 等图片文件", "warning", "qr-format");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = typeof reader.result === "string" ? reader.result : "";
    if (dataUrl) void parseImageDataUrl(dataUrl, file.name);
  };
  reader.readAsDataURL(file);
}

// ==================== RENDER ====================
function render(): void {
  if (el.qrTextarea.value !== state.qrText) {
    el.qrTextarea.value = state.qrText;
  }

  const text = state.qrText;
  const typeInfo = detectContentType(text);
  el.charCounter.textContent = `${text.length} 字符`;

  el.contentTypeBadge.textContent = typeInfo.label;
  el.contentTypeBadge.className =
    "status-pill " +
    (typeInfo.kind === "url"
      ? "is-accent"
      : typeInfo.kind === "wifi"
        ? "is-success"
        : typeInfo.kind === "empty"
          ? "is-warn"
          : "is-accent");

  el.openUrlBtn.style.display = typeInfo.url ? "inline-flex" : "none";
  el.copyTextBtn.disabled = !text.trim();
  el.clearTextBtn.disabled = !text.trim() && state.qrSourceMode !== "parsed";

  el.ecLevelGroup.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.ec === state.ecLevel);
  });

  if (state.qrSourceMode === "parsed" && state.parsedImageDataUrl) {
    el.qrFrame.style.display = "flex";
    el.qrEmptyState.style.display = "none";
    el.qrCanvas.style.display = "none";
    el.parsedPreviewImg.style.display = "block";
    el.parsedPreviewImg.src = state.parsedImageDataUrl;

    if (state.parsedSourceName) {
      el.sourceFileTag.style.display = "inline-flex";
      el.sourceFileName.textContent = state.parsedSourceName;
    } else {
      el.sourceFileTag.style.display = "none";
    }

    el.qrStateBadge.style.display = "inline-flex";
    if (state.parsedStatus === "ok") {
      el.qrStateBadge.textContent = "解析成功";
      el.qrStateBadge.className = "status-pill is-success";
    } else {
      el.qrStateBadge.textContent = "解析失败";
      el.qrStateBadge.className = "status-pill is-danger";
    }
    el.copyQrImgBtn.disabled = false;
    el.downloadQrBtn.disabled = false;
  } else if (text.trim()) {
    el.qrFrame.style.display = "flex";
    el.qrEmptyState.style.display = "none";
    el.parsedPreviewImg.style.display = "none";
    el.qrCanvas.style.display = "block";
    el.sourceFileTag.style.display = "none";
    el.qrStateBadge.style.display = "none";

    const ok = encodeTextToQrCanvas(text, el.qrCanvas, state.ecLevel, 240);
    if (!ok) {
      el.qrStateBadge.style.display = "inline-flex";
      el.qrStateBadge.textContent = "内容过长";
      el.qrStateBadge.className = "status-pill is-warn";
    }
    el.copyQrImgBtn.disabled = !ok;
    el.downloadQrBtn.disabled = !ok;
  } else {
    el.qrFrame.style.display = "none";
    el.qrEmptyState.style.display = "flex";
    el.sourceFileTag.style.display = "none";
    el.qrStateBadge.style.display = "none";
    el.copyQrImgBtn.disabled = true;
    el.downloadQrBtn.disabled = true;
  }
}

// ==================== ACTIONS ====================
async function copyText(): Promise<void> {
  if (!state.qrText.trim()) return;
  try {
    await lukit.clipboard.write(state.qrText);
    await lukit.window.hide();
  } catch {
    notifySystem("复制失败", "error", "qr-copy");
  }
}

async function openExternalUrl(): Promise<void> {
  const url = normalizeUrl(state.qrText);
  if (!url) return;
  try {
    await lukit.shell.openExternal(url);
  } catch {
    notifySystem("打开链接失败", "error", "qr-open-url");
  }
}

function getExportPngDataUrl(size = 512): string | null {
  if (state.qrSourceMode === "parsed" && state.parsedImageDataUrl) {
    if (state.parsedImageDataUrl.startsWith("data:image/png")) {
      return state.parsedImageDataUrl;
    }
    const img = el.parsedPreviewImg;
    if (img.naturalWidth > 0) {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        return c.toDataURL("image/png");
      }
    }
  }
  const c = document.createElement("canvas");
  if (!encodeTextToQrCanvas(state.qrText, c, state.ecLevel, size, 2)) return null;
  return c.toDataURL("image/png");
}

async function copyQrImage(): Promise<void> {
  const pngDataUrl = getExportPngDataUrl(512);
  if (!pngDataUrl) return;
  try {
    await lukit.clipboard.writeImage({ dataUrl: pngDataUrl });
    await lukit.window.hide();
  } catch {
    notifySystem("复制图片失败", "error", "qr-copy-img");
  }
}

async function saveQrPng(): Promise<void> {
  const pngDataUrl = getExportPngDataUrl(512);
  if (!pngDataUrl) return;
  try {
    await lukit.dialog.saveFile({
      title: "保存二维码图片",
      defaultName: `qrcode-${Date.now()}.png`,
      filters: [{ name: "PNG 图片", extensions: ["png"] }],
      dataUrl: pngDataUrl,
    });
  } catch {
    notifySystem("保存图片失败", "error", "qr-save-img");
  }
}

async function pickLocalImage(): Promise<void> {
  try {
    const res = await lukit.dialog.openFile({
      title: "选择二维码图片",
      filters: [{ name: "图片文件", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"] }],
      readAs: "base64",
    });
    if (!res || res.canceled || !res.base64) return;
    const mime = guessMimeFromName(res.name ?? res.path);
    const dataUrl = res.base64.startsWith("data:")
      ? res.base64
      : `data:${mime};base64,${res.base64}`;
    await parseImageDataUrl(dataUrl, res.name || "本地图片");
  } catch {
    notifySystem("打开图片失败", "error", "qr-open-img");
  }
}

async function startScreenCapture(options: { exitPluginOnOpen?: boolean } = {}): Promise<void> {
  if (state.capturing) return;
  state.capturing = true;
  el.captureQrBtn.disabled = true;

  try {
    await lukit.window.open({
      pageId: "capture",
      display: "virtual",
      hideMainWindow: true,
    });
    if (options.exitPluginOnOpen) {
      lukit.escape();
    }
  } catch (err) {
    notifySystem(errorMessage(err, "启动截图失败"), "error", "qr-capture");
  } finally {
    state.capturing = false;
    el.captureQrBtn.disabled = false;
  }
}

async function applyCapturedRouteResult(params: unknown): Promise<void> {
  if (!isRecord(params)) return;
  const ok = Boolean(params.ok);
  const text = typeof params.text === "string" ? params.text : "";
  const name =
    typeof params.name === "string" && params.name ? params.name : "屏幕截图.png";
  let cropDataUrl = "";
  try {
    const blob = await lukit.storage.readBlob("capture-result.png");
    if (blob?.exists && blob.base64) {
      cropDataUrl = `data:image/png;base64,${blob.base64}`;
    }
  } catch {
    // ignore
  }

  if (!ok) {
    state.qrText = "";
    lukit.input.clear({ silent: true });
    if (cropDataUrl) {
      state.parsedSourceName = name;
      state.parsedImageDataUrl = cropDataUrl;
      state.qrSourceMode = "parsed";
      state.parsedStatus = "error";
      render();
    } else {
      clearWorkbenchState();
    }
    return;
  }

  state.parsedSourceName = name;
  state.parsedImageDataUrl = cropDataUrl;
  if (text) {
    state.qrText = text;
    state.qrSourceMode = "parsed";
    state.parsedStatus = "ok";
    render();
    pulseBridge("left");
  } else if (cropDataUrl) {
    await parseImageDataUrl(cropDataUrl, name);
  }
}

// ==================== DOM LISTENERS ====================
el.qrTextarea.addEventListener("input", () => {
  state.qrText = el.qrTextarea.value;
  state.qrSourceMode = state.qrText.trim() ? "generated" : "empty";
  state.parsedStatus = "idle";
  render();
  if (state.qrText.trim()) pulseBridge("right");
});

el.copyTextBtn.addEventListener("click", () => void copyText());
el.openUrlBtn.addEventListener("click", () => void openExternalUrl());
el.clearTextBtn.addEventListener("click", () => {
  clearWorkbenchState();
  el.qrTextarea.focus();
});

el.ecLevelGroup.addEventListener("click", (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const btn = target?.closest<HTMLElement>(".seg-btn");
  if (!btn || !isErrorCorrectionLevel(btn.dataset.ec)) return;
  state.ecLevel = btn.dataset.ec;
  if (state.qrText.trim()) {
    state.qrSourceMode = "generated";
    state.parsedStatus = "idle";
  }
  render();
});

el.copyQrImgBtn.addEventListener("click", () => void copyQrImage());
el.downloadQrBtn.addEventListener("click", () => void saveQrPng());
el.captureQrBtn.addEventListener("click", () => void startScreenCapture());
el.qrDropStage.addEventListener("click", () => void pickLocalImage());

let dragDepth = 0;
(["dragenter", "dragover"] as const).forEach((evt) => {
  el.root.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (evt === "dragenter") dragDepth += 1;
    el.root.classList.add("is-drag-over");
    el.qrDropStage.classList.add("is-drag-active");
  });
});

(["dragleave", "drop"] as const).forEach((evt) => {
  el.root.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (evt === "dragleave") {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth > 0) return;
    } else {
      dragDepth = 0;
    }
    el.root.classList.remove("is-drag-over");
    el.qrDropStage.classList.remove("is-drag-active");
    if (evt === "drop" && e.dataTransfer?.files?.length) {
      handleDroppedFile(e.dataTransfer.files[0]);
    }
  });
});

window.addEventListener("paste", async (e) => {
  const items = e.clipboardData?.items;
  if (items) {
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].type.startsWith("image/")) {
        e.preventDefault();
        const file = items[i].getAsFile();
        if (file) handleDroppedFile(file);
        return;
      }
    }
  }
  if (document.activeElement !== el.qrTextarea) {
    try {
      const img = await lukit.clipboard.readImage();
      if (img?.dataUrl || img?.base64) {
        e.preventDefault();
        const url = img.dataUrl ?? `data:image/png;base64,${img.base64}`;
        await parseImageDataUrl(url, "剪贴板图片.png");
      }
    } catch {
      // ignore
    }
  }
});

// ==================== LUKIT SDK LIFECYCLE ====================
bindLukitTheme(lukit);
lukit.window.observeAutoHeight(el.root, { minHeight: 300, maxHeight: 420 });
lukit.input.configure({ debounceMs: 80, emitDuringComposition: false });

lukit.onEnter(async (event) => {
  if (!event) return;

  if (event.route === "/captured" && event.params) {
    await applyCapturedRouteResult(event.params);
    return;
  }

  if (event.featureCode === "capture") {
    void startScreenCapture({ exitPluginOnOpen: true });
    return;
  }

  const att = readAttachment(event.attachment);
  if (att?.kind === "image") {
    if (att.dataUrl) {
      await parseImageDataUrl(att.dataUrl, "剪贴板图片.png");
      return;
    }
    if (att.filePath) {
      try {
        const fileData = await lukit.attachment.readFile({
          path: att.filePath,
          readAs: "dataUrl",
        });
        if (fileData?.dataUrl) {
          await parseImageDataUrl(fileData.dataUrl, fileData.name || "图片文件");
          return;
        }
      } catch (err) {
        notifySystem(errorMessage(err, "读取图片附件失败"), "error", "qr-att-img");
        return;
      }
    }
  }

  if (att?.kind === "files" && att.files && att.files.length > 0) {
    const first = att.files[0];
    try {
      const fileData = await lukit.attachment.readFile({ index: 0, readAs: "dataUrl" });
      if (fileData?.dataUrl) {
        await parseImageDataUrl(fileData.dataUrl, fileData.name || first.name || "图片文件");
        return;
      }
    } catch (err) {
      notifySystem(errorMessage(err, "读取图片文件失败"), "error", "qr-att-file");
    }
    return;
  }

  const initialText =
    event.input?.value?.trim() ||
    (att?.kind === "text" && att.text ? att.text.trim() : "");

  if (initialText) {
    state.qrText = initialText;
    state.qrSourceMode = "generated";
    state.parsedStatus = "idle";
    render();
    pulseBridge("right");
  } else {
    render();
    el.qrTextarea.focus();
  }
});

lukit.onRouteChange(async ({ route, params }) => {
  if (route === "/captured" && params) {
    await applyCapturedRouteResult(params);
  }
});

lukit.onInput((value) => {
  const next = String(value || "");
  if (next === state.qrText) return;
  state.qrText = next;
  state.qrSourceMode = next.trim() ? "generated" : "empty";
  state.parsedStatus = "idle";
  render();
  if (next.trim()) pulseBridge("right");
});

render();
