import { test, expect } from "@playwright/test";

test("services remember the sales filter with search, archive and language changes", async ({
  page,
  request,
}, testInfo) => {
  const suffix = "Sales filter " + testInfo.project.name;
  async function create(resource, data) {
    const response = await request.post("/api/" + resource, { data });
    expect(response.status()).toBe(201);
    return response.json();
  }
  const service = await create("services", { name: suffix + " A" });
  const never = await create("services", { name: suffix + " B" });
  for (const name of ["First", "Second"]) {
    const customer = await create("customers", { name: suffix + name });
    const offer = await create("customer-services", {
      customer_id: customer.id,
      service_id: service.id,
      current_offered_price_minor: 10000,
    });
    for (const status of ["pitched", "ghosted"]) {
      const result = await request.post(
        "/api/customer-services/" + offer.id + "/status",
        {
          data: { status },
        },
      );
      expect(result.status()).toBe(200);
    }
    expect(
      (await request.delete("/api/customer-services/" + offer.id)).ok(),
    ).toBe(true);
  }
  await page.goto("/#/services");
  await page.getByLabel("Suchen", { exact: true }).fill(suffix);
  const filter = page.getByLabel("Verkaufsstatus");
  await expect(filter.locator("option")).toHaveText([
    "Alle",
    "Noch nie angeboten",
    "Noch nicht verkauft",
    "In Verhandlung",
    "Verkauft",
  ]);
  const unsoldLink = page.getByRole("link", { name: service.name });
  const neverLink = page.getByRole("link", { name: never.name });
  await expect(unsoldLink).toBeVisible();
  await expect(neverLink).toBeVisible();
  await filter.selectOption("never_offered");
  await expect(unsoldLink).toHaveCount(0);
  await expect(neverLink).toBeVisible();
  await filter.selectOption("unsold");
  await expect(unsoldLink).toBeVisible();
  await expect(neverLink).toHaveCount(0);
  expect((await request.delete("/api/services/" + service.id)).ok()).toBe(true);
  await page.getByLabel("Ansicht", { exact: true }).selectOption("true");
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { language: "en" } }),
  );
  await page.setViewportSize({ width: 320, height: 900 });
  await expect(page.locator("[data-oj-sidebar-toggle]")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.reload();
  const english = page.getByLabel("Sales status");
  await expect(english).toHaveValue("unsold");
  await expect(english.locator("option:checked")).toHaveText("Not yet sold");
  await expect(page.getByLabel("Search", { exact: true })).toHaveValue(suffix);
  await expect(page.getByLabel("View", { exact: true })).toHaveValue("true");
  await expect(unsoldLink).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
});
