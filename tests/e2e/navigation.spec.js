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
        "Personen",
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
        "People",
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
      await page.setViewportSize({ width, height: 900 });
      await page.goto(
        `/?navigation=${language}-${width}#/analytics?customer_id=old-customer`,
      );
      await expect(page).toHaveURL(/#\/dashboard$/);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Dashboard",
      );
      await expect(page.locator("#main")).toHaveAttribute("aria-busy", "false");
      const nav = page.locator(".oj-sidebar-nav");
      await expect(nav.getByRole("link")).toHaveText(labels);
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
