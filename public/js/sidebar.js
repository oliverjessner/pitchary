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
export const cleanupSidebar = initSidebars(
  sidebar,
  window.pitcharyDesktop ? { storageKey: null } : {},
);
