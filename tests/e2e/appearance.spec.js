import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { buildApp } from "../../src/server/app.js";
import { createScreenshotApp } from "../../scripts/screenshot-demo.js";

// Exercise the real sidebar transition before auditing the final contrast.
test.use({ reducedMotion: "no-preference" });

const theme = (page) => page.locator("html");
const choice = (page, name) => page.getByRole("radio", { name, exact: true });
const selectTheme = (page, name) =>
  page
    .getByRole("radiogroup", { name: "Darstellung" })
    .getByText(name, { exact: true })
    .click();
async function ready(page) {
  await expect(page.locator("#main")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(
    /nicht geladen|nicht gefunden/,
  );
}
async function check(page) {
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
async function screenshot(page, name, testInfo) {
  mkdirSync("artifacts/screenshots", { recursive: true });
  await page.screenshot({
    path: `artifacts/screenshots/${testInfo.project.name}-${name}.png`,
    fullPage: true,
  });
}
async function fixture(selected = null) {
  const app = await createScreenshotApp();
  app.appSettings.saveAppearance({ theme: selected });
  return { app, origin: await app.listen({ host: "127.0.0.1", port: 0 }) };
}

test("shared appearance controls follow the system and persist keyboard choices", async ({
  page,
}) => {
  const { app, origin } = await fixture();
  try {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(origin + "/#/finance-settings");
    await ready(page);
    await expect(
      page.getByRole("heading", { name: "Darstellung", exact: true }),
    ).toBeVisible();
    await expect(choice(page, "System")).toBeChecked();
    await page.emulateMedia({ colorScheme: "light" });
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "light");
    await expect(choice(page, "System")).toBeChecked();
    await choice(page, "Dunkel").focus();
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/settings/appearance") &&
        response.request().method() === "PATCH",
    );
    await page.keyboard.press("Space");
    expect((await saved).ok()).toBe(true);
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "dark");
    await expect(choice(page, "Dunkel")).toBeFocused();
    await page.reload();
    await ready(page);
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "dark");
    expect(app.appSettings.appearance().theme).toBe("dark");
    await selectTheme(page, "System");
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "light");
    await expect.poll(() => app.appSettings.appearance().theme).toBe(null);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "dark");
    await check(page);
  } finally {
    await app.close();
  }
});

test("choosing the current system color still saves the override and returning to System removes it", async ({
  page,
}) => {
  const { app, origin } = await fixture();
  try {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(origin + "/#/finance-settings");
    await ready(page);
    await expect(choice(page, "System")).toBeChecked();
    await selectTheme(page, "Hell");
    await expect.poll(() => app.appSettings.appearance().theme).toBe("light");
    expect(await page.evaluate(() => localStorage.getItem("oj-theme"))).toBe(
      "light",
    );
    await page.reload();
    await ready(page);
    await expect(choice(page, "Hell")).toBeChecked();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "light");
    await page.emulateMedia({ colorScheme: "light" });
    await selectTheme(page, "System");
    await expect.poll(() => app.appSettings.appearance().theme).toBe(null);
    expect(
      await page.evaluate(() => localStorage.getItem("oj-theme")),
    ).toBeNull();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "dark");
    await expect(choice(page, "System")).toBeChecked();
  } finally {
    await app.close();
  }
});

