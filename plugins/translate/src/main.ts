import "@lukit-plugins/shared/tokens.css";
import "./style.css";
import { createLukitClient } from "@taolito/lukit-plugin-sdk";
import { bindLukitTheme, byId } from "@lukit-plugins/shared";
import { mountApp } from "./app";

const lukit = createLukitClient();
const offTheme = bindLukitTheme(lukit);
const root = byId("root");
const app = mountApp(root, lukit);

window.addEventListener("beforeunload", () => {
  app.dispose();
  offTheme();
  lukit.dispose();
});
