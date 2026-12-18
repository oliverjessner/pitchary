import { resizeBeforeNavigation } from "./viewport.js";
import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";
test("offer dialog reviews each customer, aligns prices and keeps actions visible on narrow screens", async ({
  page,
  request,
}, testInfo) => {
  const origin = "http://127.0.0.1:3218";
  // Other specs add customers to this server. Keep keyboard order and the
  // selected/total count tied to the same three seeded customer records.
  const customers = (
    await (await request.get(origin + "/api/customers")).json()
  ).filter((row) =>
    ["Atlas Digital", "Morgenwerk", "Studio Nord"].includes(row.name),
  );
  expect(customers).toHaveLength(3);
  await page.route("**/api/customers", (route) =>
    route.fulfill({ json: customers }),
  );
  const services = await (await request.get(origin + "/api/services")).json();
  const service = services.find((s) => s.name === "Technischer Audit");
  const rows = await (
    await request.get(origin + "/api/customer-services")
  ).json();
  mkdirSync("artifacts/screenshots", { recursive: true });
  for (const [width, height] of [
    [1440, 1000],
    [737, 705],
    [390, 844],
  ]) {
    await resizeBeforeNavigation(page, { width, height });
    await page.goto(origin + "/#/services/" + service.id);
    const opener = page.getByRole("button", {
      name: "Angebot anlegen",
      exact: true,
    });
    await opener.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(service.name, { exact: true })).toBeVisible();
    await expect(dialog.locator('select[name="service_id"]')).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Angebote anlegen", exact: true }),
    ).toBeDisabled();
    const trigger = dialog.locator(".oj-multiselect-trigger");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog.getByLabel("Kunden suchen")).toBeFocused();
    const panel = dialog.locator(".oj-multiselect-panel");
    await expect(panel).toBeInViewport({ ratio: 0.99 });
    await panel.screenshot({
      path: `artifacts/screenshots/${testInfo.project.name}-${width}-offer-customers.png`,
    });
    await page.keyboard.press("ArrowDown");
    const atlas = dialog.getByRole("checkbox", { name: "Atlas Digital" });
    await expect(atlas).toBeFocused();
    await page.keyboard.press("Space");
    await expect(atlas).toBeChecked();
    await page.keyboard.press("Space");
    await expect(atlas).not.toBeChecked();
    await dialog.getByLabel("Studio Nord").check();
    await dialog.getByLabel("Morgenwerk").check();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(trigger).toContainText("2 von 3 ausgewählt");
    await expect(
      dialog.getByLabel("Ansprechpartner", { exact: true }),
    ).toBeDisabled();
    await dialog.getByLabel("Angebotspreis", { exact: true }).fill("400");
    await dialog.getByLabel("Währung", { exact: true }).focus();
    await dialog.getByLabel("Währung", { exact: true }).selectOption("GBP");
    await expect(
      dialog.getByLabel("Angebotspreis", { exact: true }),
    ).toHaveValue("400,00");
    await dialog
      .getByLabel("Abrechnung", { exact: true })
      .selectOption("monthly");
    await expect(dialog.getByRole("status")).toContainText(
      "2 eigenständige Angebote",
    );
    await expect(dialog.getByRole("status")).toContainText("400,00");
    await expect(dialog.getByRole("status")).toContainText("pro Kunde");
    await expect(dialog.getByRole("status")).toContainText("Monatlich");
    await dialog.getByLabel("Währung", { exact: true }).selectOption("EUR");
    await dialog
      .getByLabel("Abrechnung", { exact: true })
      .selectOption("one_time");
    const save = dialog.getByRole("button", {
      name: "2 Angebote anlegen",
      exact: true,
    });
    await expect(save).toBeEnabled();
    const bounds = await save.boundingBox();
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(height);
    const price = await dialog
        .getByLabel("Angebotspreis", { exact: true })
        .boundingBox(),
      currency = await dialog
        .getByLabel("Währung", { exact: true })
        .boundingBox();
    expect(Math.abs(price.y - currency.y)).toBeLessThan(2);
    expect(Math.abs(price.height - currency.height)).toBeLessThan(2);
    expect(
      await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(result.violations).toEqual([]);
    await dialog.screenshot({
      path: `artifacts/screenshots/${testInfo.project.name}-${width}-batch-offer-dialog.png`,
    });
    await trigger.click();
    await dialog
      .getByRole("button", { name: "Auswahl aufheben", exact: true })
      .click();
    await expect(
      dialog.getByRole("button", { name: "Angebote anlegen", exact: true }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
  await page
    .getByRole("button", { name: "Angebot anlegen", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  const contact = dialog.getByLabel("Ansprechpartner", { exact: true });
  const trigger = dialog.locator(".oj-multiselect-trigger");
  await expect(contact).toBeDisabled();
  await trigger.click();
  const search = dialog.getByLabel("Kunden suchen");
  await search.fill("studio-nord.example");
  await dialog.getByLabel("Studio Nord").check();
  await page.keyboard.press("Escape");
  await contact.selectOption({ label: "Anna Berger" });
  await trigger.click();
  await search.fill("");
  await dialog.getByLabel("Morgenwerk").check();
  await expect(contact).toBeDisabled();
  await expect(contact).toHaveValue("");
  await dialog.getByLabel("Studio Nord").uncheck();
  await page.keyboard.press("Escape");
  await expect(contact).toBeEnabled();
  await expect(contact).toHaveValue("");
  await expect(contact.locator("option")).toHaveText([
    "Kein Ansprechpartner",
    "Leon Weber",
  ]);
  await dialog.getByLabel("Angebotspreis", { exact: true }).fill("0");
  await expect(
    dialog.getByRole("button", { name: "1 Angebot anlegen", exact: true }),
  ).toBeEnabled();
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  await dialog.screenshot({
    path: `artifacts/screenshots/${testInfo.project.name}-390-single-offer-dialog.png`,
  });
  await page.keyboard.press("Escape");
  expect(
    (await (await request.get(origin + "/api/customer-services")).json())
      .length,
  ).toBe(rows.length);
});
test("the pipeline creates one offer per selected customer for the chosen service", async ({
  page,
  request,
}) => {
  const prefix = "Pipeline " + randomUUID();
  const create = async (type, name) => {
    const response = await request.post("/api/" + type, { data: { name } });
    expect(response.status()).toBe(201);
    return response.json();
  };
  const service = await create("services", prefix);
  const first = await create("customers", prefix + " A");
  const second = await create("customers", prefix + " B");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/pipeline");
  await page.locator("[data-oj-sidebar-toggle]").click();
  await page.getByRole("button", { name: "Neues Angebot" }).click();
  const dialog = page.getByRole("dialog", { name: "Neues Angebot" });
  await dialog.locator(".oj-multiselect-trigger").click();
  await dialog.getByLabel("Kunden suchen").fill(prefix);
  await dialog.getByRole("button", { name: "Treffer auswählen" }).click();
  await page.keyboard.press("Escape");
  await expect(
    dialog.getByLabel("Ansprechpartner", { exact: true }),
  ).toBeDisabled();
  await dialog.getByLabel("Angebotspreis", { exact: true }).fill("42,50");
  const save = dialog.getByRole("button", { name: "2 Angebote anlegen" });
  await expect(save).toBeDisabled();
  await dialog
    .getByLabel("Dienstleistung", { exact: true })
    .selectOption(service.id);
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.locator(".offer-card").filter({ hasText: prefix }),
  ).toHaveCount(2);
  const rows = await (await request.get("/api/customer-services")).json();
  const created = rows.filter((row) => row.service_id === service.id);
  expect(created).toHaveLength(2);
  expect(new Set(created.map((row) => row.customer_id))).toEqual(
    new Set([first.id, second.id]),
  );
  for (const row of created)
    expect(row).toMatchObject({
      current_offered_price_minor: 4250,
      primary_employee_id: null,
      status: "open",
    });
});

test("search keeps hidden selections, bulk actions work and invalid prices cannot be submitted", async ({
  page,
  request,
}, testInfo) => {
  // All browser specs share the API fixture; search terms must not match other specs.
  const prefix = `Angebotsauswahl ${testInfo.project.name} ${randomUUID()}`;
  const ids = [];
  for (const suffix of ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"]) {
    const response = await request.post("/api/customers", {
      data: { name: prefix + " " + suffix },
    });
    expect(response.ok()).toBe(true);
    ids.push((await response.json()).id);
  }
  const service = (await (await request.get("/api/services")).json()).find(
    (s) => s.name === "Technischer Audit",
  );
  const before = await (await request.get("/api/customer-services")).json();
  await page.goto("/#/services/" + service.id);
  await page
    .getByRole("button", { name: "Angebot anlegen", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.locator(".oj-multiselect-trigger").click();
  await expect(dialog.getByLabel("Kunden suchen")).toBeFocused();
  await dialog.getByLabel("Kunden suchen").fill(prefix + " Alpha");
  await dialog.getByLabel(prefix + " Alpha", { exact: true }).check();
  await dialog.getByLabel("Kunden suchen").fill(prefix + " Beta");
  await expect(
    dialog.getByRole("checkbox", { name: prefix + " Beta", exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole("checkbox")).toHaveCount(1);
  await dialog
    .getByRole("button", { name: "Treffer auswählen", exact: true })
    .click();
  await expect(dialog.getByRole("status")).toContainText(
    "2 eigenständige Angebote",
  );
  await expect(
    dialog.locator('input[name="customer_ids"]:checked'),
  ).toHaveCount(2);
  await dialog.getByLabel("Kunden suchen").fill("Kein Treffer");
  await expect(
    dialog.getByText("Keine passenden Kunden.", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Treffer auswählen", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await dialog.getByLabel("Angebotspreis", { exact: true }).fill("12,345");
  await dialog.getByLabel("Abrechnung", { exact: true }).focus();
  await expect(
    dialog.getByRole("button", { name: "2 Angebote anlegen", exact: true }),
  ).toBeDisabled();
  await expect(
    dialog.getByText(
      "Preis mit maximal zwei Nachkommastellen eingeben, z. B. 1200,50.",
      { exact: true },
    ),
  ).toBeVisible();
  await dialog.getByLabel("Angebotspreis", { exact: true }).fill("1450,75");
  await dialog
    .getByLabel("Abrechnung", { exact: true })
    .selectOption("monthly");
  await dialog
    .getByRole("button", { name: "2 Angebote anlegen", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  const after = await (await request.get("/api/customer-services")).json();
  expect(after.length).toBe(before.length + 2);
  const created = after.filter((r) => ids.slice(0, 2).includes(r.customer_id));
  expect(created).toHaveLength(2);
  expect(new Set(created.map((r) => r.customer_id))).toEqual(
    new Set(ids.slice(0, 2)),
  );
  expect(created.every((r) => r.primary_employee_id === null)).toBe(true);
  expect(
    created.every(
      (r) =>
        r.current_offered_price_minor === 145075 &&
        r.billing_type === "monthly",
    ),
  ).toBe(true);
  expect(new Set(created.map((r) => r.id)).size).toBe(2);
});
test("one-customer dialog stays compact with an explicit offer count", async ({
  page,
  request,
}, testInfo) => {
  const origin = "http://127.0.0.1:3218";
  const customer = (
    await (await request.get(origin + "/api/customers")).json()
  ).find((c) => c.name === "Atlas Digital");
  const service = (
    await (await request.get(origin + "/api/services")).json()
  ).find((s) => s.name === "Technischer Audit");
  // Limit the read-only fixture collection to one real fixture record; never write customer data.
  await page.route("**/api/customers", (route) =>
    route.fulfill({ json: [customer] }),
  );
  for (const [width, height] of [
    [737, 705],
    [390, 844],
  ]) {
    await resizeBeforeNavigation(page, { width, height });
    await page.goto(origin + "/#/services/" + service.id);
    await page
      .getByRole("button", { name: "Angebot anlegen", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.locator(".oj-multiselect-trigger").click();
    await expect(dialog.getByRole("checkbox")).toHaveCount(1);
    await expect(
      dialog.getByRole("button", { name: "Alle auswählen", exact: true }),
    ).toHaveCount(0);
    await dialog.getByLabel(customer.name).check();
    await page.keyboard.press("Escape");
    await dialog.getByLabel("Angebotspreis", { exact: true }).fill("400");
    await dialog.getByLabel("Währung", { exact: true }).focus();
    await expect(
      dialog.getByRole("button", { name: "1 Angebot anlegen", exact: true }),
    ).toBeEnabled();
    await expect(dialog.getByRole("status")).toContainText(
      "1 eigenständiges Angebot",
    );
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(results.violations).toEqual([]);
    await dialog.screenshot({
      path: `artifacts/screenshots/${testInfo.project.name}-${width}-one-customer-offer-dialog.png`,
    });
    await page.keyboard.press("Escape");
  }
});

test("English customer picker enforces the batch limit and supports correcting the selection", async ({
  page,
  request,
}) => {
  const service = (await (await request.get("/api/services")).json()).find(
    (s) => s.name === "Technischer Audit",
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { language: "en" } }),
  );
  await page.route("**/api/customers", (route) =>
    route.fulfill({
      json: Array.from({ length: 101 }, (_, index) => ({
        id: randomUUID(),
        name: "Customer " + index,
      })),
    }),
  );
  await page.goto("/#/services/" + service.id);
  await page.locator("[data-oj-sidebar-toggle]").click();
  await page.getByRole("button", { name: "Create offer", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Offer price", { exact: true }).fill("75.50");
  const trigger = dialog.locator(".oj-multiselect-trigger");
  await trigger.click();
  const search = dialog.getByLabel("Search customers");
  await expect(search).toBeFocused();
  await dialog.getByRole("button", { name: "Select all", exact: true }).click();
  await expect(search).toBeFocused();
  await expect(trigger).toContainText("101 of 101 selected");
  await expect(dialog.getByRole("status")).toContainText(
    "A maximum of 100 customers per batch.",
  );
  await expect(
    dialog.getByRole("button", { name: "Create 101 offers" }),
  ).toBeDisabled();
  await search.fill("Customer 100");
  await dialog.getByRole("checkbox", { name: "Customer 100" }).uncheck();
  await page.keyboard.press("Escape");
  await expect(
    dialog.getByRole("button", { name: "Create 100 offers" }),
  ).toBeEnabled();
  await expect(dialog.getByLabel("Contact", { exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});
