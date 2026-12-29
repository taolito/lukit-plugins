import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, ent.name);
    const to = path.join(dst, ent.name);
    if (ent.isDirectory()) {
      copyDirRecursive(from, to);
    } else if (ent.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
}

function collectHtmlInputs(pluginDir) {
  const input = {};
  for (const ent of fs.readdirSync(pluginDir, { withFileTypes: true })) {
    if (!ent.isFile() || !ent.name.endsWith(".html")) continue;
    const key = path.basename(ent.name, ".html");
    input[key] = path.resolve(pluginDir, ent.name);
  }
  return input;
}

function lukitCopyAssetsPlugin(pluginDir) {
  return {
    name: "lukit-copy-assets",
    closeBundle() {
      const outDir = path.resolve(pluginDir, "dist");
      if (!fs.existsSync(outDir)) return;

      const manifestSrc = path.join(pluginDir, "manifest.json");
      if (fs.existsSync(manifestSrc)) {
        fs.copyFileSync(manifestSrc, path.join(outDir, "manifest.json"));
        const manifest = JSON.parse(fs.readFileSync(manifestSrc, "utf8"));
        if (typeof manifest.icon === "string" && manifest.icon && !/^https?:\/\//i.test(manifest.icon)) {
          const iconSrc = path.resolve(pluginDir, manifest.icon);
          if (fs.existsSync(iconSrc)) {
            const iconDst = path.resolve(outDir, manifest.icon);
            fs.mkdirSync(path.dirname(iconDst), { recursive: true });
            fs.copyFileSync(iconSrc, iconDst);
          }
        }
      }

      const staticSrc = path.join(pluginDir, "static");
      if (fs.existsSync(staticSrc)) {
        copyDirRecursive(staticSrc, outDir);
      }

      if (process.env.LUKIT_INCLUDE_SCREENSHOTS === "1") {
        const shotsSrc = path.join(pluginDir, "screenshots");
        if (fs.existsSync(shotsSrc)) {
          copyDirRecursive(shotsSrc, path.join(outDir, "screenshots"));
        }
      }
    },
  };
}

export function createLukitPluginConfig(pluginDir) {
  const resolvedPluginDir = path.resolve(pluginDir);
  const sharedDir = path.resolve(resolvedPluginDir, "../../packages/shared/src");

  return defineConfig({
    root: resolvedPluginDir,
    base: "./",
    publicDir: false,
    resolve: {
      alias: {
        "@lukit-plugins/shared/tokens.css": path.join(sharedDir, "tokens.css"),
        "@lukit-plugins/shared": path.join(sharedDir, "index.ts"),
      },
    },
    plugins: [lukitCopyAssetsPlugin(resolvedPluginDir)],
    build: {
      outDir: path.join(resolvedPluginDir, "dist"),
      emptyOutDir: true,
      target: "es2020",
      rollupOptions: {
        input: collectHtmlInputs(resolvedPluginDir),
      },
    },
  });
}
