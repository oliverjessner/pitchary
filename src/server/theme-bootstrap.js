import { readFileSync } from "node:fs";
import { DEFAULT_THEME_STORAGE_KEY } from "oli-designsystem";

const sharedBootstrap = readFileSync(
  new URL(
    "../../public/vendor/oli-designsystem/theme-init.js",
    import.meta.url,
  ),
  "utf8",
);

// Tauri's backend changes origin on restart. Seed the shared preference from
// SQLite before the shared classic bootstrap runs, without inline CSP scripts.
export function themeBootstrap(theme) {
  if (theme !== null && theme !== "light" && theme !== "dark")
    throw new TypeError("Invalid saved theme.");
  return `(() => {
    const theme = ${JSON.stringify(theme)};
    const key = ${JSON.stringify(DEFAULT_THEME_STORAGE_KEY)};
    const root = document.documentElement;
    root.dataset.pitcharyThemePreference = theme ?? "system";
    try {
      if (theme === null) localStorage.removeItem(key);
      else localStorage.setItem(key, theme);
    } catch { root.dataset.pitcharyThemeStorage = "unavailable"; }
    const script = document.currentScript;
    script.setAttribute("data-oj-theme-storage-key", key);
    script.setAttribute("data-oj-theme-default", theme ?? "system");
  })();\n${sharedBootstrap}`;
}
