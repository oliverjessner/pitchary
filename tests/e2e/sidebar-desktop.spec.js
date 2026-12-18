import { expect, test } from "@playwright/test";

test("desktop sidebar preference follows the webview across loopback ports", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.pitcharyDesktop = { takeAboutRequest: () => false };
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const toggle = page.locator("[data-oj-sidebar-toggle]");
  const first = "http://127.0.0.1:3217";
  const second = "http://127.0.0.1:3218";
  await page.goto(first + "/#/customers");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await page.goto(second + "/#/invoice-editor");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".invoice-editor")).toBeVisible();
  await expect(
    page.locator('.oj-sidebar [aria-current="page"]'),
  ).toHaveAttribute("href", "#/invoices");

  for (const width of [1440, 1000, 800]) {
    await page.setViewportSize({ width, height: 720 });
    for (const expanded of ["false", "true"]) {
      await expect(toggle).toHaveAttribute("aria-expanded", expanded);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      ).toBe(true);
      await toggle.click();
    }
  }
  await toggle.click();
  await page.goto(first + "/#/pipeline");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".pipeline-board")).toBeVisible();
});
