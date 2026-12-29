import "@lukit-plugins/shared/tokens.css";
import "./style.css";
import { createLukitClient } from "@taolito/lukit-plugin-sdk";
import { bindLukitTheme, byId } from "@lukit-plugins/shared";
import { mountSettingsPanel } from "./settings-panel";
import {
  DEFAULT_SETTINGS,
  LOCAL_STORAGE_KEY,
  loadSettings,
  saveSettings,
  type TranslateSettings,
} from "./services/storage";

const lukit = createLukitClient();
const offTheme = bindLukitTheme(lukit);
const root = byId("root");

const panel = mountSettingsPanel({
  container: root,
  lukit,
  settings: structuredClone(DEFAULT_SETTINGS),
  standalone: true,
  onChange: (next: TranslateSettings) => {
    // 立即持久化，避免用户开启开关后立刻关闭设置页导致防抖写入丢失
    saveSettings(lukit, next).catch(() => {});
  },
});

const reloadSettings = () => {
  loadSettings(lukit)
    .then((loaded) => {
      panel.updateSettings(loaded);
    })
    .catch(() => {});
};

const offLifecycle = lukit.onLifecycle((ev) => {
  if (ev.state === "shown") {
    reloadSettings();
  }
});

const onStorage = (event: StorageEvent) => {
  if (event.key === LOCAL_STORAGE_KEY) {
    reloadSettings();
  }
};
const onFocus = () => reloadSettings();

window.addEventListener("storage", onStorage);
window.addEventListener("focus", onFocus);

reloadSettings();

window.addEventListener("beforeunload", () => {
  window.removeEventListener("storage", onStorage);
  window.removeEventListener("focus", onFocus);
  offLifecycle();
  panel.dispose();
  offTheme();
  lukit.dispose();
});
