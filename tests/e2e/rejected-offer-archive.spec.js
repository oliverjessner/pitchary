import { test, expect } from "@playwright/test";

test("rejected pipeline cards can be archived, cancelled and restored with history intact", async ({
  page,
  request,
}, testInfo) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const create = async (resource, data) => {
    const response = await request.post("/api/" + resource, { data });
    expect(response.status()).toBe(201);
    return response.json();
  };
  const customer = await create("customers", {
    name: "Rejected archive " + testInfo.project.name,
  });
  const service = await create("services", {
    name: "Archive service " + testInfo.project.name,
  });
  const offer = await create("customer-services", {
    customer_id: customer.id,
    service_id: service.id,
    current_offered_price_minor: 10000,
  });
  expect(
    (
      await request.post(`/api/customer-services/${offer.id}/status`, {
        data: { status: "pitched" },
      })
    ).ok(),
  ).toBe(true);
  await page.goto("/#/pipeline");
  await page.getByLabel("Suchen", { exact: true }).fill(customer.name);
  const card = page
    .locator(".offer-card")
    .filter({ has: page.locator(`a[href="#/relationships/${offer.id}"]`) });
  await expect(card).toBeVisible();
  await expect(
    card.getByRole("button", { name: "Archivieren", exact: true }),
  ).toHaveCount(0);
  await card.getByRole("button", { name: "Ablehnen", exact: true }).click();
  await page.getByLabel("Absagegrund", { exact: true }).selectOption("budget");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  const archive = card.getByRole("button", {
    name: "Archivieren",
    exact: true,
  });
  await expect(archive).toBeVisible();
  await expect(
    card.getByRole("button", { name: "Wieder aufnehmen", exact: true }),
  ).toBeVisible();
  const before = await (
    await request.get(`/api/customer-services/${offer.id}`)
  ).json();
  await archive.click();
  const dialog = page.getByRole("dialog", {
    name: "Archivieren?",
    exact: true,
  });
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(archive).toBeVisible();
  expect(
    (await (await request.get(`/api/customer-services/${offer.id}`)).json())
      .archived_at,
  ).toBeNull();
  await page.setViewportSize({ width: 320, height: 800 });
  await archive.click();
  await dialog
    .getByRole("button", { name: "Archivieren", exact: true })
    .click();
  await expect(card).toHaveCount(0);
  await page.getByLabel("Ansicht", { exact: true }).selectOption("true");
  await expect(card).toBeVisible();
  await expect(
    card.getByRole("button", { name: "Archivieren", exact: true }),
  ).toHaveCount(0);
  await card
    .getByRole("button", { name: "Wiederherstellen", exact: true })
    .click();
  await expect(card).toHaveCount(0);
  await page.getByLabel("Ansicht", { exact: true }).selectOption("false");
  await expect(archive).toBeVisible();
  const after = await (
    await request.get(`/api/customer-services/${offer.id}`)
  ).json();
  expect(after.archived_at).toBeNull();
  expect(after.history).toEqual(before.history);
  expect(after.activities).toEqual(before.activities);
  expect(errors).toEqual([]);
});

test("archive all respects the visible phase, protects unbilled work and allows cancellation", async ({
  page,
  request,
}, testInfo) => {
  const post = async (path, data) => {
    const result = await request.post("/api/" + path, { data });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  };
  const customer = await post("customers", {
    name: "Bulk archive " + testInfo.project.name,
  });
  const ids = [];
  for (const name of ["Visible A", "Visible B", "Hidden", "Visible Done"]) {
    const service = await post("services", { name });
    const { id } = await post("customer-services", {
      customer_id: customer.id,
      service_id: service.id,
      current_offered_price_minor: 12000,
    });
    ids.push(id);
    const change = (data) => post("customer-services/" + id + "/status", data);
    await change({ status: "pitched" });
    if (name.endsWith("Done")) {
      await change({ status: "accepted" });
      await change({ status: "done" });
    } else await change({ status: "rejected", reason: { code: "budget" } });
  }
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/#/pipeline");
  await page.locator("[data-oj-sidebar-toggle]").click();
  await page
    .getByLabel("Suchen", { exact: true })
    .fill(customer.name + " Visible");
  const phase = (label) =>
    page
      .locator(".pipeline-column")
      .filter({ has: page.getByRole("heading", { name: label }) });
  const all = page.getByRole("button", {
    name: "Alles archivieren",
    exact: true,
  });
  await expect(all).toHaveCount(2);
  await phase(/^Erledigt/)
    .getByRole("button", { name: "Alles archivieren" })
    .click();
  await expect(
    page.getByText(
      /Keine Angebote können archiviert werden.*Abrechnungsnachweis fehlt/,
    ),
  ).toBeVisible();
  const rejected = phase(/^Abgelehnt/);
  const button = rejected.getByRole("button", { name: "Alles archivieren" });
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Alles archivieren?" });
  await expect(dialog).toContainText("2 von 2");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(rejected.locator(".offer-card")).toHaveCount(2);
  await button.click();
  await dialog
    .getByRole("button", { name: "Archivieren", exact: true })
    .click();
  await expect(rejected.locator(".offer-card")).toHaveCount(0);
  for (const [index, id] of ids.entries()) {
    const row = await (
      await request.get("/api/customer-services/" + id)
    ).json();
    expect(Boolean(row.archived_at)).toBe(index < 2);
  }
  await page.getByLabel("Ansicht", { exact: true }).selectOption("true");
  await expect(rejected.locator(".offer-card")).toHaveCount(2);
  await expect(all).toHaveCount(0);
});