test("shared language events use SQLite, allow retry and keep the theme and unrelated keys intact", async ({
  page,
}) => {
  const { app, origin } = await fixture("dark");
  try {
    await page.goto(origin + "/#/dashboard");
    await ready(page);
    await page.evaluate(() => {
      localStorage.setItem("oj-language", "en");
      document.addEventListener("oj:languagechange", (event) => {
        window.lastLanguage = event.detail.language;
      });
    });
    await page.goto(origin + "/#/finance-settings");
    await ready(page);
    await expect(choice(page, "Deutsch")).toBeChecked();
    await expect(choice(page, "Dunkel")).toBeChecked();
    const requests = [];
    await page.route("**/api/settings", (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      requests.push(route.request().postDataJSON());
      if (requests.length === 1)
        return route.fulfill({
          status: 503,
          json: { error: { message: "Unavailable" } },
        });
      return route.continue();
    });
    await page
      .locator(".oj-app-settings")
      .getByText("English", { exact: true })
      .click();
    await expect(page.getByRole("status")).toHaveText(
      "Sprache konnte nicht gespeichert werden.",
    );
    expect(await page.evaluate(() => window.lastLanguage)).toBe("en");
    expect(app.appSettings.get().language).toBe("de");
    await page.getByRole("button", { name: "Erneut speichern" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(
      page.getByRole("navigation", { name: "Main navigation" }),
    ).toBeVisible();
    await expect(choice(page, "English")).toBeChecked();
    await expect(choice(page, "Dark")).toBeChecked();
    expect(requests).toEqual([{ language: "en" }, { language: "en" }]);
    expect(app.appSettings.appearance().theme).toBe("dark");
    await page
      .locator(".oj-app-settings")
      .getByText("Deutsch", { exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
    await expect(choice(page, "Deutsch")).toBeChecked();
    expect(await page.evaluate(() => localStorage.getItem("oj-language"))).toBe(
      "en",
    );
    expect(app.appSettings.get().language).toBe("de");
  } finally {
    await app.close();
  }
});

test("leaving Settings releases shared controls without stopping the app theme", async ({
  page,
}) => {
  const { app, origin } = await fixture();
  try {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(origin + "/#/finance-settings");
    await ready(page);
    await page.evaluate(() => {
      window.previousSettings = document.querySelector(".oj-app-settings");
      location.hash = "#/dashboard";
    });
    await expect(page.locator(".oj-app-settings")).toHaveCount(0);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "dark");
    await page.evaluate(() => {
      const old = window.previousSettings;
      old
        .querySelector('input[value="light"]')
        .dispatchEvent(new Event("change", { bubbles: true }));
      old.querySelector("button").click();
      location.hash = "#/finance-settings";
    });
    await expect(page.locator(".oj-app-settings")).toHaveCount(1);
    await expect(choice(page, "System")).toBeChecked();
    await expect(page.locator(".oj-about-modal")).toHaveCount(0);
    expect(app.appSettings.appearance().theme).toBeNull();
    await selectTheme(page, "Hell");
    await expect.poll(() => app.appSettings.appearance().theme).toBe("light");
  } finally {
    await app.close();
  }
});

test("saved theme is applied before styles and restored after a real restart on a different origin", async ({
  page,
}) => {
  const folder = mkdtempSync(path.join(tmpdir(), "pitchary-theme-restart-"));
  const databasePath = path.join(folder, "app.sqlite");
  let app = await buildApp({ databasePath });
  let blocker;
  const gate = Promise.withResolvers();
  try {
    const first = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(first + "/#/finance-settings");
    await ready(page);
    await selectTheme(page, "Hell");
    await expect.poll(() => app.appSettings.appearance().theme).toBe("light");
    const oldPort = Number(new URL(first).port);
    await app.close();
    blocker = net.createServer((socket) => socket.destroy());
    await new Promise((resolve) =>
      blocker.listen(oldPort, "127.0.0.1", resolve),
    );
    app = await buildApp({ databasePath });
    const second = await app.listen({ host: "127.0.0.1", port: 0 });
    expect(second).not.toBe(first);
    await page.addInitScript(() => {
      window.__firstThemeFrame = null;
      window.__initialThemeStorage = localStorage.getItem("oj-theme");
      function record() {
        const root = document.documentElement;
        if (root && getComputedStyle(root).getPropertyValue("--oj-bg").trim())
          window.__firstThemeFrame ??= root.getAttribute("data-oj-theme");
        else requestAnimationFrame(record);
      }
      requestAnimationFrame(record);
    });
    await page.route("**/js/app.js", async (route) => {
      await gate.promise;
      await route.continue();
    });
    await page.goto(second + "/#/finance-settings", { waitUntil: "commit" });
    // WebKit can defer animation frames while the entry module is held.
    // Inspect the fully styled root independently before releasing that module.
    await page.waitForFunction(
      () =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--oj-bg")
          .trim() !== "",
      undefined,
      { polling: 50 },
    );
    expect(await page.evaluate(() => window.__initialThemeStorage)).toBe(null);
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "light");
    gate.resolve();
    await ready(page);
    await page.waitForFunction(() => window.__firstThemeFrame !== null);
    expect(await page.evaluate(() => window.__firstThemeFrame)).toBe("light");
    await expect(choice(page, "Hell")).toBeChecked();
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "light");
  } finally {
    gate.resolve();
    await app.close();
    await new Promise((resolve) =>
      blocker ? blocker.close(resolve) : resolve(),
    );
    rmSync(folder, { recursive: true, force: true });
  }
});

test("themes remain usable with blocked browser storage and failed saves can be retried", async ({
  page,
}) => {
  const { app, origin } = await fixture("dark");
  try {
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript(() =>
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("Storage blocked", "SecurityError");
        },
      }),
    );
    await page.goto(origin + "/#/finance-settings");
    await ready(page);
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "dark");
    let fail = true;
    await page.route("**/api/settings/appearance", (route) =>
      fail
        ? route.fulfill({
            status: 503,
            json: { error: { message: "Unavailable" } },
          })
        : route.continue(),
    );
    await selectTheme(page, "Hell");
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "light");
    await expect(page.getByRole("status")).toHaveText(
      "Design konnte nicht gespeichert werden.",
    );
    fail = false;
    await page
      .getByRole("button", { name: "Erneut speichern", exact: true })
      .click();
    await expect.poll(() => app.appSettings.appearance().theme).toBe("light");
    await page.reload();
    await ready(page);
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "light");
    await selectTheme(page, "System");
    await expect.poll(() => app.appSettings.appearance().theme).toBe(null);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(theme(page)).toHaveAttribute("data-oj-theme", "dark");
  } finally {
    await app.close();
  }
});

