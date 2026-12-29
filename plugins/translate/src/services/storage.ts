import type { LukitClient } from "@taolito/lukit-plugin-sdk";
import { isLanguageCode, type LanguageCode } from "./language";

export const PROVIDER_IDS = [
  "google_free",
  "bing_free",
  "mymemory_free",
  "baidu",
  "youdao",
  "tencent",
  "aliyun",
  "volcengine",
  "caiyun",
  "deepl",
  "azure",
  "deepseek",
  "openai",
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

const PROVIDER_ID_SET: ReadonlySet<string> = new Set<string>(PROVIDER_IDS);

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && PROVIDER_ID_SET.has(value);
}

export interface ProviderCredentials {
  google_free?: Record<string, never>;
  bing_free?: Record<string, never>;
  mymemory_free?: {
    email?: string;
  };
  baidu?: {
    appId?: string;
    secretKey?: string;
  };
  youdao?: {
    appKey?: string;
    appSecret?: string;
  };
  tencent?: {
    secretId?: string;
    secretKey?: string;
    region?: string;
  };
  aliyun?: {
    accessKeyId?: string;
    accessKeySecret?: string;
  };
  volcengine?: {
    accessKeyId?: string;
    secretAccessKey?: string;
  };
  caiyun?: {
    token?: string;
  };
  deepl?: {
    apiKey?: string;
  };
  azure?: {
    apiKey?: string;
    region?: string;
  };
  deepseek?: {
    apiKey?: string;
    model?: string;
  };
  openai?: {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
  };
}

export interface TranslateSettings {
  nativeLang: LanguageCode;
  targetLang: LanguageCode;
  enabledProviders: ProviderId[];
  debounceMs: number;
  autoCopyFirst: boolean;
  credentials: ProviderCredentials;
}

export const DEFAULT_SETTINGS: TranslateSettings = {
  nativeLang: "zh-CN",
  targetLang: "en",
  enabledProviders: ["google_free"],
  debounceMs: 480,
  autoCopyFirst: false,
  credentials: {
    tencent: { region: "ap-beijing" },
    azure: { region: "eastasia" },
    deepseek: { model: "deepseek-chat" },
    openai: {
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
    },
  },
};

export const LOCAL_STORAGE_KEY = "lukit-plugin-translate:settings:v1";

