import { test, expect } from "@playwright/test";
import { resizeBeforeNavigation } from "./viewport.js";

async function create(request, resource, data) {
  const response = await request.post("/api/" + resource, { data });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

async function offer(request, service, customer, finalStatus) {
  const row = await create(request, "customer-services", {
    customer_id: customer.id,
    service_id: service.id,
    current_offered_price_minor: 60000,
  });
  for (const status of ["pitched", finalStatus]) {
    const response = await request.post(
      `/api/customer-services/${row.id}/status`,
      { data: { status } },
    );
    expect(response.status()).toBe(200);
  }
  const result = await request.delete("/api/customer-services/" + row.id);
  expect(result.status()).toBe(200);
  return row;
}

test("find untried companies by idea or company and prepare an offer with the reserved contact", async ({
  page,
  request,
}, testInfo) => {
  const prefix = "Chancen " + testInfo.project.name;
  const tag = await create(request, "service-tags", { name: prefix + " IT" });
  const company = (name, tag_ids = []) =>
    create(request, "customers", { name: prefix + " " + name, tag_ids });
  const untagged = await company("Agentur");
  const tried = await company("Magazin", [tag.id]);
  const match = await company("Studio", [tag.id]);
  const reserved = await company("Verlag");
  const contact = await create(request, "employees", {
    customer_id: reserved.id,
    name: "Alex Ressort",
  });
  const idea = await create(request, "services", {
    name: prefix + " Reportage",
    tag_ids: [tag.id],
  });
  const fresh = await create(request, "services", { name: prefix + " Studie" });
  const sold = await create(request, "services", { name: prefix + " Kolumne" });
  await offer(request, idea, tried, "ghosted");
  await offer(request, sold, tried, "accepted");
  await create(request, `services/${idea.id}/reservations`, {
    customer_id: reserved.id,
    primary_employee_id: contact.id,
  });

  await page.goto("/#/services");
  await page.locator(".view-switch").getByText("Verkaufschancen").click();
  await expect(page).toHaveURL(/#\/services\/opportunities(?:\?|$)/);
  await page.getByRole("searchbox", { name: "Idee suchen" }).fill(prefix);
  const companies = page.getByRole("searchbox", { name: "Unternehmen suchen" });
  const ideas = page.locator(".opportunity-list").getByRole("button");
  const rows = page.locator(".opportunity-companies").getByRole("listitem");
  await expect(ideas).toHaveCount(2);
  await expect(ideas.filter({ hasText: sold.name })).toHaveCount(0);
  await companies.fill(tried.name);
  await expect(ideas).toHaveCount(1);
  await expect(ideas).toContainText(fresh.name);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(tried.name);

  await companies.fill(prefix);
  const choice = ideas.filter({ hasText: idea.name });
  await choice.click();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toContainText([reserved.name, match.name, untagged.name]);
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText(tag.name);
  await expect(
    rows.nth(2).getByRole("link", { name: untagged.name }),
  ).toHaveAttribute("href", "#/customers/" + untagged.id);
  await rows
    .first()
    .getByRole("button", { name: "Angebot vorbereiten" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator('[name="service_id"]')).toHaveValue(idea.id);
  await expect(dialog.locator('[name="customer_id"]')).toHaveValue(reserved.id);
  await expect(dialog.locator('[name="primary_employee_id"]')).toHaveValue(
    contact.id,
  );
  await dialog.locator('[name="price"]').fill("750");
  await dialog.getByRole("button", { name: "Angebot anlegen" }).click();
  await expect(page).toHaveURL(/#\/relationships\//);
  await page.goBack();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(2);
  await expect(rows).toContainText([match.name, untagged.name]);
});

test("a ghosted exclusive offer allows reservations only until manual release, also on a narrow English screen", async ({
  page,
  request,
}, testInfo) => {
  const prefix = "Exklusivchance " + testInfo.project.name;
  const service = await create(request, "services", {
    name: prefix + " Analyse",
    exclusive: true,
  });
  const customer = (name) =>
    create(request, "customers", { name: prefix + " " + name });
  const previous = await customer("Archiv");
  const next = await customer("Verlag");
  const other = await customer("Redaktion");
  const ghost = await offer(request, service, previous, "ghosted");
  await page.goto("/#/services/opportunities");
  await page.getByRole("searchbox", { name: "Idee suchen" }).fill(service.name);
  await page
    .getByRole("searchbox", { name: "Unternehmen suchen" })
    .fill(prefix);
  const rows = page.locator(".opportunity-companies").getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(
    rows.getByRole("button", { name: "Angebot vorbereiten" }),
  ).toHaveCount(0);
  await rows
    .filter({ hasText: next.name })
    .getByRole("button", { name: "Vormerken" })
    .click();
  await expect(
    rows
      .filter({ hasText: next.name })
      .getByRole("button", { name: "Vormerken" }),
  ).toHaveCount(0);
  await expect(rows.first()).toContainText(next.name);
  await expect(
    rows.getByRole("button", { name: "Angebot vorbereiten" }),
  ).toHaveCount(0);

  const released = await request.post(
    `/api/services/${service.id}/release-ghost`,
    {
      data: { offer_id: ghost.id },
    },
  );
  expect(released.status()).toBe(200);
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { language: "en" } }),
  );
  await resizeBeforeNavigation(page, { width: 320, height: 900 });
  await page.reload();
  await expect(
    page.getByRole("radio", { name: "Sales opportunities" }),
  ).toBeChecked();
  await page
    .getByRole("searchbox", { name: "Search ideas" })
    .fill(service.name);
  await page.getByRole("searchbox", { name: "Search companies" }).fill(prefix);
  await expect(rows).toHaveCount(2);
  await expect(
    rows
      .filter({ hasText: next.name })
      .getByRole("button", { name: "Prepare offer" }),
  ).toBeVisible();
  await expect(
    rows
      .filter({ hasText: other.name })
      .getByRole("button", { name: "Prepare offer" }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
});

test("customer relationships open the selected idea and distinguish exhausted companies from search results", async ({
  page,
  request,
}, testInfo) => {
  const name = "Zielgruppe " + testInfo.project.name;
  const service = await create(request, "services", { name });
  const customer = await create(request, "customers", { name });
  await offer(request, service, customer, "ghosted");
  // Keep the active directory independent of records created by other tests.
  await page.route("**/api/customers", (route) =>
    route.fulfill({ json: [customer] }),
  );
  await page.goto("/#/services/" + service.id);
  await page.getByRole("link", { name: "Weitere Unternehmen finden" }).click();
  await expect(
    page.locator('.opportunity-list [aria-pressed="true"]'),
  ).toContainText(name);
  await expect(
    page.getByText("Für alle aktiven Unternehmen gibt es bereits ein Angebot."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Angebot vorbereiten" }),
  ).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Idee suchen" }).fill(name);
  await page.getByRole("searchbox", { name: "Unternehmen suchen" }).fill(name);
  await expect(page.locator(".opportunity-idea")).toHaveCount(0);
  await page.getByRole("button", { name: "Suche zurücksetzen" }).click();
  await page.getByRole("radio", { name: "Verkaufschancen" }).press("ArrowLeft");
  await expect(page).toHaveURL(/#\/services$/);
  await expect(page.getByRole("radio", { name: "Liste" })).toBeFocused();
});
