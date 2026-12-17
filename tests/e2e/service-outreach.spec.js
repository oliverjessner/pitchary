import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const byButton = (root, name) =>
  root.getByRole("button", { name, exact: true });
async function create(request, resource, data) {
  const response = await request.post("/api/" + resource, { data });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

test("queue matching customers, choose a contact and prepare the next exclusive offer after rejection", async ({
  page,
  request,
}, testInfo) => {
  const suffix = testInfo.project.name;
  const tag = await create(request, "service-tags", {
    name: "Reportage " + suffix,
  });
  const first = await create(request, "customers", {
    name: "Redaktion " + suffix,
    tag_ids: [tag.id],
  });
  const second = await create(request, "customers", {
    name: "Verlag " + suffix,
  });
  const person = await create(request, "employees", {
    name: "Alex Ressort",
    customer_id: second.id,
  });
  const serviceName = "Exklusive Reportage " + suffix;
  await page.goto("/#/services");
  await byButton(page, "Dienstleistung anlegen").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(serviceName);
  const exclusive = dialog.getByRole("switch", { name: "Exklusiv anbieten" });
  await expect(exclusive).not.toBeChecked();
  await exclusive.press("Space");
  await expect(exclusive).toBeChecked();
  await dialog.getByLabel(tag.name).check();
  await byButton(dialog, "Speichern").click();
  await expect(
    page.getByText("Exklusive Dienstleistung", { exact: true }),
  ).toBeVisible();
  const serviceUrl = page.url();
  const serviceId = serviceUrl.split("/services/")[1];
  const suggested = page.getByRole("listitem").filter({ hasText: first.name });
  await expect(suggested).toContainText(tag.name);
  await byButton(suggested, "Vormerken").click();
  const queue = page.getByRole("list", { name: "Vormerkliste" });
  await expect(queue).toContainText(first.name);
  await expect(page.getByText("Kunden mit gemeinsamen Tags")).toHaveCount(0);
  await byButton(page, "Kunde vormerken").click();
  const customer = dialog.getByLabel("Kunde", { exact: true });
  const employee = dialog.getByLabel("Ansprechpartner", { exact: true });
  await expect(customer.locator(`option[value="${first.id}"]`)).toHaveCount(0);
  await customer.selectOption(second.id);
  await employee.selectOption(person.id);
  await byButton(dialog, "Vormerken").click();
  const rows = queue.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await byButton(page, second.name + " nach oben verschieben").click();
  await expect(rows.first()).toContainText(person.name);
  await page.reload();
  await expect(rows.first()).toContainText(second.name);
  await byButton(page, second.name + " nach unten verschieben").click();
  await expect(rows.first()).toContainText(first.name);
  expect(
    await (
      await request.get("/api/customer-services?service_id=" + serviceId)
    ).json(),
  ).toHaveLength(0);
  await page.setViewportSize({ width: 375, height: 812 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await queue.screenshot({
    path: `artifacts/screenshots/${suffix}-service-queue.png`,
  });
  const axe = await new AxeBuilder({ page })
    .include("[data-reservation]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 960 });
  await byButton(page, "Angebot vorbereiten").click();
  await expect(customer).toHaveValue(first.id);
  await dialog.getByLabel("Angebotspreis", { exact: true }).fill("600");
  await byButton(dialog, "Angebot anlegen").click();
  await byButton(page, "Pitch erfassen").click();
  await byButton(dialog, "Speichern").click();
  await byButton(page, "Ablehnen").click();
  await byButton(dialog, "Speichern").click();
  await expect(dialog).toContainText(second.name);
  await byButton(dialog, "Angebot vorbereiten").click();
  await expect(customer).toHaveValue(second.id);
  await expect(employee).toHaveValue(person.id);
  expect(
    await (
      await request.get("/api/customer-services?service_id=" + serviceId)
    ).json(),
  ).toHaveLength(1);
  await dialog.getByLabel("Angebotspreis", { exact: true }).fill("750");
  await byButton(dialog, "Angebot anlegen").click();
  await byButton(page, "Pitch erfassen").click();
  await byButton(dialog, "Speichern").click();
  await byButton(page, "Als Ghosted markieren").click();
  await byButton(dialog, "Speichern").click();
  await expect(byButton(page, "Wieder aufnehmen")).toBeVisible();
  await page.getByRole("link", { name: "Vormerkliste" }).click();
  await expect(byButton(page, "Angebot anlegen")).toHaveCount(0);
  await byButton(page, "Manuell freigeben").click();
  await expect(dialog).toContainText(second.name);
  await byButton(dialog, "Freigeben").click();
  await expect(byButton(page, "Angebot anlegen")).toBeVisible();
  await expect(page.getByText("Ghosted", { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(0);
});

test("exclusive offers reject multiple selections, stop after a sale and preserve a concurrent toggle", async ({
  page,
  request,
}, testInfo) => {
  const suffix = "Exclusive " + testInfo.project.name;
  const service = await create(request, "services", {
    name: suffix,
    exclusive: true,
  });
  const customers = await Promise.all(
    ["A", "B"].map((name) =>
      create(request, "customers", { name: suffix + " " + name }),
    ),
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { language: "en" } }),
  );
  const serviceUrl = "/#/services/" + service.id;
  await page.goto(serviceUrl);
  await expect(page.locator("html")).toHaveAttribute("data-oj-theme", "dark");
  const dialog = page.getByRole("dialog");
  await byButton(page, "Edit").click();
  await expect(
    dialog.getByRole("switch", { name: "Offer exclusively" }),
  ).toBeChecked();
  const patch = (exclusive) =>
    request.patch("/api/services/" + service.id, { data: { exclusive } });
  expect((await patch(false)).ok()).toBe(true);
  await byButton(dialog, "Save").click();
  await expect(
    page.getByText("Exclusive service", { exact: true }),
  ).toHaveCount(0);
  await byButton(page, "Edit").click();
  const toggle = dialog.getByRole("switch", { name: "Offer exclusively" });
  await expect(toggle).not.toBeChecked();
  await toggle.press("Space");
  await byButton(dialog, "Save").click();
  await expect(
    page.getByText("Exclusive service", { exact: true }),
  ).toBeVisible();
  await byButton(page, "Add customer to waiting list").click();
  await dialog.locator('[name="customer_id"]').selectOption(customers[0].id);
  await byButton(dialog, "Add to waiting list").click();
  const queue = page.getByRole("list", { name: "Waiting list" });
  await expect(queue).toContainText(customers[0].name);
  await page.reload();
  await expect(queue).toContainText(customers[0].name);
  await page
    .locator("section")
    .filter({ has: queue })
    .screenshot({
      path: `artifacts/screenshots/${testInfo.project.name}-dark-service-queue.png`,
    });
  await byButton(
    queue,
    "Remove " + customers[0].name + " from the waiting list",
  ).click();
  await expect(queue).toHaveCount(0);
  const contact = await create(request, "employees", {
    name: "Sam Editor",
    customer_id: customers[0].id,
  });
  await create(request, "services/" + service.id + "/reservations", {
    customer_id: customers[0].id,
    primary_employee_id: contact.id,
  });
  await page.goto("/#/pipeline");
  await byButton(page, "New offer").click();
  await dialog.locator('[name="service_id"]').selectOption(service.id);
  await dialog.locator(".oj-multiselect-trigger").click();
  for (const customer of customers)
    await dialog.getByLabel(customer.name, { exact: true }).check();
  await page.keyboard.press("Escape");
  await dialog.locator('[name="price"]').fill("700");
  await expect(dialog.getByRole("status")).toContainText(
    "one customer at a time",
  );
  await expect(dialog.locator('[type="submit"]')).toBeDisabled();
  await dialog.locator(".oj-multiselect-trigger").click();
  await dialog.getByLabel(customers[1].name, { exact: true }).uncheck();
  await page.keyboard.press("Escape");
  const person = dialog.locator('[name="primary_employee_id"]');
  await expect(person).toHaveValue(contact.id);
  await dialog.locator('[name="service_id"]').selectOption("");
  await expect(person).toHaveValue("");
  await dialog.locator('[name="service_id"]').selectOption(service.id);
  await expect(person).toHaveValue(contact.id);
  await dialog.locator('[type="submit"]').click();
  await expect(page).toHaveURL(/#\/relationships\//);
  const offer = await (
    await request.get(
      "/api/customer-services/" + page.url().split("/relationships/")[1],
    )
  ).json();
  expect(offer.primary_employee_id).toBe(contact.id);
  for (const status of ["pitched", "accepted"]) {
    expect(
      (
        await request.post("/api/customer-services/" + offer.id + "/status", {
          data: { status },
        })
      ).ok(),
    ).toBe(true);
  }
  await page.goto(serviceUrl);
  await expect(page.getByText(/Sold exclusively/)).toBeVisible();
  await expect(byButton(page, "Add customer to waiting list")).toHaveCount(0);
  await expect(byButton(page, "Prepare offer")).toHaveCount(0);
});