/** 参与宿主 AES-256-GCM 同步加密的敏感密钥字段路径 */
const SECRET_FIELDS = [
  "credentials.baidu.secretKey",
  "credentials.youdao.appSecret",
  "credentials.tencent.secretKey",
  "credentials.aliyun.accessKeySecret",
  "credentials.volcengine.secretAccessKey",
  "credentials.caiyun.token",
  "credentials.deepl.apiKey",
  "credentials.azure.apiKey",
  "credentials.deepseek.apiKey",
  "credentials.openai.apiKey",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalString(
  obj: Record<string, unknown> | undefined,
  key: string
): string | undefined {
  if (!obj) return undefined;
  const val = obj[key];
  return typeof val === "string" ? val : undefined;
}

function mergeCredSection(
  rawCreds: Record<string, unknown> | undefined,
  providerId: ProviderId
): Record<string, unknown> | undefined {
  if (!rawCreds) return undefined;
  const section = rawCreds[providerId];
  return isRecord(section) ? section : undefined;
}

function mergeCredentials(raw: unknown): ProviderCredentials {
  const credsObj = isRecord(raw) ? raw : undefined;
  const mymemory = mergeCredSection(credsObj, "mymemory_free");
  const baidu = mergeCredSection(credsObj, "baidu");
  const youdao = mergeCredSection(credsObj, "youdao");
  const tencent = mergeCredSection(credsObj, "tencent");
  const aliyun = mergeCredSection(credsObj, "aliyun");
  const volcengine = mergeCredSection(credsObj, "volcengine");
  const caiyun = mergeCredSection(credsObj, "caiyun");
  const deepl = mergeCredSection(credsObj, "deepl");
  const azure = mergeCredSection(credsObj, "azure");
  const deepseek = mergeCredSection(credsObj, "deepseek");
  const openai = mergeCredSection(credsObj, "openai");

  return {
    mymemory_free: mymemory
      ? { email: readOptionalString(mymemory, "email") }
      : undefined,
    baidu: baidu
      ? {
          appId: readOptionalString(baidu, "appId"),
          secretKey: readOptionalString(baidu, "secretKey"),
        }
      : undefined,
    youdao: youdao
      ? {
          appKey: readOptionalString(youdao, "appKey"),
          appSecret: readOptionalString(youdao, "appSecret"),
        }
      : undefined,
    tencent: {
      secretId: readOptionalString(tencent, "secretId"),
      secretKey: readOptionalString(tencent, "secretKey"),
      region:
        readOptionalString(tencent, "region") ??
        DEFAULT_SETTINGS.credentials.tencent?.region,
    },
    aliyun: aliyun
      ? {
          accessKeyId: readOptionalString(aliyun, "accessKeyId"),
          accessKeySecret: readOptionalString(aliyun, "accessKeySecret"),
        }
      : undefined,
    volcengine: volcengine
      ? {
          accessKeyId: readOptionalString(volcengine, "accessKeyId"),
          secretAccessKey: readOptionalString(volcengine, "secretAccessKey"),
        }
      : undefined,
    caiyun: caiyun
      ? { token: readOptionalString(caiyun, "token") }
      : undefined,
    deepl: deepl
      ? { apiKey: readOptionalString(deepl, "apiKey") }
      : undefined,
    azure: {
      apiKey: readOptionalString(azure, "apiKey"),
      region:
        readOptionalString(azure, "region") ??
        DEFAULT_SETTINGS.credentials.azure?.region,
    },
    deepseek: {
      apiKey: readOptionalString(deepseek, "apiKey"),
      model:
        readOptionalString(deepseek, "model") ??
        DEFAULT_SETTINGS.credentials.deepseek?.model,
    },
    openai: {
      apiKey: readOptionalString(openai, "apiKey"),
      baseUrl:
        readOptionalString(openai, "baseUrl") ??
        DEFAULT_SETTINGS.credentials.openai?.baseUrl,
      model:
        readOptionalString(openai, "model") ??
        DEFAULT_SETTINGS.credentials.openai?.model,
    },
  };
}

export function getCredentialField(
  creds: ProviderCredentials,
  providerId: ProviderId,
  fieldKey: string
): string {
  switch (providerId) {
    case "mymemory_free":
      return fieldKey === "email" ? (creds.mymemory_free?.email ?? "") : "";
    case "baidu":
      if (fieldKey === "appId") return creds.baidu?.appId ?? "";
      if (fieldKey === "secretKey") return creds.baidu?.secretKey ?? "";
      return "";
    case "youdao":
      if (fieldKey === "appKey") return creds.youdao?.appKey ?? "";
      if (fieldKey === "appSecret") return creds.youdao?.appSecret ?? "";
      return "";
    case "tencent":
      if (fieldKey === "secretId") return creds.tencent?.secretId ?? "";
      if (fieldKey === "secretKey") return creds.tencent?.secretKey ?? "";
      if (fieldKey === "region") return creds.tencent?.region ?? "";
      return "";
    case "aliyun":
      if (fieldKey === "accessKeyId") return creds.aliyun?.accessKeyId ?? "";
      if (fieldKey === "accessKeySecret") return creds.aliyun?.accessKeySecret ?? "";
      return "";
    case "volcengine":
      if (fieldKey === "accessKeyId") return creds.volcengine?.accessKeyId ?? "";
      if (fieldKey === "secretAccessKey") return creds.volcengine?.secretAccessKey ?? "";
      return "";
    case "caiyun":
      return fieldKey === "token" ? (creds.caiyun?.token ?? "") : "";
    case "deepl":
      return fieldKey === "apiKey" ? (creds.deepl?.apiKey ?? "") : "";
    case "azure":
      if (fieldKey === "apiKey") return creds.azure?.apiKey ?? "";
      if (fieldKey === "region") return creds.azure?.region ?? "";
      return "";
    case "deepseek":
      if (fieldKey === "apiKey") return creds.deepseek?.apiKey ?? "";
      if (fieldKey === "model") return creds.deepseek?.model ?? "";
      return "";
    case "openai":
      if (fieldKey === "apiKey") return creds.openai?.apiKey ?? "";
      if (fieldKey === "baseUrl") return creds.openai?.baseUrl ?? "";
      if (fieldKey === "model") return creds.openai?.model ?? "";
      return "";
    default:
      return "";
  }
}

export function withCredentialField(
  creds: ProviderCredentials,
  providerId: ProviderId,
  fieldKey: string,
  value: string
): ProviderCredentials {
  switch (providerId) {
    case "mymemory_free":
      return fieldKey === "email"
        ? { ...creds, mymemory_free: { ...creds.mymemory_free, email: value } }
        : creds;
    case "baidu":
      return { ...creds, baidu: { ...creds.baidu, [fieldKey]: value } };
    case "youdao":
      return { ...creds, youdao: { ...creds.youdao, [fieldKey]: value } };
    case "tencent":
      return { ...creds, tencent: { ...creds.tencent, [fieldKey]: value } };
    case "aliyun":
      return { ...creds, aliyun: { ...creds.aliyun, [fieldKey]: value } };
    case "volcengine":
      return { ...creds, volcengine: { ...creds.volcengine, [fieldKey]: value } };
    case "caiyun":
      return fieldKey === "token"
        ? { ...creds, caiyun: { ...creds.caiyun, token: value } }
        : creds;
    case "deepl":
      return fieldKey === "apiKey"
        ? { ...creds, deepl: { ...creds.deepl, apiKey: value } }
        : creds;
    case "azure":
      return { ...creds, azure: { ...creds.azure, [fieldKey]: value } };
    case "deepseek":
      return { ...creds, deepseek: { ...creds.deepseek, [fieldKey]: value } };
    case "openai":
      return { ...creds, openai: { ...creds.openai, [fieldKey]: value } };
    default:
      return creds;
  }
}

function mergeSettings(raw: unknown): TranslateSettings {
  if (!isRecord(raw)) {
    return structuredClone(DEFAULT_SETTINGS);
  }
  const rawEnabled = raw.enabledProviders;
  const enabled = Array.isArray(rawEnabled)
    ? rawEnabled.filter(isProviderId)
    : [];

  return {
    nativeLang: isLanguageCode(raw.nativeLang)
      ? raw.nativeLang
      : DEFAULT_SETTINGS.nativeLang,
    targetLang: isLanguageCode(raw.targetLang)
      ? raw.targetLang
      : DEFAULT_SETTINGS.targetLang,
    enabledProviders:
      enabled.length > 0 ? enabled : [...DEFAULT_SETTINGS.enabledProviders],
    debounceMs:
      typeof raw.debounceMs === "number" &&
      raw.debounceMs >= 100 &&
      raw.debounceMs <= 2000
        ? raw.debounceMs
        : DEFAULT_SETTINGS.debounceMs,
    autoCopyFirst: Boolean(raw.autoCopyFirst),
    credentials: mergeCredentials(raw.credentials),
  };
}

function serializeSettings(settings: TranslateSettings): Record<string, unknown> {
  return {
    nativeLang: settings.nativeLang,
    targetLang: settings.targetLang,
    enabledProviders: [...settings.enabledProviders],
    debounceMs: settings.debounceMs,
    autoCopyFirst: settings.autoCopyFirst,
    credentials: structuredClone(settings.credentials),
  };
}

export async function loadSettings(lukit: LukitClient): Promise<TranslateSettings> {
  // 优先读取宿主同步加密存储（sync-data.json）
  try {
    const syncData = await lukit.sync.read();
    if (syncData && Object.keys(syncData).length > 0) {
      const merged = mergeSettings(syncData);
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged));
      } catch {
        // ignore storage quota errors
      }
      return merged;
    }
  } catch {
    // 降级到 fs.read
  }

  try {
    const fsData = await lukit.fs.read();
    if (fsData && Object.keys(fsData).length > 0) {
      return mergeSettings(fsData);
    }
  } catch {
    // 降级到 localStorage（浏览器预览模式）
  }

  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (cached) {
      const parsed: unknown = JSON.parse(cached);
      return mergeSettings(parsed);
    }
  } catch {
    // ignore
  }

  return structuredClone(DEFAULT_SETTINGS);
}

let saveChain: Promise<void> = Promise.resolve();

export function saveSettings(
  lukit: LukitClient,
  settings: TranslateSettings
): Promise<void> {
  const payload = serializeSettings(settings);
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }

  const run = async () => {
    try {
      await lukit.sync.write(payload, SECRET_FIELDS);
    } catch {
      // ignore and still write fs fallback
    }
    try {
      await lukit.fs.write(payload);
    } catch {
      // ignore in standalone web preview
    }
  };

  saveChain = saveChain.then(run, run);
  return saveChain;
}
