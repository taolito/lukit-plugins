import type { LukitClient } from "@taolito/lukit-plugin-sdk";
import { escHtml, escapeAttr, isInputFocused } from "@lukit-plugins/shared";
import { icon } from "./icons";
import { isLanguageCode, LANGUAGES, type LanguageCode } from "./services/language";
import {
  PROVIDERS,
  isProviderConfigured,
  translateWithProvider,
  type ProviderCategory,
  type ProviderMeta,
} from "./services/providers";
import {
  getCredentialField,
  isProviderId,
  withCredentialField,
  type ProviderId,
  type TranslateSettings,
} from "./services/storage";

export interface SettingsPanelOptions {
  container: HTMLElement;
  lukit: LukitClient;
  settings: TranslateSettings;
  onChange: (next: TranslateSettings) => void;
  onBack?: () => void;
  standalone?: boolean;
}

export interface SettingsPanelHandle {
  updateSettings: (next: TranslateSettings) => void;
  dispose: () => void;
}

type FilterTab = "all" | ProviderCategory;

interface TestState {
  loading: boolean;
  ok?: boolean;
  message?: string;
}

const FILTER_TABS: ReadonlyArray<readonly [FilterTab, string]> = [
  ["all", "全部"],
  ["free", "免费免密"],
  ["domestic", "国内 API"],
  ["international", "国外 / AI"],
];

function isFilterTab(value: string | undefined): value is FilterTab {
  return (
    value === "all" ||
    value === "free" ||
    value === "domestic" ||
    value === "international"
  );
}

function getLangLabel(code: LanguageCode): string {
  return LANGUAGES.find((l) => l.code === code)?.label ?? code;
}

function renderLangOptions(selected: LanguageCode): string {
  return LANGUAGES.map(
    (l) =>
      `<option value="${escapeAttr(l.code)}"${l.code === selected ? " selected" : ""}>${escHtml(l.label)} (${escHtml(l.nativeLabel)})</option>`
  ).join("");
}

function renderRuleBannerHtml(settings: TranslateSettings): string {
  const nativeLabel = getLangLabel(settings.nativeLang);
  const targetLabel = getLangLabel(settings.targetLang);
  return `输入 <strong>${escHtml(nativeLabel)}</strong> 自动翻译为 <strong>${escHtml(targetLabel)}</strong>；输入 <strong>其他任意语言</strong> 自动翻译为 <strong>${escHtml(nativeLabel)}</strong>。`;
}

function renderTestMsgHtml(test: TestState | undefined): string {
  if (!test?.message) return "";
  return `${test.ok ? icon("check", 13) : ""}${escHtml(test.message)}`;
}

function renderTestBtnHtml(loading: boolean): string {
  return `${loading ? icon("loader2", 13, "spin") : icon("zap", 13)}<span>测试连通性</span>`;
}

