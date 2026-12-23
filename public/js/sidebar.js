import { initSidebars } from "../vendor/oli-designsystem/index.js";

// Restore the sidebar before the language request and route rendering.
export const sidebar = document.querySelector("[data-oj-sidebar]");
const key = sidebar.dataset.ojSidebarStorageKey;

// The desktop backend picks a new loopback port per launch. Cookies follow
// the webview across ports, while browser localStorage is origin-specific.
if (window.pitcharyDesktop) {
  sidebar.dataset.ojCollapsed = String(
    document.cookie.split("; ").includes(key + "=true"),
  );
  sidebar.addEventListener("oj:sidebarchange", ({ detail }) => {
    document.cookie = `${key}=${detail.collapsed}; Max-Age=31536000; Path=/; SameSite=Strict`;
  });
}
const dispose = initSidebars(
  sidebar,
  window.pitcharyDesktop ? { storageKey: null } : {},
);

// The pointer can stay over the link while the next view opens underneath its tooltip.
function dismissLinkTooltip(event) {
  if (!event.target.closest("a[href]")) return;
  for (const tooltip of sidebar.querySelectorAll(
    '[role="tooltip"]:not([hidden])',
  ))
    tooltip.hidden = true;
}
sidebar.addEventListener("click", dismissLinkTooltip);

export function cleanupSidebar() {
  sidebar.removeEventListener("click", dismissLinkTooltip);
  dispose();
}