for (const selected of ["light", "dark"]) {
  test(`all views and representative forms use the ${selected} semantic theme`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(180000);
    const { app, origin } = await fixture(selected);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      const customer = app.crm.listEntities("customers")[0];
      const person = app.crm.listEntities("employees")[0];
      const service = app.crm.listEntities("services")[0];
      const offer = app.crm.repo.relationships()[0];
      const invoice = app.finance.list()[0];
      const routes = [
        "dashboard",
        "customers",
        "customers/" + customer.id,
        "customers/tags",
        "employees",
        "employees/" + person.id,
        "services",
        "services/" + service.id,
        "services/tags",
        "pipeline",
        "relationships/" + offer.id,
        "activities",
        "invoices",
        "invoices/" + invoice.id,
        "invoice-editor?customer_id=" + customer.id,
        "finance-customers",
        "finance-settings",
      ];
      for (const route of routes) {
        await page.goto(origin + "/#/" + route);
        await ready(page);
        await expect(theme(page)).toHaveAttribute("data-oj-theme", selected);
        expect(
          await page.evaluate(() =>
            getComputedStyle(document.documentElement)
              .getPropertyValue("--oj-accent")
              .trim(),
          ),
        ).toBe("#4d8dff");
        await check(page);
        if (route === "dashboard" || route === "finance-settings")
          await screenshot(page, `${selected}-${route}`, testInfo);
      }
      for (const tab of ["company", "creation", "outgoing"]) {
        await page.locator("#settings-tab-" + tab).click();
        await check(page);
      }
      for (const [route, name] of [
        ["customers", "Kunde anlegen"],
        ["services", "Dienstleistung anlegen"],
        ["employees/" + person.id, "Bearbeiten"],
        ["invoices", "PDF importieren"],
        ["relationships/" + offer.id, "Aktivität hinzufügen"],
        ["relationships/" + offer.id, "Preis ändern"],
      ]) {
        await page.goto(origin + "/#/" + route);
        await ready(page);
        await page
          .locator("#main")
          .getByRole("button", { name, exact: true })
          .click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await check(page);
        await screenshot(
          page,
          `${selected}-dialog-${route.split("/")[0]}-${name === "Preis ändern" ? "price" : "form"}`,
          testInfo,
        );
        await dialog
          .getByRole("button", { name: "Abbrechen", exact: true })
          .click();
        await expect(dialog).toHaveCount(0);
      }
      await page.goto(origin + "/#/finance-settings");
      await ready(page);
      await page.setViewportSize({ width: 320, height: 1000 });
      // Measure contrast after the library has finished fading out labels.
      await expect(page.locator("[data-oj-sidebar-toggle]")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      await expect(page.locator(".oj-sidebar-brand > span")).toHaveCSS(
        "opacity",
        "0",
      );
      await check(page);
      await screenshot(page, `${selected}-appearance-320`, testInfo);
      expect(errors).toEqual([]);
    } finally {
      await app.close();
    }
  });
}
