import {
  initTheme,
  DEFAULT_THEME_STORAGE_KEY,
} from "../vendor/oj-designsystem/index.js";
import { api } from "./api.js";
import { el, panel, button } from "./dom.js";
import { t } from "./i18n.js";

const root = globalThis.document?.documentElement;
let preference = ["light", "dark"].includes(
  root?.dataset.pitcharyThemePreference,
)
  ? root.dataset.pitcharyThemePreference
  : null;
let cleanupTheme;
let pending = 0;
let failure = false;
let queue = Promise.resolve();

function renderStatus(scope = document) {
  for (const node of scope.querySelectorAll("[data-appearance-status]")) {
    node.textContent = pending
      ? t("Design wird gespeichert …")
      : failure
        ? t("Design konnte nicht gespeichert werden.")
        : preference === null
          ? t("Verwendet das Systemdesign.")
          : t("Deine Design-Auswahl ist gespeichert.");
    node.className = failure
      ? "oj-small oj-alert oj-alert-danger"
      : "oj-small oj-muted";
  }
  for (const node of scope.querySelectorAll("[data-appearance-retry]")) {
    node.hidden = !failure;
    node.disabled = pending > 0;
  }
  for (const node of scope.querySelectorAll("[data-appearance-system]"))
    node.disabled = preference === null;
}

function save(theme) {
  preference = theme;
  root.dataset.pitcharyThemePreference = theme ?? "system";
  pending++;
  failure = false;
  renderStatus();
  queue = queue
    .catch(() => {})
    .then(async () => {
      try {
        await api("/settings/appearance", { method: "PATCH", body: { theme } });
        failure = false;
      } catch {
        failure = true;
      } finally {
        pending--;
        renderStatus();
      }
    });
  return queue;
}

export function initAppearance() {
  if (cleanupTheme) return;
  const defaultTheme =
    root.dataset.pitcharyThemeStorage === "unavailable" && preference
      ? preference
      : "system";
  cleanupTheme = initTheme(document, { defaultTheme });
  root.addEventListener("oj:themechange", (event) => {
    if (event.target !== root) return;
    if (event.detail.source === "toggle") save(event.detail.theme);
    else if (event.detail.source === "storage") {
      try {
        const stored = localStorage.getItem(DEFAULT_THEME_STORAGE_KEY);
        preference = ["light", "dark"].includes(stored) ? stored : null;
      } catch {
        /* A storage-disabled view keeps its current selection. */
      }
      renderStatus();
    }
  });
}

function useSystemTheme() {
  try {
    localStorage.removeItem(DEFAULT_THEME_STORAGE_KEY);
  } catch {
    /* Optional browser storage. */
  }
  // Recreate with the system default too when browser storage is unavailable.
  cleanupTheme?.();
  cleanupTheme = initTheme(document, { defaultTheme: "system" });
  save(null);
}

export function appearancePreferences() {
  const system = button(t("Systemdesign verwenden"), useSystemTheme);
  system.setAttribute("data-appearance-system", "");
  const retry = button(t("Erneut speichern"), () => save(preference));
  retry.setAttribute("data-appearance-retry", "");
  const content = panel(
    t("Appearance"),
    el(
      "div",
      { class: "appearance-actions" },
      el(
        "button",
        {
          type: "button",
          class: "oj-icon-button oj-theme-toggle",
          "data-oj-theme-toggle": true,
          "aria-label": t("Dunkles Design"),
          "aria-pressed": "false",
        },
        el("i", {
          class: "fa-solid fa-sun",
          "data-oj-theme-icon": "light",
          "aria-hidden": "true",
        }),
        el("i", {
          class: "fa-solid fa-moon",
          "data-oj-theme-icon": "dark",
          "aria-hidden": "true",
        }),
      ),
      system,
      retry,
    ),
    el("p", { "data-appearance-status": true, role: "status" }),
  );
  renderStatus(content);
  return content;
}
