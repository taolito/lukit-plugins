import "@lukit-plugins/shared/tokens.css";
import "./capture.css";
import { bindLukitTheme, byId } from "@lukit-plugins/shared";
import {
  createLukitClient,
  type DisplayRect,
  type DisplaysSnapshot,
} from "@taolito/lukit-plugin-sdk";
import { decodeImageDataUrl } from "./qr";

const lukit = createLukitClient();
bindLukitTheme(lukit);

const maskTop = byId("maskTop");
const maskBottom = byId("maskBottom");
const maskLeft = byId("maskLeft");
const maskRight = byId("maskRight");
const selBox = byId("selBox");
const dimBadge = byId("dimBadge");
const hud = byId("hud");
const cancelBtn = byId<HTMLButtonElement>("cancelBtn");

let displaySnapshot: DisplaysSnapshot | null = null;
let dragging = false;
let busy = false;
let rafId = 0;
let start = { x: 0, y: 0 };
let rect = { x: 0, y: 0, w: 0, h: 0 };

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function closeSelf(): void {
  lukit.escape();
}

function resetMasks(): void {
  maskTop.style.cssText = "top:0;left:0;width:100vw;height:100vh;display:block;";
  maskBottom.style.display = "none";
  maskLeft.style.display = "none";
  maskRight.style.display = "none";
  selBox.classList.remove("is-visible");
}

function renderSelectionFrame(): void {
  rafId = 0;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const x = Math.max(0, Math.min(vw, Math.round(rect.x)));
  const y = Math.max(0, Math.min(vh, Math.round(rect.y)));
  const w = Math.max(0, Math.min(vw - x, Math.round(rect.w)));
  const h = Math.max(0, Math.min(vh - y, Math.round(rect.h)));
  const right = x + w;
  const bottom = y + h;

  maskTop.style.cssText = `top:0;left:0;width:${vw}px;height:${y}px;display:block;`;
  maskBottom.style.cssText = `top:${bottom}px;left:0;width:${vw}px;height:${Math.max(0, vh - bottom)}px;display:block;`;
  maskLeft.style.cssText = `top:${y}px;left:0;width:${x}px;height:${h}px;display:block;`;
  maskRight.style.cssText = `top:${y}px;left:${right}px;width:${Math.max(0, vw - right)}px;height:${h}px;display:block;`;

  selBox.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  selBox.style.width = `${w}px`;
  selBox.style.height = `${h}px`;
  dimBadge.textContent = `${w} × ${h}`;
}

function resolveOverlayBounds(): DisplayRect {
  if (!displaySnapshot) {
    const dpr = window.devicePixelRatio || 1;
    return {
      x: 0,
      y: 0,
      width: Math.round(window.innerWidth * dpr),
      height: Math.round(window.innerHeight * dpr),
    };
  }

  const vb = displaySnapshot.virtualBounds;
  const displays = Array.isArray(displaySnapshot.displays) ? displaySnapshot.displays : [];
  const cursorDisplay =
    displays.find((d) => d.isCursor) ??
    displays.find((d) => d.id === displaySnapshot?.cursorDisplayId) ??
    displays.find((d) => d.isPrimary) ??
    displays[0];

  if (displays.length <= 1) {
    return cursorDisplay?.bounds ?? vb;
  }

  const dpr = window.devicePixelRatio || 1;
  const winPhysW = Math.round(window.innerWidth * dpr);
  const cursorW = cursorDisplay?.bounds?.width ?? winPhysW;
  if (Math.abs(winPhysW - vb.width) <= Math.abs(winPhysW - cursorW)) {
    return vb;
  }
  return cursorDisplay?.bounds ?? vb;
}

