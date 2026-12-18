import { expect } from "@playwright/test";

// A navigation can discard the pending media query event in the old page.
// Let the running app persist its responsive state before starting a new page.
export async function resizeBeforeNavigation(page, viewport) {
  const crossesBreakpoint =
    page.url() !== "about:blank" &&
    page.viewportSize().width > 560 &&
    viewport.width <= 560;
  await page.setViewportSize(viewport);
  if (crossesBreakpoint)
    await expect(page.locator("[data-oj-sidebar-toggle]")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
}
