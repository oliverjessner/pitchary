import {
  createAboutPanel,
  initOJ,
  openDialog,
  closeDialog,
  toast,
} from "../vendor/oj-designsystem/index.js";
import { api } from "./api.js";
import { el, icon } from "./dom.js";
import { t } from "./i18n.js";

let dialog;
let opening;
let initialized = false;

export function showAbout() {
  if (dialog?.open) {
    if (!dialog.contains(document.activeElement))
      dialog.querySelector("[autofocus]").focus();
    return Promise.resolve(dialog);
  }
  if (opening) return opening;
  const trigger = document.activeElement;
  opening = (async () => {
    const info = await api("/app-info");
    const desktop = window.pitcharyDesktop;
    const name = desktop?.appName ?? info.appName;
    const about = createAboutPanel({
      ...info,
      appName: name,
      version: desktop?.version ?? info.version,
      logo: "/favicon.svg",
      description: t(info.description),
      labels: {
        version: t("Version"),
        author: t("Autor"),
        license: t("Lizenz"),
        website: t("Website"),
        sourceCode: t("Repository"),
      },
      // Tauri's app_window::on_new_window routes external URLs to the OS
      // opener. No frontend IPC permission or second link handler is needed.
      onOpenExternal: (url) => {
        window.open(url, "_blank", "noopener,noreferrer");
      },
    });
    const error = el("p", {
      class: "oj-inline-message",
      "data-oj-kind": "error",
      role: "alert",
      hidden: true,
    });
    dialog = el(
      "dialog",
      {
        id: "pitchary-about",
        class: "oj-dialog",
        "data-oj-dialog": "",
        "aria-labelledby": "pitchary-about-title",
      },
      el(
        "header",
        { class: "oj-dialog-header" },
        el(
          "h2",
          { id: "pitchary-about-title", class: "oj-dialog-title" },
          t("Über {name}", { name }),
        ),
        el(
          "button",
          {
            type: "button",
            class: "oj-icon-button",
            "aria-label": t("About schließen"),
            "data-oj-dialog-close": "",
          },
          icon("xmark"),
        ),
      ),
      el("div", { class: "oj-dialog-body oj-stack" }, about.node, error),
      el(
        "footer",
        { class: "oj-dialog-footer" },
        el(
          "button",
          {
            type: "button",
            class: "oj-button oj-button-secondary",
            "data-oj-dialog-close": "",
            autofocus: true,
          },
          t("Schließen"),
        ),
      ),
    );
    const current = dialog;
    about.node.addEventListener("oj:openerror", () => {
      error.textContent = t("Link konnte nicht geöffnet werden.");
      error.hidden = false;
    });
    document.querySelector("#dialogs").append(current);
    const cleanup = initOJ(current);
    current.addEventListener("click", (event) => {
      if (event.target !== current) return;
      const bounds = current.getBoundingClientRect();
      if (
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom
      )
        closeDialog(current);
    });
    current.addEventListener(
      "close",
      () => {
        cleanup();
        about.dispose();
        current.remove();
        if (dialog === current) dialog = undefined;
      },
      { once: true },
    );
    openDialog(current, { trigger });
    return current;
  })()
    .catch((error) => {
      toast(error.message, { type: "error", dismissLabel: t("Schließen") });
    })
    .finally(() => {
      opening = undefined;
    });
  return opening;
}

export function initAbout() {
  if (initialized) return;
  initialized = true;
  window.addEventListener("pitchary:about", () => {
    window.pitcharyDesktop?.takeAboutRequest();
    showAbout();
  });
  // A native menu click may arrive while the entry module is still loading.
  if (window.pitcharyDesktop?.takeAboutRequest()) showAbout();
}
