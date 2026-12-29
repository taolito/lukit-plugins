import type { LukitClient } from "@taolito/lukit-plugin-sdk";
import { applyLukitTheme, escHtml, escapeAttr } from "@lukit-plugins/shared";
import { icon } from "./icons";
import { mountSettingsPanel, type SettingsPanelHandle } from "./settings-panel";
import {
  getLanguageOption,
  resolveTranslationDirection,
  type DirectionMode,
} from "./services/language";
import {
  getProviderMeta,
  translateWithProvider,
  type TranslateResult,
} from "./services/providers";
import {
  DEFAULT_SETTINGS,
  LOCAL_STORAGE_KEY,
  isProviderId,
  loadSettings,
  saveSettings,
  type ProviderId,
  type TranslateSettings,
} from "./services/storage";

const TRIGGER_PREFIX_RE = /^(?:翻译|fanyi|fy|tr)\s+/i;

function stripTriggerPrefix(raw: string): string {
  return raw.replace(TRIGGER_PREFIX_RE, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface ProviderRunState {
  providerId: ProviderId;
  status: "loading" | "success" | "error";
  result?: TranslateResult;
  error?: string;
}

export interface AppHandle {
  dispose: () => void;
}

export function mountApp(
  container: HTMLElement,
  lukit: LukitClient
): AppHandle {
  const inLukitHost = typeof window !== "undefined" && window.parent !== window;

  let view: "translate" | "settings" = "translate";
  let settings: TranslateSettings = structuredClone(DEFAULT_SETTINGS);
  let settingsLoaded = false;

  let query = "";
  let directionMode: DirectionMode = "auto";
  let runs: ProviderRunState[] = [];
  let copiedId: string | null = null;
  let copyTimer: number | null = null;
  let debounceTimer: number | null = null;
  let seq = 0;
  let lastReportedHeight = 0;
  let resizeRaf = 0;
  let disposed = false;

  let settingsHandle: SettingsPanelHandle | null = null;
  let translateObserver: ResizeObserver | null = null;

  const translateShell = document.createElement("main");
  translateShell.className = "app-shell";
  translateShell.innerHTML = `
    <header class="top-bar" data-role="top-bar">
      <div class="top-bar-left">
        <button type="button" class="direction-pill" data-action="cycle-direction" title="点击切换：自动识别 / 固定方向">
          <span class="dir-mode-tag" data-role="dir-mode-tag">自动</span>
          <span data-role="dir-source"></span>
          ${icon("arrowRight", 13, "dir-arrow")}
          <span class="dir-target" data-role="dir-target"></span>
        </button>

        <button type="button" class="icon-btn subtle" data-action="swap-langs" title="互换母语与目标语言" aria-label="互换母语与目标语言">
          ${icon("arrowLeftRight", 14)}
        </button>
      </div>

      <div class="top-bar-right">
        <div class="active-engines" data-role="active-engines"></div>

        <button type="button" class="icon-btn subtle" data-action="refresh" title="重新翻译" aria-label="重新翻译" hidden>
          ${icon("refreshCw", 14)}
        </button>

        <button type="button" class="settings-trigger" data-action="open-settings" title="打开翻译设置与 API 密钥配置">
          ${icon("settings", 14)}
          <span>设置</span>
        </button>
      </div>
    </header>

    ${
      !inLukitHost
        ? `<div class="preview-input-bar">
            <input type="text" data-role="preview-input" placeholder="预览模式：在此模拟 Lukit 宿主输入框输入要翻译的文字..." />
          </div>`
        : ""
    }

    <section class="result-stage win-scroll">
      <div data-role="result-content"></div>
    </section>
  `;

  const topBar = translateShell.querySelector<HTMLElement>('[data-role="top-bar"]');
  const dirModeTag = translateShell.querySelector<HTMLElement>('[data-role="dir-mode-tag"]');
  const dirSourceEl = translateShell.querySelector<HTMLElement>('[data-role="dir-source"]');
  const dirTargetEl = translateShell.querySelector<HTMLElement>('[data-role="dir-target"]');
  const activeEnginesEl = translateShell.querySelector<HTMLElement>('[data-role="active-engines"]');
  const refreshBtn = translateShell.querySelector<HTMLButtonElement>('[data-action="refresh"]');
  const previewInput = translateShell.querySelector<HTMLInputElement>('[data-role="preview-input"]');
  const resultContent = translateShell.querySelector<HTMLElement>('[data-role="result-content"]');

  const getDirection = () =>
    resolveTranslationDirection(
      query,
      settings.nativeLang,
      settings.targetLang,
      directionMode
    );

  const reportHeight = () => {
    resizeRaf = 0;
    if (!inLukitHost || disposed) return;
    let targetHeight = 430;
    if (view === "translate") {
      const topH = topBar?.getBoundingClientRect().height ?? 49;
      const contentH = resultContent?.scrollHeight ?? 180;
      targetHeight = Math.ceil(topH + contentH + 34);
    }
    const clamped = Math.max(180, Math.min(560, targetHeight));
    if (clamped !== lastReportedHeight) {
      lastReportedHeight = clamped;
      lukit.window.setHeight(clamped, { mode: "content" });
    }
  };

  const scheduleReportHeight = () => {
    if (!inLukitHost || disposed) return;
    if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
    resizeRaf = window.requestAnimationFrame(reportHeight);
  };

  const renderHeader = () => {
    const hasQuery = Boolean(query.trim());
    const resolved = getDirection();
    const sourceOpt = getLanguageOption(resolved.sourceLang);
    const targetOpt = getLanguageOption(resolved.targetLang);
    const nativeOpt = getLanguageOption(settings.nativeLang);
    const configTargetOpt = getLanguageOption(settings.targetLang);

    if (dirModeTag) {
      dirModeTag.textContent = directionMode === "auto" ? "自动" : "固定";
    }
    if (dirSourceEl) {
      dirSourceEl.textContent = hasQuery ? sourceOpt.label : nativeOpt.label;
    }
    if (dirTargetEl) {
      dirTargetEl.textContent = hasQuery ? targetOpt.label : configTargetOpt.label;
    }
    if (activeEnginesEl) {
      const chips = settings.enabledProviders
        .slice(0, 3)
        .map((id) => `<span class="engine-chip">${escHtml(getProviderMeta(id).shortName)}</span>`)
        .join("");
      const extra =
        settings.enabledProviders.length > 3
          ? `<span class="engine-chip">+${settings.enabledProviders.length - 3}</span>`
          : "";
      activeEnginesEl.innerHTML = chips + extra;
    }
    if (refreshBtn) {
      refreshBtn.hidden = !hasQuery;
    }
    if (previewInput && document.activeElement !== previewInput && previewInput.value !== query) {
      previewInput.value = query;
    }
  };

  const renderResults = () => {
    if (!resultContent) return;
    const trimmed = query.trim();
    const nativeOpt = getLanguageOption(settings.nativeLang);
    const configTargetOpt = getLanguageOption(settings.targetLang);
    const targetOpt = getLanguageOption(getDirection().targetLang);

    if (!trimmed) {
      resultContent.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">${icon("languages", 24)}</div>
          <h3>在上方输入框输入文字，即刻自动翻译</h3>
          <p>
            输入 <strong>${escHtml(nativeOpt.label)}</strong> → 自动译为
            <strong>${escHtml(configTargetOpt.label)}</strong>；输入其他语言 → 自动译为
            <strong>${escHtml(nativeOpt.label)}</strong>
          </p>
          <div class="empty-actions">
            <button type="button" class="pill-action" data-action="translate-clipboard">
              ${icon("clipboard", 13)}
              <span>翻译剪贴板</span>
            </button>
            <button type="button" class="pill-action" data-action="open-settings">
              ${icon("settings", 13)}
              <span>配置翻译 API（13 款引擎）</span>
            </button>
          </div>
        </div>
      `;
      scheduleReportHeight();
      return;
    }

    const singleClass = runs.length === 1 ? " is-single" : "";
    resultContent.innerHTML = `
      <div class="results-list">
        ${runs
          .map((run) => {
            const meta = getProviderMeta(run.providerId);
            const isCopied = copiedId === run.providerId;

            const actionsHtml =
              run.status === "success" && run.result
                ? `
                  <div class="result-actions">
                    <button type="button" class="card-btn" data-action="speak" data-provider="${escapeAttr(run.providerId)}" title="朗读译文" aria-label="朗读译文">
                      ${icon("volume2", 13)}
                    </button>
                    <button type="button" class="card-btn${isCopied ? " is-copied" : ""}" data-action="copy" data-provider="${escapeAttr(run.providerId)}" title="复制译文">
                      ${icon(isCopied ? "check" : "copy", 13)}
                      <span>${isCopied ? "已复制" : "复制"}</span>
                    </button>
                    <button type="button" class="card-btn primary" data-action="paste" data-provider="${escapeAttr(run.providerId)}" title="关闭窗口并粘贴到当前应用">
                      ${icon("cornerDownLeft", 13)}
                      <span>粘贴</span>
                    </button>
                  </div>
                `
                : "";

            const bodyHtml =
              run.status === "loading"
                ? `<div class="result-loading">${icon("loader2", 15, "spin")}<span>正在翻译为${escHtml(targetOpt.label)}...</span></div>`
                : run.status === "success" && run.result
                  ? `<div class="result-text">${escHtml(run.result.text)}</div>`
                  : `<div class="result-error">${icon("alertCircle", 15)}<span>${escHtml(run.error ?? "翻译失败")}</span><button type="button" class="err-fix-btn" data-action="open-settings">去配置</button></div>`;

            return `
              <article class="result-card${singleClass}" data-provider-card="${escapeAttr(run.providerId)}">
                <div class="result-card-head">
                  <div class="result-meta">
                    <span class="result-provider">${escHtml(meta.name)}</span>
                    ${
                      run.status === "success" && run.result?.fallbackNotice
                        ? `<span class="result-fallback">${escHtml(run.result.fallbackNotice)}</span>`
                        : ""
                    }
                    ${
                      run.status === "success" && run.result
                        ? `<span class="result-latency">${run.result.elapsedMs} ms</span>`
                        : ""
                    }
                  </div>
                  ${actionsHtml}
                </div>
                ${bodyHtml}
              </article>
            `;
          })
          .join("")}
      </div>
    `;
    scheduleReportHeight();
  };

  const cancelPendingTranslation = () => {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    seq += 1;
  };

  const scheduleTranslation = () => {
    cancelPendingTranslation();
    if (!settingsLoaded || view !== "translate" || disposed) return;

    const trimmed = query.trim();
    if (!trimmed) {
      runs = [];
      renderResults();
      return;
    }

    const currentSeq = seq;
    const activeProviders = [...settings.enabledProviders];
    const resolved = getDirection();
    const credsSnapshot = settings.credentials;
    const autoCopyFirst = settings.autoCopyFirst;

    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      if (disposed || seq !== currentSeq) return;

      runs = activeProviders.map((providerId) => ({
        providerId,
        status: "loading",
      }));
      renderResults();

      let firstCopied = false;

      activeProviders.forEach((providerId, idx) => {
        translateWithProvider(
          lukit,
          providerId,
          trimmed,
          resolved.sourceLang,
          resolved.targetLang,
          credsSnapshot
        )
          .then((result) => {
            if (disposed || seq !== currentSeq) return;
            runs = runs.map((item) =>
              item.providerId === providerId
                ? { providerId, status: "success", result }
                : item
            );
            renderResults();
            if (autoCopyFirst && idx === 0 && !firstCopied) {
              firstCopied = true;
              lukit.clipboard.write(result.text).catch(() => {});
            }
          })
          .catch((err) => {
            if (disposed || seq !== currentSeq) return;
            runs = runs.map((item) =>
              item.providerId === providerId
                ? {
                    providerId,
                    status: "error",
                    error: err instanceof Error ? err.message : String(err),
                  }
                : item
            );
            renderResults();
          });
      });
    }, settings.debounceMs);
  };

  const handleSettingsChange = (next: TranslateSettings) => {
    settings = next;
    saveSettings(lukit, next).catch(() => {});
    if (view === "translate") {
      renderHeader();
      if (!query.trim()) {
        renderResults();
      } else {
        scheduleTranslation();
      }
    }
  };

  const mountTranslateView = () => {
    if (settingsHandle) {
      settingsHandle.dispose();
      settingsHandle = null;
    }
    container.replaceChildren(translateShell);
    renderHeader();
    renderResults();
    scheduleTranslation();
    scheduleReportHeight();
  };

  const mountSettingsView = () => {
    cancelPendingTranslation();
    settingsHandle = mountSettingsPanel({
      container,
      lukit,
      settings,
      onChange: handleSettingsChange,
      onBack: () => setView("translate"),
    });
    scheduleReportHeight();
    loadSettings(lukit)
      .then((loaded) => {
        if (disposed) return;
        settings = loaded;
        settingsLoaded = true;
        if (view === "settings") {
          settingsHandle?.updateSettings(loaded);
        }
      })
      .catch(() => {});
  };

  const setView = (nextView: "translate" | "settings") => {
    if (view === nextView && (nextView === "settings" ? settingsHandle !== null : translateShell.parentElement === container)) {
      return;
    }
    view = nextView;
    if (view === "settings") {
      mountSettingsView();
    } else {
      mountTranslateView();
    }
  };

  const setQuery = (nextQuery: string, forceTranslateView = false) => {
    query = nextQuery;
    if (forceTranslateView && nextQuery.trim() && view !== "translate") {
      setView("translate");
      return;
    }
    if (view === "translate") {
      renderHeader();
      scheduleTranslation();
    }
  };

  const refreshSettings = () => {
    loadSettings(lukit)
      .then((loaded) => {
        if (disposed) return;
        settings = loaded;
        settingsLoaded = true;
        if (view === "settings") {
          settingsHandle?.updateSettings(loaded);
        } else {
          renderHeader();
          if (query.trim()) {
            scheduleTranslation();
          } else {
            renderResults();
          }
        }
      })
      .catch(() => {
        if (disposed) return;
        settingsLoaded = true;
        if (view === "translate") {
          scheduleTranslation();
        }
      });
  };

  const handleCopy = async (text: string, id: string) => {
    try {
      await lukit.clipboard.write(text);
    } catch {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        return;
      }
    }
    copiedId = id;
    if (copyTimer !== null) {
      window.clearTimeout(copyTimer);
    }
    renderResults();
    copyTimer = window.setTimeout(() => {
      copyTimer = null;
      if (copiedId === id && !disposed) {
        copiedId = null;
        if (view === "translate") {
          renderResults();
        }
      }
    }, 1400);
  };

  const handlePasteToActive = async (text: string) => {
    try {
      await lukit.window.hideAndPaste({ text });
    } catch {
      await handleCopy(text, "paste");
    }
  };

  const handleSpeak = (text: string, langCode: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = getLanguageOption(langCode).speechLang;
    window.speechSynthesis.speak(utter);
  };

  const handleTranslateClipboard = async () => {
    let text = "";
    try {
      const res = await lukit.clipboard.read();
      text = res.text;
    } catch {
      try {
        text = await navigator.clipboard.readText();
      } catch {
        text = "";
      }
    }
    if (text.trim()) {
      setQuery(text.trim(), true);
    }
  };

  const onTranslateClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const actionEl = target.closest<HTMLElement>("[data-action]");
    if (!actionEl) return;

    const action = actionEl.dataset.action;
    if (action === "cycle-direction") {
      directionMode =
        directionMode === "auto"
          ? "native-to-target"
          : directionMode === "native-to-target"
            ? "target-to-native"
            : "auto";
      renderHeader();
      scheduleTranslation();
      return;
    }
    if (action === "swap-langs") {
      handleSettingsChange({
        ...settings,
        nativeLang: settings.targetLang,
        targetLang: settings.nativeLang,
      });
      return;
    }
    if (action === "refresh") {
      scheduleTranslation();
      return;
    }
    if (action === "open-settings") {
      setView("settings");
      return;
    }
    if (action === "translate-clipboard") {
      void handleTranslateClipboard();
      return;
    }

    const rawProvider = actionEl.dataset.provider;
    if (!isProviderId(rawProvider)) return;
    const run = runs.find((r) => r.providerId === rawProvider);
    if (run?.status !== "success" || !run.result) return;

    if (action === "speak") {
      handleSpeak(run.result.text, getDirection().targetLang);
    } else if (action === "copy") {
      void handleCopy(run.result.text, run.providerId);
    } else if (action === "paste") {
      void handlePasteToActive(run.result.text);
    }
  };

  const onPreviewInput = () => {
    if (!previewInput) return;
    setQuery(previewInput.value, false);
  };

  translateShell.addEventListener("click", onTranslateClick);
  previewInput?.addEventListener("input", onPreviewInput);

  if (inLukitHost && typeof ResizeObserver !== "undefined") {
    translateObserver = new ResizeObserver(scheduleReportHeight);
    if (resultContent) translateObserver.observe(resultContent);
    if (topBar) translateObserver.observe(topBar);
  }

  // 支持预览 URL 参数（?theme=light&view=settings&q=...）
  const params = new URLSearchParams(window.location.search);
  const paramTheme = params.get("theme");
  if (paramTheme === "light" || paramTheme === "dark") {
    applyLukitTheme({ resolvedTheme: paramTheme });
  }
  const paramQ = params.get("q");
  if (paramQ) {
    query = paramQ;
  }
  if (params.get("view") === "settings") {
    view = "settings";
    mountSettingsView();
  } else {
    view = "translate";
    mountTranslateView();
  }

  const offEnter = lukit.onEnter((ev) => {
    const nextView =
      ev.route === "/settings" || ev.route === "settings" ? "settings" : "translate";
    const attText =
      isRecord(ev.attachment) &&
      ev.attachment.kind === "text" &&
      typeof ev.attachment.text === "string"
        ? ev.attachment.text.trim()
        : "";
    const raw = ev.input.value.trim() || attText;
    if (raw) {
      const cleaned = stripTriggerPrefix(raw);
      query = cleaned;
      if (cleaned.trim()) {
        setView("translate");
        renderHeader();
        scheduleTranslation();
        return;
      }
    }
    setView(nextView);
  });

  const offInput = lukit.onInput((val) => {
    const cleaned = stripTriggerPrefix(val);
    setQuery(cleaned, true);
  });

  const offRoute = lukit.onRouteChange((evt) => {
    if (evt.route === "/settings" || evt.pageId === "settings") {
      setView("settings");
    } else {
      setView("translate");
    }
  });

  const offLifecycle = lukit.onLifecycle((ev) => {
    if (ev.state === "shown") {
      refreshSettings();
    }
  });

  const onStorage = (event: StorageEvent) => {
    if (event.key === LOCAL_STORAGE_KEY) {
      refreshSettings();
    }
  };
  const onFocus = () => refreshSettings();

  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", onFocus);

  refreshSettings();

  return {
    dispose() {
      disposed = true;
      cancelPendingTranslation();
      if (copyTimer !== null) {
        window.clearTimeout(copyTimer);
        copyTimer = null;
      }
      if (resizeRaf) {
        window.cancelAnimationFrame(resizeRaf);
        resizeRaf = 0;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      translateObserver?.disconnect();
      translateObserver = null;
      settingsHandle?.dispose();
      settingsHandle = null;
      translateShell.removeEventListener("click", onTranslateClick);
      previewInput?.removeEventListener("input", onPreviewInput);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
      offEnter();
      offInput();
      offRoute();
      offLifecycle();
    },
  };
}
