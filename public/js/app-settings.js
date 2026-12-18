import {
  createAppSettings,
  initTheme,
} from "../vendor/oli-designsystem/index.js";
import { appIdentity, showAbout } from "./about.js";
import { api } from "./api.js";
import { button, el } from "./dom.js";
import { getLanguage, t } from "./i18n.js";

export function initAppearance() {
  const { pitcharyThemeStorage, pitcharyThemePreference } =
    document.documentElement.dataset;
  // The prepaint script seeds oj-theme from SQLite on each desktop origin.
  return initTheme(
    document,
    pitcharyThemeStorage === "unavailable"
      ? { storageKey: null, defaultTheme: pitcharyThemePreference }
      : {},
  );
}

// Serialize changes across route mounts so a slow save cannot undo a later choice.
let writes = Promise.resolve();
export function appSettings(version) {
  const view = createAppSettings({
    ...appIdentity({ version }),
    defaultLanguage: getLanguage(),
    languageStorageKey: null,
    onAbout: showAbout,
  });
  const failures = new Map();
  const status = el("p", { role: "status" });
  const retry = button(t("Erneut speichern"), () => {
    for (const [key, value] of failures) save(key, value);
  });
  const error = el(
    "div",
    { class: "oj-alert oj-alert-danger", hidden: true },
    status,
    retry,
  );
  let savedLanguage = view.language();

  function save(key, value) {
    failures.delete(key);
    error.hidden = !failures.size;
    const write = writes.then(async () => {
      try {
        await api(key === "theme" ? "/settings/appearance" : "/settings", {
          method: "PATCH",
          body: { [key]: value },
        });
        failures.delete(key);
        if (key === "language") savedLanguage = value;
      } catch {
        failures.set(key, value);
      }
      if (write !== writes) return;
      error.hidden = !failures.size;
      if (failures.size) {
        status.textContent = failures.has("language")
          ? t("Sprache konnte nicht gespeichert werden.")
          : t("Design konnte nicht gespeichert werden.");
      } else if (savedLanguage !== getLanguage()) {
        // Reinitialize i18next and labels that are created at module load.
        location.reload();
      }
    });
    writes = write;
  }

  function languageChanged(event) {
    save("language", event.detail.language);
  }
  function themeChanged(event) {
    // oj:themechange only fires when the resolved colors change. Explicitly
    // choosing the OS color or switching back to System must also persist.
    const { type, value } = event.target;
    if (type === "radio" && ["system", "light", "dark"].includes(value))
      save("theme", value === "system" ? null : value);
  }
  view.node.addEventListener("oj:languagechange", languageChanged);
  view.node.addEventListener("change", themeChanged);
  return {
    content: [view.node, error],
    dispose() {
      view.node.removeEventListener("oj:languagechange", languageChanged);
      view.node.removeEventListener("change", themeChanged);
      view.dispose();
      view.node.remove();
    },
  };
}
