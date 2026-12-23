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

test("opportunity tags filter ideas alongside both searches and survive back navigation", async ({
  page,
  request,
}, testInfo) => {
  const prefix = "Ideenfilter " + testInfo.project.name;
  const tech = await create(request, "service-tags", { name: prefix + " IT" });
  const art = await create(request, "service-tags", {
    name: prefix + " Kunst",
  });
  const customer = await create(request, "customers", { name: prefix });
  for (const [name, tag_ids] of [
    ["A", [tech.id]],
    ["B", [art.id]],
    ["C", [tech.id, art.id]],
    ["D", []],
  ])
    await create(request, "services", { name: prefix + " " + name, tag_ids });

  await page.goto("/#/services/opportunities");
  const search = page.getByRole("searchbox", { name: "Idee suchen" });
  const company = page.getByRole("searchbox", { name: "Unternehmen suchen" });
  const trigger = page.locator(".opportunity-grid .oj-multiselect-trigger");
  const ideas = page.locator(".opportunity-idea");
  await search.fill(prefix);
  await company.fill(customer.name);
  await expect(ideas).toHaveCount(4);
  await trigger.click();
  await page.getByRole("checkbox", { name: tech.name, exact: true }).check();
  await expect(ideas).toContainText([prefix + " A", prefix + " C"]);
  await expect(ideas).toHaveCount(2);
  await page.getByRole("checkbox", { name: art.name, exact: true }).check();
  await expect(ideas).toHaveCount(3);
  await page.keyboard.press("Escape");
  await ideas.filter({ hasText: prefix + " B" }).click();
  await page.getByRole("link", { name: customer.name, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(customer.id + "$"));
  await page.goBack();
  await expect(trigger).toHaveAccessibleName("Tags 2 Tags ausgewählt");
  await expect(ideas).toHaveCount(3);
  await expect(page.locator(".opportunity-detail h2")).toHaveText(
    prefix + " B",
  );
  await search.fill(prefix + " D");
  await expect(ideas).toHaveCount(0);
  await page.getByRole("button", { name: "Suche zurücksetzen" }).click();
  await expect(trigger).toHaveAccessibleName("Tags Alle Tags");
  await expect(search).toHaveValue("");
  await expect(company).toHaveValue("");
  await expect(ideas.filter({ hasText: prefix })).toHaveCount(4);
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

test("opportunity panels fill the available height and scroll independently", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("pitchary.sidebar.collapsed", "true"),
  );
  await page.route("**/api/service-opportunities", (route) =>
    route.fulfill({
      json: Array.from({ length: 18 }, (_, i) => ({
        id: "idea-" + i,
        name: "Idee " + (i + 1),
        tags: [],
        offered_customer_ids: [],
      })),
    }),
  );
  await page.route("**/api/customers", (route) =>
    route.fulfill({
      json: Array.from({ length: 44 }, (_, i) => ({
        id: "company-" + i,
        name: "Verlag " + (i + 1),
        tags: [],
      })),
    }),
  );
  await page.route("**/api/services/*/outreach", (route) =>
    route.fulfill({ json: { queue: [], exclusive: false, blocker: null } }),
  );
  const desktop = { width: 1400, height: 1376 };
  await page.setViewportSize(desktop);
  await page.goto("/#/services/opportunities");
  const list = page.locator(".opportunity-list");
  const detail = page.locator(".opportunity-detail");
  const search = page.getByRole("searchbox", { name: "Idee suchen" });
  const scrollTop = (panel) => panel.evaluate((node) => node.scrollTop);
  const scrollToEnd = (panel) =>
    panel.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
  await expect(detail.getByRole("listitem")).toHaveCount(30);
  await page.evaluate(() => document.fonts.ready);

  for (const panel of [list, detail])
    await expect(panel).toHaveCSS("overflow-y", "auto");
  const lastIdea = list.getByRole("button").last();
  for (const viewport of [
    desktop,
    { width: 360, height: 560 },
    { width: 320, height: 560 },
  ]) {
    await page.setViewportSize(viewport);
    const layout = await page.evaluate(() => {
      const main = document.querySelector("#main");
      const bounds = (selector) =>
        main.querySelector(selector).getBoundingClientRect();
      const ideas = bounds(".opportunity-ideas");
      const companies = bounds(".opportunity-detail");
      return {
        overflow: document.documentElement.scrollHeight - innerHeight,
        heightDifference: Math.abs(ideas.height - companies.height),
        bottom: innerHeight - companies.bottom,
        padding: parseFloat(getComputedStyle(main).paddingBottom),
      };
    });
    expect(layout.overflow).toBeLessThanOrEqual(1);
    expect(layout.heightDifference).toBeLessThanOrEqual(1);
    expect(layout.bottom).toBeCloseTo(layout.padding, 0);
    const before = await search.boundingBox();
    await scrollToEnd(list);
    const offset = await scrollTop(list);
    expect(offset).toBeGreaterThan(0);
    expect(await scrollTop(detail)).toBe(0);
    await scrollToEnd(detail);
    expect(await scrollTop(detail)).toBeGreaterThan(0);
    expect(await scrollTop(list)).toBe(offset);
    expect(await search.boundingBox()).toEqual(before);
    await expect(lastIdea).toBeInViewport({ ratio: 0.5 });
    await lastIdea.click();
    await expect(detail.locator("h2")).toHaveText("Idee 18");
    await expect(detail.getByRole("listitem")).toHaveCount(30);
    expect(await scrollTop(detail)).toBe(0);
  }

  await page.setViewportSize({ width: 1400, height: 800 });
  await search.fill("Idee 18");
  await page
    .getByRole("searchbox", { name: "Unternehmen suchen" })
    .fill("Verlag 44");
  await expect(detail.getByRole("listitem")).toHaveCount(1);
  for (const panel of [list, detail])
    expect(
      await panel.evaluate((node) => node.scrollHeight - node.clientHeight),
    ).toBeLessThanOrEqual(1);
});
