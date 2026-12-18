import { resizeBeforeNavigation } from "./viewport.js";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";

test("navigation omits Analytics in both languages and old links open the working dashboard", async ({
  page,
}, testInfo) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let language = "de";
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { language } }),
  );
  await page.addInitScript(() =>
    localStorage.setItem(
      "pitchary.analytics.filters",
      JSON.stringify({ customer_id: "old-customer", pitch_channel: "phone" }),
    ),
  );
  for (const [current, labels] of [
    [
      "de",
      [
        "Dashboard",
        "Kunden",
        "Dienstleistungen",
        "Pipeline",
        "Rechnungen",
        "Auswertung",
        "MCP-Aktivitäten",
        "Einstellungen",
      ],
    ],
    [
      "en",
      [
        "Dashboard",
        "Customers",
        "Services",
        "Pipeline",
        "Invoices",
        "Reports",
        "MCP activities",
        "Settings",
      ],
    ],
  ]) {
    language = current;
    for (const width of [1440, 320]) {
      await resizeBeforeNavigation(page, { width, height: 900 });
      await page.goto(
        `/?navigation=${language}-${width}#/analytics?customer_id=old-customer`,
      );
      await expect(page).toHaveURL(/#\/dashboard$/);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Dashboard",
      );
      await expect(page.locator("#main")).toHaveAttribute("aria-busy", "false");
      const nav = page.locator(".oj-sidebar");
      await expect(nav.locator("a.oj-nav-link")).toHaveText(labels);
      await expect(
        nav.getByRole("link", { name: "Analytics", exact: true }),
      ).toHaveCount(0);
      await expect(nav.locator('a[aria-current="page"]')).toHaveText(
        "Dashboard",
      );
      await expect(
        page.locator(".dashboard-metrics .oj-metric-card"),
      ).toHaveCount(4);
      await expect(page.locator(".performance-panel")).toHaveCount(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      ).toBe(true);
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
            .analyze()
        ).violations,
      ).toEqual([]);
      mkdirSync("artifacts/screenshots", { recursive: true });
      await page.screenshot({
        path: `artifacts/screenshots/${testInfo.project.name}-${language}-${width}-navigation.png`,
        fullPage: true,
      });
    }
  }
  expect(errors).toEqual([]);
});

test("the sidebar keeps its route, focus and compact preference across renders", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/pipeline");
  const sidebar = page.locator("[data-oj-sidebar]");
  const toggle = sidebar.locator("[data-oj-sidebar-toggle]");
  const content = page.locator(".app-content");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(sidebar.locator('[aria-current="page"]')).toHaveAttribute(
    "href",
    "#/pipeline",
  );
  await expect(sidebar.getByText("Lokal auf deinem Rechner")).toBeVisible();
  const expanded = (await content.boundingBox()).width;
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toHaveAccessibleName("Leiste ausklappen");
  expect((await content.boundingBox()).width).toBeGreaterThan(expanded);
  expect(
    await page.evaluate(() =>
      localStorage.getItem("pitchary.sidebar.collapsed"),
    ),
  ).toBe("true");
  const invoices = sidebar.locator('a[href="#/invoices"]');
  await invoices.focus();
  const tooltip = page.getByRole("tooltip").filter({ hasText: "Rechnungen" });
  await expect(tooltip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tooltip).toBeHidden();
  await invoices.press("Enter");
  await expect(invoices).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(invoices).toHaveAttribute("aria-current", "page");
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const mode of ["collapsed", "expanded"]) {
      if (
        ((await toggle.getAttribute("aria-expanded")) === "true") !==
        (mode === "expanded")
      )
        await toggle.click();
      await page.mouse.move(0, 0);
      await page.keyboard.press("Escape");
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: `artifacts/screenshots/${testInfo.project.name}-invoices-${scheme}-${mode}.png`,
        animations: "disabled",
      });
    }
  }
  await sidebar.locator(".oj-sidebar-footer a").click();
  await expect(sidebar.locator('[aria-current="page"]')).toHaveAttribute(
    "href",
    "#/finance-settings",
  );
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
});

test("a narrow window restores either choice across reloads", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto("/#/pipeline");
  const toggle = page.locator("[data-oj-sidebar-toggle]");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  for (const expanded of ["false", "true"]) {
    await toggle.click();
    await page.reload();
    await expect(toggle).toHaveAttribute("aria-expanded", expanded);
    await expect(page.locator(".pipeline-board")).toBeVisible();
  }
});

test("sidebar finishes its width transition without moving the page or changing the route", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/#/customers");
  await expect(page.locator("#main")).toHaveAttribute("aria-busy", "false");
  const sidebar = page.locator("[data-oj-sidebar]");
  const toggle = sidebar.locator("[data-oj-sidebar-toggle]");
  const initial = await sidebar.boundingBox();
  for (const expanded of ["false", "true"]) {
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", expanded);
    await sidebar.evaluate((node) =>
      Promise.all(
        node
          .getAnimations({ subtree: true })
          .map((animation) => animation.finished),
      ),
    );
    const bounds = await sidebar.boundingBox();
    if (expanded === "true") expect(bounds.width).toBeCloseTo(initial.width);
    else expect(bounds.width).toBeLessThan(initial.width);
    expect((await page.locator(".app-content").boundingBox()).x).toBeCloseTo(
      bounds.width,
    );
    await expect(page).toHaveURL(/#\/customers$/);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});
