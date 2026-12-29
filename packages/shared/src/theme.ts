import type { LukitClient, ThemeInfo } from "@taolito/lukit-plugin-sdk";

export interface ResolvedThemeInfo {
  resolvedTheme: "dark" | "light";
  material: "mica" | "acrylic";
  accent?: string;
}

type ThemePayloadLike = Partial<ThemeInfo> & {
  theme?: string;
  resolvedTheme?: string;
  material?: string;
  accent?: string;
};

type LukitGlobalWindow = Window & {
  __LUKIT_THEME__?: ThemePayloadLike;
};

export function resolveThemeMode(raw?: string | null): "dark" | "light" {
  if (raw === "light") return "light";
  if (raw === "dark") return "dark";
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
}

/** 统一同步宿主主题与材质属性（同时兼容 data-resolved-theme 与 data-theme 选择器） */
export function applyLukitTheme(payload?: ThemePayloadLike | null): ResolvedThemeInfo {
  const resolvedTheme = resolveThemeMode(
    payload?.resolvedTheme ?? payload?.theme ?? "dark"
  );
  const material: "mica" | "acrylic" =
    payload?.material === "acrylic" ? "acrylic" : "mica";
  const accent =
    typeof payload?.accent === "string" && payload.accent.trim()
      ? payload.accent.trim()
      : undefined;

  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.setAttribute("data-resolved-theme", resolvedTheme);
    root.setAttribute("data-theme", resolvedTheme);
    root.setAttribute("data-material", material);
    if (accent) {
      root.style.setProperty("--accent", accent);
    }
  }

  return { resolvedTheme, material, accent };
}

/** 绑定 Lukit 客户端主题生命周期：注入初值 -> 监听 enter/themeChange -> 拉取 theme.get() */
export function bindLukitTheme(
  client: LukitClient,
  onChange?: (info: ResolvedThemeInfo) => void
): () => void {
  const notify = (raw?: ThemePayloadLike | null) => {
    const info = applyLukitTheme(raw);
    onChange?.(info);
  };

  if (typeof window !== "undefined") {
    const initial = (window as LukitGlobalWindow).__LUKIT_THEME__;
    if (initial) {
      notify(initial);
    } else {
      notify({ resolvedTheme: resolveThemeMode(null), material: "mica" });
    }
  }

  const offEnter = client.onEnter((ev) => {
    if (ev?.theme) {
      notify(ev.theme);
    }
  });
  const offTheme = client.onThemeChange((theme) => {
    notify(theme);
  });

  void client.theme
    .get()
    .then((info) => {
      if (info && typeof info === "object") {
        notify(info as ThemePayloadLike);
      }
    })
    .catch(() => {});

  return () => {
    offEnter();
    offTheme();
  };
}
