import { createAboutModal, toast } from "../vendor/oli-designsystem/index.js";
import { api } from "./api.js";
import { getLanguage, t } from "./i18n.js";

let about;
let opening;
let initialized = false;
let generation = 0;

export function appIdentity({ appName = "Pitchary", version }) {
  return {
    appName: window.pitcharyDesktop?.appName ?? appName,
    version: window.pitcharyDesktop?.version ?? version,
    logo: "/assets/logo.svg",
  };
}

export function showAbout(trigger = document.activeElement) {
  if (about) return Promise.resolve(about.open(trigger));
  if (opening) return opening;
  const token = generation;
  opening = (async () => {
    const info = await api("/app-info");
    if (token !== generation) return;
    const scope = document.querySelector("#dialogs");
    about = createAboutModal({
      ...info,
      ...appIdentity(info),
      language: getLanguage(),
      description: t(info.description),
      accent: getComputedStyle(scope).getPropertyValue("--oj-accent").trim(),
      // Keep the existing Tauri on_new_window / OS-opener policy.
      onOpenExternal: (url) => {
        window.open(url, "_blank", "noopener,noreferrer");
      },
    });
    about.node.addEventListener("oj:openerror", linkError);
    scope.append(about.node);
    return about.open(trigger);
  })()
    .catch((error) => {
      if (token === generation)
        toast(error.message, { type: "error", dismissLabel: t("Schließen") });
    })
    .finally(() => {
      if (token === generation) opening = undefined;
    });
  return opening;
}

function linkError() {
  toast(t("Link konnte nicht geöffnet werden."), {
    type: "error",
    dismissLabel: t("Schließen"),
  });
}
function nativeAbout() {
  window.pitcharyDesktop?.takeAboutRequest();
  showAbout();
}
function pageHide(event) {
  if (!event.persisted) disposeAbout();
}
export function disposeAbout() {
  generation++;
  opening = undefined;
  window.removeEventListener("pitchary:about", nativeAbout);
  window.removeEventListener("pagehide", pageHide);
  if (about) {
    about.node.removeEventListener("oj:openerror", linkError);
    about.dispose();
    about.node.remove();
    about = undefined;
  }
  initialized = false;
}
export function initAbout() {
  if (initialized) return;
  initialized = true;
  window.addEventListener("pitchary:about", nativeAbout);
  window.addEventListener("pagehide", pageHide);
  if (window.pitcharyDesktop?.takeAboutRequest()) showAbout();
  return disposeAbout;
}
