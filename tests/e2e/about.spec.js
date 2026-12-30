import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";
import { buildApp } from "../../src/server/app.js";
import { applicationVersion } from "../../src/config/application.js";

const modal = (page) => page.locator(".oj-about-modal");
const trigger = (page) =>
  page.getByRole("button", { name: "Über Pitchary", exact: true });
async function fixture(page, { language = "de", theme = null } = {}) {
  const app = await buildApp({
    databasePath: ":memory:",
    financeOptions: { watchEnabled: false },
  });
  app.appSettings.save({ language });
  app.appSettings.saveAppearance({ theme });
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  await page.goto(origin + "/#/finance-settings");
  await expect(page.locator("#main")).toHaveAttribute("aria-busy", "false");
  return app;
}
async function check(page) {
  const mark = await page.locator(".oj-sidebar-brand > img").boundingBox();
  const wordmark = await page.locator(".oj-sidebar-brand > span").boundingBox();
  expect(mark).toMatchObject({ width: 32, height: 32 });
  expect(mark.y + mark.height / 2).toBeCloseTo(
    wordmark.y + wordmark.height / 2,
    0,
  );
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
}

for (const scheme of ["light", "dark"]) {
  test(`shared About dialog supports focus, closing, live ${scheme} appearance and narrow screens`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    const app = await fixture(page);
    try {
      await trigger(page).focus();
      await page.keyboard.press("Enter");
      await expect(modal(page)).toBeVisible();
      await expect(
        page.getByRole("dialog", { name: "Pitchary", exact: true }),
      ).toBeVisible();
      await expect(modal(page).locator(".oj-about-panel")).toHaveCount(1);
      await expect(
        modal(page).getByRole("heading", { name: "Pitchary", exact: true }),
      ).toBeVisible();
      await expect(modal(page).locator(".oj-about-panel-version")).toHaveText(
        applicationVersion,
      );
      await expect(modal(page)).toContainText("Oliver Jessner");
      await expect(modal(page)).toContainText("MIT");
      await expect(modal(page)).toContainText(
        "Kunden, Angebote und Finanzen lokal verwalten.",
      );
      await expect(page.locator('link[rel="icon"]')).toHaveAttribute(
        "href",
        "/assets/logo.svg",
      );
      for (const logo of [
        page.locator(".oj-sidebar-brand > img"),
        modal(page).locator("img"),
      ]) {
        await expect(logo).toHaveAttribute("src", "/assets/logo.svg");
        await logo.evaluate((image) => image.decode());
      }
      const close = modal(page).getByRole("button", {
        name: "Schließen",
        exact: true,
      });
      await expect(close).toBeFocused();
      await trigger(page).evaluate((node) => node.focus());
      await expect(close).toBeFocused();
      for (let i = 0; i < 10; i++) {
        await page.keyboard.press(i % 2 ? "Shift+Tab" : "Tab");
        expect(
          await modal(page).evaluate(
            (node) =>
              // Native dialog tab order may visit browser chrome (body is then
              // active), but the application's background must remain inert.
              node.contains(document.activeElement) ||
              document.activeElement === document.body,
          ),
        ).toBe(true);
      }
      const initialBackground = await modal(page).evaluate(
        (node) => getComputedStyle(node).backgroundColor,
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-oj-theme",
        scheme,
      );
      expect(
        await modal(page).evaluate((node) =>
          getComputedStyle(node).getPropertyValue("--oj-accent").trim(),
        ),
      ).toBe("#4d8dff");
      await check(page);
      mkdirSync("artifacts/screenshots", { recursive: true });
      await page.screenshot({
        path: `artifacts/screenshots/${testInfo.project.name}-about-${scheme}.png`,
      });
      const other = scheme === "dark" ? "light" : "dark";
      await page.emulateMedia({ colorScheme: other });
      await expect(page.locator("html")).toHaveAttribute(
        "data-oj-theme",
        other,
      );
      expect(
        await modal(page).evaluate(
          (node) => getComputedStyle(node).backgroundColor,
        ),
      ).not.toBe(initialBackground);
      await page.keyboard.press("Escape");
      await expect(modal(page)).not.toBeVisible();
      await expect(trigger(page)).toBeFocused();
      await trigger(page).click();
      // Repeated native requests use the same mounted modal and preserve focus.
      await page.evaluate(() => {
        for (let i = 0; i < 8; i++)
          window.dispatchEvent(new Event("pitchary:about"));
      });
      await expect(modal(page)).toHaveCount(1);
      await modal(page)
        .getByRole("button", { name: "Schließen", exact: true })
        .click();
      await expect(modal(page)).not.toBeVisible();
      await expect(trigger(page)).toBeFocused();
      await page.setViewportSize({ width: 320, height: 740 });
      await expect(page.locator("[data-oj-sidebar-toggle]")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      await trigger(page).click();
      await expect(modal(page)).toBeVisible();
      await check(page);
      await page.screenshot({
        path: `artifacts/screenshots/${testInfo.project.name}-about-${scheme}-mobile.png`,
      });
      await modal(page)
        .getByRole("button", { name: "Schließen", exact: true })
        .click();
      await expect(trigger(page)).toBeFocused();
    } finally {
      await app.close();
    }
  });
}

