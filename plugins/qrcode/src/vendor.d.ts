type QrErrorCorrectionLevel = "L" | "M" | "Q" | "H";
type QrMode = "Numeric" | "Alphanumeric" | "Byte" | "Kanji";
type JsQrInversionAttempts = "dontInvert" | "onlyInvert" | "attemptBoth" | "invertFirst";

interface QrCodeInstance {
  addData(data: string, mode?: QrMode): void;
  make(): void;
  getModuleCount(): number;
  isDark(row: number, col: number): boolean;
}

type QrCodeFactory = (
  typeNumber: number,
  errorCorrectionLevel: QrErrorCorrectionLevel
) => QrCodeInstance;

interface JsQrPoint {
  x: number;
  y: number;
}

interface JsQrResult {
  data: string;
  binaryData: number[];
  location: {
    topRightCorner: JsQrPoint;
    topLeftCorner: JsQrPoint;
    bottomRightCorner: JsQrPoint;
    bottomLeftCorner: JsQrPoint;
  };
}

interface JsQrOptions {
  inversionAttempts?: JsQrInversionAttempts;
}

type JsQrFn = (
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: JsQrOptions
) => JsQrResult | null;

interface Window {
  qrcode?: QrCodeFactory;
  jsQR?: JsQrFn;
}