function positionHud(snapshot: DisplaysSnapshot | null): void {
  if (!snapshot || !Array.isArray(snapshot.displays) || snapshot.displays.length < 2) {
    hud.style.left = "50%";
    hud.style.top = "18px";
    return;
  }
  const overlayBounds = resolveOverlayBounds();
  const vb = snapshot.virtualBounds;
  if (overlayBounds.width !== vb.width) {
    hud.style.left = "50%";
    hud.style.top = "18px";
    return;
  }
  const cursorDisplay =
    snapshot.displays.find((d) => d.isCursor) ??
    snapshot.displays.find((d) => d.isPrimary) ??
    snapshot.displays[0];
  if (!cursorDisplay?.bounds || !vb.width || !vb.height) return;

  const db = cursorDisplay.bounds;
  const centerRatioX = (db.x - vb.x + db.width / 2) / vb.width;
  const topRatioY = (db.y - vb.y) / vb.height;
  hud.style.left = `${Math.round(centerRatioX * window.innerWidth)}px`;
  hud.style.top = `${Math.round(topRatioY * window.innerHeight) + 18}px`;
}

async function refreshDisplayLayout(): Promise<void> {
  document.body.classList.remove("is-capturing");
  dragging = false;
  busy = false;
  resetMasks();
  try {
    displaySnapshot = await lukit.screen.listDisplays();
    positionHud(displaySnapshot);
  } catch {
    displaySnapshot = null;
  }
}

async function finalizeSelection(): Promise<void> {
  if (busy) return;
  if (rect.w < 12 || rect.h < 12) {
    resetMasks();
    return;
  }

  busy = true;
  document.body.classList.add("is-capturing");
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

  try {
    const bounds = resolveOverlayBounds();
    const scaleX = bounds.width / Math.max(1, window.innerWidth);
    const scaleY = bounds.height / Math.max(1, window.innerHeight);

    const region = {
      x: Math.round(bounds.x + rect.x * scaleX),
      y: Math.round(bounds.y + rect.y * scaleY),
      width: Math.max(1, Math.round(rect.w * scaleX)),
      height: Math.max(1, Math.round(rect.h * scaleY)),
    };

    const cap = await lukit.screen.capture({
      hideWindow: false,
      restoreWindow: false,
      region,
    });
    const dataUrl = cap.dataUrl ?? `data:image/png;base64,${cap.base64 ?? ""}`;
    const decoded = await decodeImageDataUrl(dataUrl, { maxDim: 1280, fillWhite: false });
    const now = new Date();
    const pad = (n: number): string => String(n).padStart(2, "0");
    const name = `屏幕截图_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.png`;

    await lukit.storage.writeBlob({ key: "capture-result.png", dataUrl });
    if (!decoded.ok) {
      await lukit.window.openMain({
        featureCode: "qrcode",
        route: "/captured",
        params: { ok: false, reason: "no-qr", name },
        closeSelf: true,
      });
      return;
    }

    await lukit.window.openMain({
      featureCode: "qrcode",
      route: "/captured",
      params: { ok: true, text: decoded.text, name },
      closeSelf: true,
    });
  } catch (err) {
    await lukit.window
      .openMain({
        featureCode: "qrcode",
        route: "/captured",
        params: {
          ok: false,
          reason: "error",
          message: errorMessage(err, "截图解析失败"),
        },
        closeSelf: true,
      })
      .catch(() => closeSelf());
  } finally {
    busy = false;
  }
}

cancelBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  closeSelf();
});

window.addEventListener("mousedown", (e) => {
  const target = e.target instanceof Element ? e.target : null;
  if (busy || e.button !== 0 || target?.closest("#hud")) return;
  dragging = true;
  start = { x: e.clientX, y: e.clientY };
  rect = { x: e.clientX, y: e.clientY, w: 0, h: 0 };
  selBox.classList.add("is-visible");
  renderSelectionFrame();
});

window.addEventListener("mousemove", (e) => {
  if (!dragging) return;
  rect = {
    x: Math.min(start.x, e.clientX),
    y: Math.min(start.y, e.clientY),
    w: Math.abs(e.clientX - start.x),
    h: Math.abs(e.clientY - start.y),
  };
  if (!rafId) {
    rafId = requestAnimationFrame(renderSelectionFrame);
  }
});

window.addEventListener("mouseup", () => {
  if (!dragging) return;
  dragging = false;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
    renderSelectionFrame();
  }
  void finalizeSelection();
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    closeSelf();
  }
});

lukit.onLifecycle((evt) => {
  if (evt?.state === "shown") {
    void refreshDisplayLayout();
  }
});

void refreshDisplayLayout();