test("About uses native runtime metadata, coalesces early requests and sends literal links through the app opener", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let pending = true;
    window.pitcharyDesktop = Object.freeze({
      appName: "Native <Pitchary>",
      version: "9.8.7-native",
      takeAboutRequest() {
        const value = pending;
        pending = false;
        return value;
      },
      requestAbout() {
        pending = true;
        window.dispatchEvent(new Event("pitchary:about"));
      },
    });
    window.__opened = [];
    window.open = (...args) => {
      window.__opened.push(args);
      return null;
    };
  });
  const app = await fixture(page, { language: "en", theme: "dark" });
  try {
    await expect(modal(page)).toBeVisible();
    await expect(modal(page)).toHaveAccessibleName("Native <Pitchary>");
    await expect(modal(page).locator(".oj-about-panel-title")).toHaveText(
      "Native <Pitchary>",
    );
    await expect(modal(page).locator(".oj-about-panel-version")).toHaveText(
      "9.8.7-native",
    );
    await expect(modal(page).locator("pitchary")).toHaveCount(0);
    await expect(page.locator(".oj-app-settings-identity")).toContainText(
      "9.8.7-native",
    );
    await page.evaluate(() => {
      for (let i = 0; i < 10; i++) window.pitcharyDesktop.requestAbout();
    });
    await expect(modal(page)).toHaveCount(1);
    const initialUrl = page.url();
    await modal(page)
      .getByRole("button", { name: "Website", exact: true })
      .click();
    await modal(page)
      .getByRole("button", { name: "Source code", exact: true })
      .click();
    expect(await page.evaluate(() => window.__opened)).toEqual([
      ["https://oliverjessner.at", "_blank", "noopener,noreferrer"],
      [
        "https://github.com/oliverjessner/pitchary",
        "_blank",
        "noopener,noreferrer",
      ],
    ]);
    expect(page.url()).toBe(initialUrl);
    await expect(modal(page)).toBeVisible();
    await check(page);
    await page.evaluate(() => {
      window.open = () => {
        throw new Error("OS opener unavailable");
      };
    });
    await modal(page)
      .getByRole("button", { name: "Website", exact: true })
      .click();
    await expect(page.getByRole("alert")).toHaveText(
      "Could not open the link.",
    );
    await page.keyboard.press("Escape");
    await expect(modal(page)).not.toBeVisible();
  } finally {
    await app.close();
  }
});

test("a failed metadata request allows About to be retried without leaving a dialog behind", async ({
  page,
}) => {
  const app = await fixture(page);
  try {
    await page.route("**/api/app-info", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "About unavailable" } }),
      }),
    );
    await trigger(page).click();
    await expect(page.getByRole("alert")).toContainText("About unavailable");
    await expect(modal(page)).toHaveCount(0);
    await page.unroute("**/api/app-info");
    await trigger(page).click();
    await expect(modal(page)).toBeVisible();
    await modal(page)
      .getByRole("button", { name: "Schließen", exact: true })
      .click();
    await expect(trigger(page)).toBeFocused();
  } finally {
    await app.close();
  }
});

for (const size of [
  { width: 320, height: 240 },
  { width: 760, height: 260 },
]) {
  test(`shared About actions remain reachable at ${size.width}x${size.height}`, async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize(size);
    const app = await fixture(page);
    try {
      const toggle = page.locator("[data-oj-sidebar-toggle]");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      if (size.width === 320) await toggle.click();
      await trigger(page).click();
      await expect(modal(page)).toBeVisible();
      await expect(modal(page).getByRole("button")).toHaveText([
        "Website",
        "Quellcode",
        "Schließen",
      ]);
      expect(
        await modal(page).evaluate((node) => {
          const box = node.getBoundingClientRect();
          return (
            box.top >= 0 &&
            box.bottom <= innerHeight &&
            node.scrollHeight > node.clientHeight
          );
        }),
      ).toBe(true);
      await modal(page)
        .getByRole("button", { name: "Website", exact: true })
        .focus();
      // Safari on macOS uses Option-Tab to include native buttons.
      await page.keyboard.press(
        browserName === "webkit" && process.platform === "darwin"
          ? "Alt+Tab"
          : "Tab",
      );
      await expect(
        modal(page).getByRole("button", { name: "Quellcode", exact: true }),
      ).toBeFocused();
      // Safari on macOS uses Option-Tab to include native buttons.
      await page.keyboard.press(
        browserName === "webkit" && process.platform === "darwin"
          ? "Alt+Tab"
          : "Tab",
      );
      await expect(
        modal(page).getByRole("button", { name: "Schließen", exact: true }),
      ).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(modal(page)).not.toBeVisible();
      await expect(trigger(page)).toBeFocused();
      await trigger(page).click();
      await page.keyboard.press("Escape");
      await expect(modal(page)).not.toBeVisible();
      await expect(trigger(page)).toBeFocused();
    } finally {
      await app.close();
    }
  });
}

test("About disposal removes the library node and native listener, restores focus and permits reinitialization", async ({
  page,
}) => {
  const app = await fixture(page);
  try {
    await trigger(page).click();
    await expect(modal(page)).toBeVisible();
    await page.evaluate(async () =>
      (await import("/js/about.js")).disposeAbout(),
    );
    await expect(modal(page)).toHaveCount(0);
    await expect(trigger(page)).toBeFocused();
    await page.evaluate(() =>
      window.dispatchEvent(new Event("pitchary:about")),
    );
    await expect(modal(page)).toHaveCount(0);
    await page.evaluate(async () => (await import("/js/about.js")).initAbout());
    await page.evaluate(() =>
      window.dispatchEvent(new Event("pitchary:about")),
    );
    await expect(modal(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger(page)).toBeFocused();
  } finally {
    await app.close();
  }
});
