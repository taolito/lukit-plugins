import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLukitPluginConfig } from "../../scripts/vite-plugin-lukit.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export default createLukitPluginConfig(__dirname);
