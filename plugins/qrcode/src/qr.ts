export type ErrorCorrectionLevel = "L" | "M" | "Q" | "H";

export interface DecodeResult {
  ok: boolean;
  text: string;
}

export interface DecodeOptions {
  maxDim?: number;
  fillWhite?: boolean;
}

export function isErrorCorrectionLevel(value: unknown): value is ErrorCorrectionLevel {
  return value === "L" || value === "M" || value === "Q" || value === "H";
}

export function encodeTextToQrCanvas(
  text: string,
  canvas: HTMLCanvasElement,
  ecLevel: ErrorCorrectionLevel = "M",
  size = 240,
  quietModules = 0
): boolean {
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  if (!text) {
    canvas.width = size;
    canvas.height = size;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, size, size);
    return false;
  }

  const factory = window.qrcode;
  if (typeof factory !== "function") return false;

  try {
    const utf8Bytes = new TextEncoder().encode(text);
    let binaryStr = "";
    for (let i = 0; i < utf8Bytes.length; i += 1) {
      binaryStr += String.fromCharCode(utf8Bytes[i]);
    }
    const qr = factory(0, ecLevel);
    qr.addData(binaryStr, "Byte");
    qr.make();

    const count = qr.getModuleCount();
    const quiet = Math.max(0, quietModules);
    const total = count + quiet * 2;
    const cell = Math.max(1, Math.floor(size / total));
    const finalSize = cell * total;
    const offset = cell * quiet;

    canvas.width = finalSize;
    canvas.height = finalSize;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, finalSize, finalSize);

    ctx.fillStyle = "#11161F";
    for (let r = 0; r < count; r += 1) {
      for (let c = 0; c < count; c += 1) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function decodeImageDataUrl(
  dataUrl: string,
  options: DecodeOptions = {}
): Promise<DecodeResult> {
  const maxDim = options.maxDim ?? 1600;
  const fillWhite = options.fillWhite ?? true;

  return new Promise((resolve) => {
    const jsQr = window.jsQR;
    if (typeof jsQr !== "function") {
      resolve({ ok: false, text: "" });
      return;
    }

    const img = new Image();
    img.onload = () => {
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (!w || !h) {
        resolve({ ok: false, text: "" });
        return;
      }
      if (w > maxDim || h > maxDim) {
        const scale = maxDim / Math.max(w, h);
        w = Math.round(w * scale);
        h = Math.round(h * scale);
      }
      const off = document.createElement("canvas");
      off.width = w;
      off.height = h;
      const ctx = off.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        resolve({ ok: false, text: "" });
        return;
      }
      if (fillWhite) {
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(img, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);

      const res = jsQr(imgData.data, w, h, { inversionAttempts: "attemptBoth" });
      if (res?.data) {
        resolve({ ok: true, text: res.data });
        return;
      }
      resolve({ ok: false, text: "" });
    };
    img.onerror = () => resolve({ ok: false, text: "" });
    img.src = dataUrl;
  });
}
