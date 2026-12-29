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

/**
 * 标记已通过叶子键名 SECRET_FIELDS 写入过宿主加密同步；
 * 旧版（传入 credentials.xxx.yyy 点号路径导致明文落盘）加载时会自动触发一次重新加密迁移。
 */
const SECRET_SCHEMA_VERSION = 2;

/**
 * 参与宿主 AES-256-GCM 同步加密的敏感密钥字段名（叶子键名）。
 * 注意：Lukit 宿主 crypto.rs::encrypt_marked_secrets_for_plugin 按 JSON 对象叶子键名匹配（f == k），
 * 传入带点号的路径会导致无法匹配加密。上述 6 个键名在 TranslateSettings 中均为纯密钥字段，无非敏感同名冲突。
 */
const SECRET_FIELDS = [
  "secretKey",
  "appSecret",
  "accessKeySecret",
  "secretAccessKey",
  "token",
  "apiKey",
];

const SECRET_FIELD_SET: ReadonlySet<string> = new Set(SECRET_FIELDS);

function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripSecrets);
  }
  if (!isRecord(value)) {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_FIELD_SET.has(k)) continue;
    out[k] = stripSecrets(v);
  }
  return out;
}

function hasAnySecretValue(creds: ProviderCredentials): boolean {
  for (const section of Object.values(creds)) {
    if (!isRecord(section)) continue;
    for (const [k, v] of Object.entries(section)) {
      if (SECRET_FIELD_SET.has(k) && typeof v === "string" && v.trim().length > 0) {
        return true;
      }
    }
  }
  return false;
}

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

function serializeSettings(
  settings: TranslateSettings,
  includeSecretSchema = false
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    nativeLang: settings.nativeLang,
    targetLang: settings.targetLang,
    enabledProviders: [...settings.enabledProviders],
    debounceMs: settings.debounceMs,
    autoCopyFirst: settings.autoCopyFirst,
    credentials: structuredClone(settings.credentials),
  };
  if (includeSecretSchema) {
    base.secretSchemaVersion = SECRET_SCHEMA_VERSION;
  }
  return base;
}

export async function loadSettings(lukit: LukitClient): Promise<TranslateSettings> {
  // 优先读取宿主同步加密存储（sync-data.json，由宿主自动解密 lukit:enc:v2: 密钥）
  try {
    const syncData = await lukit.sync.read();
    if (isRecord(syncData) && Object.keys(syncData).length > 0) {
      const merged = mergeSettings(syncData);
      const alreadyMigrated = syncData.secretSchemaVersion === SECRET_SCHEMA_VERSION;
      if (!alreadyMigrated && hasAnySecretValue(merged.credentials)) {
        // 旧版 sync-data.json 可能以明文保存了 SK，加载时立即按叶子键名重加密写回并清理本地明文缓存
        await saveSettings(lukit, merged);
      } else {
        try {
          // 本地缓存仅保存非敏感字段，避免明文 SK 落入 localStorage
          localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(stripSecrets(serializeSettings(merged))));
        } catch {
          // ignore storage quota errors
        }
      }
      return merged;
    }
  } catch {
    // 降级到 fs.read
  }

  // 兼容旧版本迁移：若旧版配置保存在 data.json 或 localStorage，读取后立即迁入宿主加密 sync-data.json 并清理明文
  try {
    const fsData = await lukit.fs.read();
    if (fsData && Object.keys(fsData).length > 0) {
      const merged = mergeSettings(fsData);
      if (hasAnySecretValue(merged.credentials)) {
        await saveSettings(lukit, merged);
      }
      return merged;
    }
  } catch {
    // 降级到 localStorage（浏览器预览模式）
  }

  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (cached) {
      const parsed: unknown = JSON.parse(cached);
      const merged = mergeSettings(parsed);
      if (hasAnySecretValue(merged.credentials)) {
        await saveSettings(lukit, merged);
      }
      return merged;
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
  const payload = serializeSettings(settings, true);
  const sanitized = stripSecrets(payload);

  const run = async () => {
    let syncOk = false;
    try {
      const res = await lukit.sync.write(payload, SECRET_FIELDS);
      syncOk = true;
      // 若此时宿主尚未开启加密（encrypted: false），清除 schema 标记以便开启加密后下次加载自动重加密
      if (isRecord(res) && res.encrypted === false && hasAnySecretValue(settings.credentials)) {
        const unmarked = serializeSettings(settings, false);
        await lukit.sync.write(unmarked, SECRET_FIELDS).catch(() => {});
      }
    } catch {
      syncOk = false;
    }

    if (syncOk) {
      // sync.write 已成功（SK 交由宿主 AES-256-GCM 加密托管），本地 fs 与 localStorage 不再存明文密钥
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(sanitized));
      } catch {
        // ignore
      }
      try {
        await lukit.fs.write(isRecord(sanitized) ? sanitized : {});
      } catch {
        // ignore
      }
    } else {
      // 浏览器独立预览模式降级：仅写入 localStorage
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // ignore
      }
    }
  };

  saveChain = saveChain.then(run, run);
  return saveChain;
}