export function mountSettingsPanel(options: SettingsPanelOptions): SettingsPanelHandle {
  const { container, lukit, onChange, onBack, standalone = false } = options;

  let settings: TranslateSettings = options.settings;
  let filter: FilterTab = "all";
  let expandedId: ProviderId | null = null;
  let disposed = false;

  const tutorialOpen = new Map<ProviderId, boolean>();
  const showSecrets = new Map<string, boolean>();
  const testStates = new Map<ProviderId, TestState>();

  const shell = document.createElement("div");
  shell.className = `settings-shell${standalone ? " is-standalone" : ""}`;
  shell.innerHTML = `
    <header class="settings-header">
      <div class="settings-header-left">
        ${
          onBack
            ? `<button type="button" class="icon-btn" data-action="back" title="返回翻译" aria-label="返回翻译">${icon("arrowLeft", 16)}</button>`
            : ""
        }
        <div>
          <h2>翻译设置</h2>
          <p class="settings-sub">配置母语与目标语言、启用翻译引擎及 AK / SK 密钥（自动 AES-256-GCM 加密存储）</p>
        </div>
      </div>
      <span class="security-pill" title="敏感密钥通过 Lukit 宿主加密存储">
        ${icon("shieldCheck", 13)}
        <span>本地加密</span>
      </span>
    </header>

    <div class="settings-scroll win-scroll">
      <section class="settings-card">
        <div class="section-title">
          ${icon("sparkles", 14)}
          <span>语言与互译规则</span>
        </div>

        <div class="lang-grid">
          <div class="field-group">
            <label for="native-lang">母语（常用语言）</label>
            <select id="native-lang" data-role="native-lang">${renderLangOptions(settings.nativeLang)}</select>
          </div>

          <button type="button" class="swap-btn" data-action="swap-langs" title="互换母语与目标语言" aria-label="互换母语与目标语言">
            ${icon("arrowLeftRight", 15)}
          </button>

          <div class="field-group">
            <label for="target-lang">目标语言</label>
            <select id="target-lang" data-role="target-lang">${renderLangOptions(settings.targetLang)}</select>
          </div>
        </div>

        <div class="rule-banner" data-role="rule-banner">${renderRuleBannerHtml(settings)}</div>

        <div class="prefs-row">
          <label class="pref-inline">
            <span>自动翻译防抖</span>
            <select data-role="debounce-select">
              <option value="250">极速 (250 ms)</option>
              <option value="480">标准 (480 ms，推荐防限流)</option>
              <option value="700">省流 (700 ms)</option>
              <option value="1000">稳健 (1000 ms)</option>
            </select>
          </label>

          <label class="pref-check">
            <input type="checkbox" data-role="auto-copy-check" />
            <span>翻译完成后自动复制首条译文</span>
          </label>
        </div>
      </section>

      <section class="settings-card">
        <div class="section-head-row">
          <div class="section-title">
            ${icon("keyRound", 14)}
            <span data-role="enabled-title"></span>
          </div>
          <div class="filter-pills" role="tablist" aria-label="筛选翻译引擎">
            ${FILTER_TABS.map(
              ([key, label]) =>
                `<button type="button" role="tab" data-filter="${escapeAttr(key)}" class="filter-pill${filter === key ? " is-active" : ""}" aria-selected="${filter === key ? "true" : "false"}">${escHtml(label)}</button>`
            ).join("")}
          </div>
        </div>

        <div class="provider-list" data-role="provider-list"></div>
      </section>
    </div>
  `;

  container.replaceChildren(shell);

  const nativeSelect = shell.querySelector<HTMLSelectElement>('[data-role="native-lang"]');
  const targetSelect = shell.querySelector<HTMLSelectElement>('[data-role="target-lang"]');
  const ruleBanner = shell.querySelector<HTMLElement>('[data-role="rule-banner"]');
  const debounceSelect = shell.querySelector<HTMLSelectElement>('[data-role="debounce-select"]');
  const autoCopyCheck = shell.querySelector<HTMLInputElement>('[data-role="auto-copy-check"]');
  const enabledTitle = shell.querySelector<HTMLElement>('[data-role="enabled-title"]');
  const providerList = shell.querySelector<HTMLElement>('[data-role="provider-list"]');

  const syncHeaderPrefs = () => {
    if (nativeSelect && nativeSelect.value !== settings.nativeLang) {
      nativeSelect.value = settings.nativeLang;
    }
    if (targetSelect && targetSelect.value !== settings.targetLang) {
      targetSelect.value = settings.targetLang;
    }
    if (ruleBanner) {
      ruleBanner.innerHTML = renderRuleBannerHtml(settings);
    }
    if (debounceSelect) {
      debounceSelect.value = String(settings.debounceMs);
    }
    if (autoCopyCheck) {
      autoCopyCheck.checked = settings.autoCopyFirst;
    }
    if (enabledTitle) {
      enabledTitle.textContent = `翻译引擎与 API 密钥（已启用 ${settings.enabledProviders.length} 个）`;
    }
  };

  const syncFilterButtons = () => {
    const buttons = shell.querySelectorAll<HTMLButtonElement>("[data-filter]");
    buttons.forEach((btn) => {
      const active = btn.dataset.filter === filter;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
  };

  const renderDrawerInner = (provider: ProviderMeta): string => {
    const isTutOpen = tutorialOpen.get(provider.id) === true;
    const test = testStates.get(provider.id);

    const tutorialHtml = provider.tutorial
      ? `
        <div class="tutorial-box">
          <div class="tutorial-head">
            <button type="button" class="tutorial-toggle" data-action="toggle-tutorial" data-provider="${escapeAttr(provider.id)}" aria-expanded="${isTutOpen ? "true" : "false"}">
              ${icon("bookOpen", 13)}
              <span>密钥获取与开通教程</span>
              ${icon(isTutOpen ? "chevronUp" : "chevronDown", 13)}
            </button>
            <button type="button" class="link-btn" data-action="open-console" data-url="${escapeAttr(provider.tutorial.consoleUrl)}">
              <span>${escHtml(provider.tutorial.consoleLabel)}</span>
              ${icon("externalLink", 12)}
            </button>
          </div>
          <div class="quota-tip"><strong>额度说明：</strong>${escHtml(provider.tutorial.freeQuota)}</div>
          ${
            isTutOpen
              ? `<ol class="tutorial-steps">${provider.tutorial.steps.map((step) => `<li>${escHtml(step)}</li>`).join("")}</ol>`
              : ""
          }
        </div>
      `
      : "";

    const fieldsHtml =
      provider.fields.length > 0
        ? `
          <div class="cred-fields">
            ${provider.fields
              .map((field) => {
                const secretKey = `${provider.id}.${field.key}`;
                const visible = showSecrets.get(secretKey) === true;
                const value = getCredentialField(settings.credentials, provider.id, field.key);
                const inputType = field.secret && !visible ? "password" : "text";
                return `
                  <div class="field-group">
                    <label for="${escapeAttr(secretKey)}">
                      ${escHtml(field.label)}
                      ${field.optional ? '<span class="opt-tag">可选</span>' : ""}
                    </label>
                    <div class="input-wrap">
                      <input
                        id="${escapeAttr(secretKey)}"
                        type="${inputType}"
                        value="${escapeAttr(value)}"
                        placeholder="${escapeAttr(field.placeholder)}"
                        autocomplete="off"
                        spellcheck="false"
                        data-cred-provider="${escapeAttr(provider.id)}"
                        data-cred-field="${escapeAttr(field.key)}"
                      />
                      ${
                        field.secret
                          ? `<button type="button" class="eye-btn" data-action="toggle-secret" data-secret-key="${escapeAttr(secretKey)}" title="${visible ? "隐藏密钥" : "显示密钥"}" aria-label="${visible ? "隐藏密钥" : "显示密钥"}">${icon(visible ? "eyeOff" : "eye", 14)}</button>`
                          : ""
                      }
                    </div>
                    ${field.hint ? `<span class="field-hint">${escHtml(field.hint)}</span>` : ""}
                  </div>
                `;
              })
              .join("")}
          </div>
        `
        : "";

    const testMsgHtml = test?.message
      ? `<span class="test-msg ${test.ok ? "is-ok" : "is-err"}" data-role="test-msg" data-provider="${escapeAttr(provider.id)}">${renderTestMsgHtml(test)}</span>`
      : `<span class="test-msg" data-role="test-msg" data-provider="${escapeAttr(provider.id)}" hidden></span>`;

    return `
      ${tutorialHtml}
      ${fieldsHtml}
      <div class="drawer-footer">
        <button type="button" class="test-btn" data-action="test-provider" data-provider="${escapeAttr(provider.id)}"${test?.loading ? " disabled" : ""}>
          ${renderTestBtnHtml(Boolean(test?.loading))}
        </button>
        ${testMsgHtml}
      </div>
    `;
  };

  const renderProviderList = () => {
    if (!providerList) return;
    const filtered = PROVIDERS.filter((p) => filter === "all" || p.category === filter);
    providerList.innerHTML = filtered
      .map((provider) => {
        const enabled = settings.enabledProviders.includes(provider.id);
        const configured = isProviderConfigured(provider.id, settings.credentials);
        const isExpanded = expandedId === provider.id;
        const hasDrawer = provider.fields.length > 0 || Boolean(provider.tutorial);
        const isLastEnabled = enabled && settings.enabledProviders.length <= 1;

        return `
          <div class="provider-item${enabled ? " is-enabled" : ""}" data-provider-item="${escapeAttr(provider.id)}">
            <div class="provider-row">
              <div class="provider-info" role="button" tabindex="0" data-action="toggle-expand" data-provider="${escapeAttr(provider.id)}" aria-expanded="${isExpanded ? "true" : "false"}">
                <div class="provider-title-line">
                  <span class="provider-name">${escHtml(provider.name)}</span>
                  <span class="badge badge-${escapeAttr(provider.category)}">${escHtml(provider.badge)}</span>
                  ${
                    provider.requiresKey
                      ? `<span class="status-dot ${configured ? "is-ready" : "is-missing"}" data-role="status-dot" data-provider="${escapeAttr(provider.id)}">${configured ? "已配置密钥" : "待填密钥"}</span>`
                      : ""
                  }
                </div>
                <p class="provider-summary">${escHtml(provider.summary)}</p>
              </div>

              <div class="provider-controls">
                ${
                  hasDrawer
                    ? `<button type="button" class="ghost-btn" data-action="toggle-expand" data-provider="${escapeAttr(provider.id)}" aria-expanded="${isExpanded ? "true" : "false"}"><span>${provider.requiresKey ? "配置" : "选项"}</span>${icon(isExpanded ? "chevronUp" : "chevronDown", 13)}</button>`
                    : ""
                }
                <button
                  type="button"
                  role="switch"
                  aria-checked="${enabled ? "true" : "false"}"
                  aria-label="${enabled ? "停用" : "启用"}${escapeAttr(provider.name)}"
                  class="fluent-switch${enabled ? " is-on" : ""}"
                  data-action="toggle-provider"
                  data-provider="${escapeAttr(provider.id)}"
                  title="${isLastEnabled ? "至少保留一个已启用的翻译引擎" : enabled ? "停用该引擎" : "启用该引擎"}"
                >
                  <span class="fluent-switch-thumb"></span>
                </button>
              </div>
            </div>

            ${
              isExpanded
                ? `<div class="provider-drawer" data-drawer="${escapeAttr(provider.id)}">${renderDrawerInner(provider)}</div>`
                : ""
            }
          </div>
        `;
      })
      .join("");
  };

  const syncProviderStatesInPlace = () => {
    if (!providerList) return;
    for (const provider of PROVIDERS) {
      const item = providerList.querySelector<HTMLElement>(
        `[data-provider-item="${provider.id}"]`
      );
      if (!item) continue;

      const enabled = settings.enabledProviders.includes(provider.id);
      const isLastEnabled = enabled && settings.enabledProviders.length <= 1;
      item.classList.toggle("is-enabled", enabled);

      const switchBtn = item.querySelector<HTMLButtonElement>('[data-action="toggle-provider"]');
      if (switchBtn) {
        switchBtn.classList.toggle("is-on", enabled);
        switchBtn.setAttribute("aria-checked", enabled ? "true" : "false");
        switchBtn.setAttribute("aria-label", `${enabled ? "停用" : "启用"}${provider.name}`);
        switchBtn.title = isLastEnabled
          ? "至少保留一个已启用的翻译引擎"
          : enabled
            ? "停用该引擎"
            : "启用该引擎";
      }

      const statusDot = item.querySelector<HTMLElement>('[data-role="status-dot"]');
      if (statusDot) {
        const configured = isProviderConfigured(provider.id, settings.credentials);
        statusDot.classList.toggle("is-ready", configured);
        statusDot.classList.toggle("is-missing", !configured);
        statusDot.textContent = configured ? "已配置密钥" : "待填密钥";
      }

      for (const field of provider.fields) {
        const inputEl = item.querySelector<HTMLInputElement>(
          `[data-cred-provider="${provider.id}"][data-cred-field="${field.key}"]`
        );
        if (inputEl && document.activeElement !== inputEl) {
          const nextVal = getCredentialField(settings.credentials, provider.id, field.key);
          if (inputEl.value !== nextVal) {
            inputEl.value = nextVal;
          }
        }
      }
    }
  };

  const updateTestUi = (providerId: ProviderId) => {
    const test = testStates.get(providerId);
    const btn = shell.querySelector<HTMLButtonElement>(
      `[data-action="test-provider"][data-provider="${providerId}"]`
    );
    if (btn) {
      btn.disabled = Boolean(test?.loading);
      btn.innerHTML = renderTestBtnHtml(Boolean(test?.loading));
    }
    const msg = shell.querySelector<HTMLElement>(
      `[data-role="test-msg"][data-provider="${providerId}"]`
    );
    if (msg) {
      if (test?.message) {
        msg.hidden = false;
        msg.classList.toggle("is-ok", Boolean(test.ok));
        msg.classList.toggle("is-err", !test.ok);
        msg.innerHTML = renderTestMsgHtml(test);
      } else {
        msg.hidden = true;
        msg.classList.remove("is-ok", "is-err");
        msg.innerHTML = "";
      }
    }
  };

  const emitChange = (next: TranslateSettings) => {
    settings = next;
    onChange(next);
  };

  const handleToggleProvider = (id: ProviderId) => {
    const enabled = settings.enabledProviders.includes(id);
    if (enabled) {
      if (settings.enabledProviders.length <= 1) {
        return;
      }
      emitChange({
        ...settings,
        enabledProviders: settings.enabledProviders.filter((x) => x !== id),
      });
      syncHeaderPrefs();
      syncProviderStatesInPlace();
    } else {
      emitChange({
        ...settings,
        enabledProviders: [...settings.enabledProviders, id],
      });
      syncHeaderPrefs();
      if (!isProviderConfigured(id, settings.credentials)) {
        expandedId = id;
        tutorialOpen.set(id, true);
        renderProviderList();
      } else {
        syncProviderStatesInPlace();
      }
    }
  };

  const handleOpenExternal = async (url: string) => {
    try {
      await lukit.shell.openExternal(url);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleTestProvider = async (providerId: ProviderId) => {
    testStates.set(providerId, { loading: true });
    updateTestUi(providerId);
    try {
      const sample = settings.nativeLang.startsWith("zh") ? "你好，世界" : "Hello, world";
      const target: LanguageCode =
        settings.nativeLang === settings.targetLang ? "en" : settings.targetLang;
      const result = await translateWithProvider(
        lukit,
        providerId,
        sample,
        settings.nativeLang,
        target,
        settings.credentials
      );
      if (disposed) return;
      testStates.set(providerId, {
        loading: false,
        ok: true,
        message: `连接成功 (${result.elapsedMs}ms) → 「${result.text}」`,
      });
      updateTestUi(providerId);
    } catch (err) {
      if (disposed) return;
      testStates.set(providerId, {
        loading: false,
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
      updateTestUi(providerId);
    }
  };

  const handleToggleExpand = (id: ProviderId) => {
    expandedId = expandedId === id ? null : id;
    renderProviderList();
  };

  const onShellClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const filterBtn = target.closest<HTMLButtonElement>("[data-filter]");
    if (filterBtn && isFilterTab(filterBtn.dataset.filter)) {
      filter = filterBtn.dataset.filter;
      syncFilterButtons();
      renderProviderList();
      return;
    }

    const actionEl = target.closest<HTMLElement>("[data-action]");
    if (!actionEl) return;

    const action = actionEl.dataset.action;
    if (action === "back") {
      onBack?.();
      return;
    }
    if (action === "swap-langs") {
      emitChange({
        ...settings,
        nativeLang: settings.targetLang,
        targetLang: settings.nativeLang,
      });
      syncHeaderPrefs();
      return;
    }
    if (action === "open-console") {
      const url = actionEl.dataset.url;
      if (url) {
        void handleOpenExternal(url);
      }
      return;
    }
    if (action === "toggle-secret") {
      const secretKey = actionEl.dataset.secretKey;
      if (!secretKey) return;
      const nextVisible = !(showSecrets.get(secretKey) === true);
      showSecrets.set(secretKey, nextVisible);
      const inputEl = document.getElementById(secretKey);
      if (inputEl instanceof HTMLInputElement) {
        inputEl.type = nextVisible ? "text" : "password";
      }
      actionEl.title = nextVisible ? "隐藏密钥" : "显示密钥";
      actionEl.setAttribute("aria-label", nextVisible ? "隐藏密钥" : "显示密钥");
      actionEl.innerHTML = icon(nextVisible ? "eyeOff" : "eye", 14);
      return;
    }

    const rawProvider = actionEl.dataset.provider;
    if (!isProviderId(rawProvider)) return;

    if (action === "toggle-provider") {
      handleToggleProvider(rawProvider);
    } else if (action === "toggle-expand") {
      handleToggleExpand(rawProvider);
    } else if (action === "toggle-tutorial") {
      const nextOpen = !(tutorialOpen.get(rawProvider) === true);
      tutorialOpen.set(rawProvider, nextOpen);
      renderProviderList();
    } else if (action === "test-provider") {
      void handleTestProvider(rawProvider);
    }
  };

  const onShellChange = (event: Event) => {
    const target = event.target;
    if (target === nativeSelect && nativeSelect && isLanguageCode(nativeSelect.value)) {
      emitChange({ ...settings, nativeLang: nativeSelect.value });
      syncHeaderPrefs();
    } else if (target === targetSelect && targetSelect && isLanguageCode(targetSelect.value)) {
      emitChange({ ...settings, targetLang: targetSelect.value });
      syncHeaderPrefs();
    } else if (target === debounceSelect && debounceSelect) {
      emitChange({ ...settings, debounceMs: Number(debounceSelect.value) });
      syncHeaderPrefs();
    } else if (target === autoCopyCheck && autoCopyCheck) {
      emitChange({ ...settings, autoCopyFirst: autoCopyCheck.checked });
      syncHeaderPrefs();
    }
  };

  const onShellInput = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const providerId = target.dataset.credProvider;
    const fieldKey = target.dataset.credField;
    if (!isProviderId(providerId) || !fieldKey) return;

    const nextCreds = withCredentialField(
      settings.credentials,
      providerId,
      fieldKey,
      target.value
    );
    emitChange({
      ...settings,
      credentials: nextCreds,
    });

    const statusDot = providerList?.querySelector<HTMLElement>(
      `[data-role="status-dot"][data-provider="${providerId}"]`
    );
    if (statusDot) {
      const configured = isProviderConfigured(providerId, nextCreds);
      statusDot.classList.toggle("is-ready", configured);
      statusDot.classList.toggle("is-missing", !configured);
      statusDot.textContent = configured ? "已配置密钥" : "待填密钥";
    }
  };

  const onShellKeyDown = (event: KeyboardEvent) => {
    const target = event.target;
    if (
      (event.key === "Enter" || event.key === " ") &&
      target instanceof HTMLElement &&
      target.dataset.action === "toggle-expand" &&
      isProviderId(target.dataset.provider)
    ) {
      event.preventDefault();
      handleToggleExpand(target.dataset.provider);
      return;
    }

    if (event.key === "Escape" && onBack && !isInputFocused(target)) {
      event.preventDefault();
      event.stopPropagation();
      onBack();
    }
  };

  shell.addEventListener("click", onShellClick);
  shell.addEventListener("change", onShellChange);
  shell.addEventListener("input", onShellInput);
  shell.addEventListener("keydown", onShellKeyDown);

  syncHeaderPrefs();
  syncFilterButtons();
  renderProviderList();

  return {
    updateSettings(next: TranslateSettings) {
      settings = next;
      syncHeaderPrefs();
      syncProviderStatesInPlace();
    },
    dispose() {
      disposed = true;
      shell.removeEventListener("click", onShellClick);
      shell.removeEventListener("change", onShellChange);
      shell.removeEventListener("input", onShellInput);
      shell.removeEventListener("keydown", onShellKeyDown);
      if (shell.parentElement === container) {
        container.innerHTML = "";
      }
    },
  };
}
