import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";

test("person phones persist through creation, editing and clearing with call links and search", async ({
  page,
  request,
}, testInfo) => {
  const created = await request.post("/api/customers", {
    data: { name: "Phone company " + testInfo.project.name },
  });
  expect(created.status()).toBe(201);
  const customer = await created.json();
  await page.goto("/#/customers/" + customer.id);
  await page
    .getByRole("button", { name: "Mitarbeiter anlegen", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Name", { exact: true })
    .fill("Phone contact " + testInfo.project.name);
  const phone = dialog.getByLabel("Telefon", { exact: true });
  await expect(phone).toHaveAttribute("type", "tel");
  await phone.fill("+43 660 1234567");
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const contacts = page.getByRole("table", {
    name: "Mitarbeiter",
    exact: true,
  });
  await expect(
    contacts.getByRole("link", { name: "+43 660 1234567", exact: true }),
  ).toHaveAttribute("href", "tel:+43 660 1234567");
  await contacts
    .getByRole("link", {
      name: "Phone contact " + testInfo.project.name,
      exact: true,
    })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Phone contact " + testInfo.project.name,
  );
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await expect(phone).toHaveValue("+43 660 1234567");
  await phone.fill("+49 30 987654");
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("link", { name: "+49 30 987654", exact: true }),
  ).toHaveAttribute("href", "tel:+49 30 987654");
  await page.goto("/#/employees");
  await page
    .getByRole("searchbox", { name: "Personen suchen", exact: true })
    .fill("987654");
  const people = page.getByRole("table", { name: "Personen", exact: true });
  await expect(people.locator("tbody tr")).toHaveCount(1);
  await expect(
    people.getByRole("link", { name: "+49 30 987654", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 900 });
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
    path: `artifacts/screenshots/${testInfo.project.name}-person-phone-320.png`,
    fullPage: true,
  });
  await people
    .getByRole("link", {
      name: "Phone contact " + testInfo.project.name,
      exact: true,
    })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Phone contact " + testInfo.project.name,
  );
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await phone.fill("");
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.locator('a[href^="tel:"]')).toHaveCount(0);
});
