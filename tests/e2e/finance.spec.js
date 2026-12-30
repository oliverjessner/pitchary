import { resizeBeforeNavigation } from "./viewport.js";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, readFileSync } from "node:fs";

function pdf(label) {
  const content = `BT /F1 12 Tf 40 750 Td (${label.replace(/[()\\]/g, " ")} Rechnung Testdokument fuer Import und manuelle Bearbeitung) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
  ];
  let result = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(result));
    result += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(result);
  result += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(result);
}
async function check(page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
}
async function screenshot(page, testInfo, name, width) {
  mkdirSync("artifacts/screenshots", { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  const dialog = await page.getByRole("dialog").count();
  if (!dialog) await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: `artifacts/screenshots/${testInfo.project.name}-${width}-finance-${name}.png`,
    fullPage: !dialog,
  });
}
async function invoice(request, label, patch = {}) {
  const response = await request.post("/api/finance/import", {
    data: {
      category: patch.category || "revenue",
      file_name: label + ".pdf",
      data: pdf(label).toString("base64"),
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const row = (await response.json()).invoice;
  const updated = await request.patch("/api/finance/invoices/" + row.id, {
    data: {
      invoice_number: label,
      invoice_date: "2026-10-01",
      due_date: "2026-10-02",
      counterparty_name: label,
      total_amount_minor: 10000,
      currency: "EUR",
      ...patch,
    },
  });
  expect(updated.ok(), await updated.text()).toBe(true);
  return updated.json();
}

test("folder scans are only offered for expenses", async ({ page }) => {
  const scan = page.getByRole("button", {
    name: "Ordner einlesen",
    exact: true,
  });
  await page.goto("/#/invoices?category=payable");
  await expect(scan).toBeVisible();
  await page.goto("/#/invoices?category=revenue");
  await expect(
    page.getByRole("link", { name: "Neue Rechnung", exact: true }),
  ).toBeVisible();
  await expect(scan).toHaveCount(0);
});

test("PDF import, corrections, payment status, category tags and deletion work in the UI", async ({
  page,
  request,
}, testInfo) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/#/invoices");
  await page
    .getByRole("button", { name: "PDF importieren", exact: true })
    .click();
  let dialog = page.getByRole("dialog", {
    name: "PDF importieren",
    exact: true,
  });
  await expect(dialog).toContainText(
    "Für Ausgabenrechnungen kannst du die Erkennung über die OpenAI API oder Codex CLI einrichten.",
  );
  await expect(dialog).toContainText(
    "Einnahmenrechnungen werden lokal gelesen und manuell ergänzt.",
  );
  const name = "UI-Rechnung-" + testInfo.project.name;
  await dialog.getByLabel("PDF-Datei", { exact: true }).setInputFiles({
    name: name + ".pdf",
    mimeType: "application/pdf",
    buffer: pdf(name),
  });
  await dialog
    .getByRole("button", { name: "Importieren", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(name);
  await expect(page.locator("#main")).toContainText(
    "Einnahmenrechnungen werden ausschließlich lokal verarbeitet.",
  );
  const id = page.url().split("/invoices/")[1];
  const initial = await (
    await request.get("/api/finance/invoices/" + id)
  ).json();
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  dialog = page.getByRole("dialog", {
    name: "Rechnung bearbeiten",
    exact: true,
  });
  await dialog
    .getByLabel("Rechnungsnummer", { exact: true })
    .fill("2026-UX-" + testInfo.project.name);
  await dialog.getByLabel("Rechnungsdatum", { exact: true }).fill("2026-10-01");
  await dialog.getByLabel("Fällig am", { exact: true }).fill("2026-10-12");
  await dialog
    .getByLabel("Firma auf der Rechnung", { exact: true })
    .fill("Finanz-UI-Kunde " + testInfo.project.name);
  await dialog.getByLabel("Gesamtbetrag", { exact: true }).fill("1200,50");
  await dialog.getByLabel("Netto", { exact: true }).fill("1000");
  await dialog.getByLabel("Steuer", { exact: true }).fill("200,50");
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".finance-invoice-facts")).toContainText(
    "1.200,50",
  );
  await page.getByRole("radio", { name: "Bezahlt", exact: true }).check();
  await expect(
    page.getByRole("radio", { name: "Bezahlt", exact: true }),
  ).toBeChecked();
  const paid = await (await request.get("/api/finance/invoices/" + id)).json();
  expect(paid.status).toBe("paid");
  expect(paid.paid_at).toMatch(/^\d{4}-\d\d-\d\d$/);
  const pdfResponse = await request.get(`/api/finance/invoices/${id}/file`);
  expect(pdfResponse.headers()["content-type"]).toContain("application/pdf");
  expect((await pdfResponse.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  dialog = page.getByRole("dialog", {
    name: "Rechnung bearbeiten",
    exact: true,
  });
  await dialog.getByLabel("Art", { exact: true }).selectOption("payable");
  await dialog.getByLabel("SaaS", { exact: true }).check();
  await dialog.getByLabel("Domain", { exact: true }).check();
  await page.setViewportSize({ width: 320, height: 720 });
  await check(page);
  await screenshot(page, testInfo, "edit", 320);
  await expect(
    dialog.getByRole("button", { name: "Speichern", exact: true }),
  ).toBeInViewport();
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "SaaS", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Domain", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Domain", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  const amount = page
    .locator(".finance-invoice-facts > div")
    .filter({ has: page.getByText("Gesamtbetrag", { exact: true }) });
  await amount
    .getByRole("button", { name: "Korrektur zurücksetzen", exact: true })
    .click();
  dialog = page.getByRole("dialog", {
    name: "Korrektur zurücksetzen?",
    exact: true,
  });
  await dialog
    .getByRole("button", { name: "Zurücksetzen", exact: true })
    .click();
  await expect(
    amount.getByRole("button", { name: "Korrektur zurücksetzen", exact: true }),
  ).toHaveCount(0);
  expect(
    (await (await request.get("/api/finance/invoices/" + id)).json())
      .total_amount_minor,
  ).toBe(initial.original.total_amount_minor);
  await page.getByText("Ausgelesener Text", { exact: true }).click();
  await expect(page.locator(".finance-source-text").first()).toContainText(
    name,
  );
  await check(page);
  await screenshot(page, testInfo, "detail", 320);
  await page
    .getByRole("button", { name: "Rechnung löschen", exact: true })
    .click();
  dialog = page.getByRole("dialog", { name: "Rechnung löschen?", exact: true });
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  expect((await request.get("/api/finance/invoices/" + id)).ok()).toBe(true);
  await page
    .getByRole("button", { name: "Rechnung löschen", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Rechnung löschen?", exact: true })
    .getByRole("button", { name: "Löschen", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Rechnungen", exact: true }),
  ).toBeVisible();
  expect((await request.get("/api/finance/invoices/" + id)).status()).toBe(404);
  expect(errors).toEqual([]);
});

test("dashboard combines CRM and finance, keeps EUR metrics and shows open invoices in every currency and period", async ({
  page,
  request,
}, testInfo) => {
  const customer = await (
    await request.post("/api/customers", {
      data: { name: "Finance Kunde " + testInfo.project.name },
    })
  ).json();
  const revenue = await invoice(request, "Revenue-" + testInfo.project.name, {
    customer_id: customer.id,
    counterparty_name: customer.name,
    total_amount_minor: 123456,
  });
  const expense = await invoice(request, "Cost-" + testInfo.project.name, {
    category: "payable",
    total_amount_minor: 40000,
    tags: ["SaaS"],
  });
  const dollar = await invoice(request, "USD-" + testInfo.project.name, {
    customer_id: customer.id,
    counterparty_name: customer.name,
    currency: "USD",
    total_amount_minor: 90000,
  });
  const dollarExpense = await invoice(
    request,
    "USD-Cost-" + testInfo.project.name,
    {
      category: "payable",
      currency: "USD",
      total_amount_minor: 10482,
      invoice_date: "2025-09-17",
      due_date: "2025-09-17",
    },
  );
  for (const width of [2560, 1440, 390, 320]) {
    await resizeBeforeNavigation(page, { width, height: 1000 });
    await page.goto("/#/finance?year=2026&month=10&currency=USD");
    await expect(page).toHaveURL(
      /#\/dashboard\?year=2026&month=10&currency=USD$/,
    );
    await expect(
      page.getByRole("heading", { name: "Dashboard", level: 1, exact: true }),
    ).toBeVisible();
    await expect(page.locator("#main")).toHaveClass(/view-dashboard/);
    await expect(page.locator(".dashboard-metrics .oj-metric")).toHaveCount(4);
    await expect(
      page.getByRole("heading", { name: "Letzte Kontakte", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Neueste Angebote", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".finance-currency-group")).toHaveCount(1);
    await expect(page.locator(".finance-kpis .oj-metric")).toHaveCount(6);
    const overview = page.getByRole("region", {
      name: "Finanzübersicht",
      exact: true,
    });
    const financeBox = await overview.boundingBox();
    const crmBox = await page.locator(".dashboard-metrics").boundingBox();
    expect(crmBox.y).toBeGreaterThan(financeBox.y + financeBox.height);
    await expect(overview.locator("header")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Finanzen", exact: true }),
    ).toHaveCount(0);
    await expect(overview).not.toContainText(
      "Einnahmen, Ausgaben und Kundenumsatz aus deinen Rechnungen.",
    );
    await expect(
      overview.getByRole("button", { name: "PDF importieren", exact: true }),
    ).toHaveCount(0);
    await expect(
      overview.getByRole("button", { name: "Aktualisieren", exact: true }),
    ).toHaveCount(0);
    await expect(overview.locator(".finance-ranking")).toHaveCount(0);
    await expect(
      overview.getByRole("heading", { name: /^Beste Kunden|^Höchste Kosten/ }),
    ).toHaveCount(0);
    await expect(
      overview.getByRole("region", { name: "Kennzahlen in USD", exact: true }),
    ).toHaveCount(0);
    const openIncome = overview
      .locator(".finance-open-invoices > section")
      .filter({
        has: page.getByRole("heading", {
          name: "Offene Einnahmen",
          exact: true,
        }),
      });
    const openExpenses = overview
      .locator(".finance-open-invoices > section")
      .filter({
        has: page.getByRole("heading", {
          name: "Offene Ausgaben",
          exact: true,
        }),
      });
    await expect(
      openIncome.getByRole("link", {
        name: dollar.invoice_number,
        exact: true,
      }),
    ).toBeVisible();
    const dollarExpenseRow = openExpenses.getByRole("row").filter({
      has: page.getByRole("link", {
        name: dollarExpense.invoice_number,
        exact: true,
      }),
    });
    await expect(dollarExpenseRow).toBeVisible();
    await expect(dollarExpenseRow).toContainText("104,82");
    await expect(
      page.getByLabel("Diagramm-Währung", { exact: true }),
    ).toHaveCount(0);
    await expect(page.locator(".finance-tabs")).toHaveCount(0);
    await expect(page.getByLabel("Jahr", { exact: true })).toHaveValue("2026");
    await expect(page.getByLabel("Monat", { exact: true })).toHaveValue("10");
    await expect(page.getByLabel("Jahr", { exact: true })).toHaveJSProperty(
      "tagName",
      "SELECT",
    );
    await expect(page.getByLabel("Monat", { exact: true })).toHaveJSProperty(
      "tagName",
      "SELECT",
    );
    const boxes = await overview.evaluate((node) => {
      const rect = (element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      };
      return {
        filters: rect(node.querySelector(".finance-filters")),
        kpis: [...node.querySelectorAll(".finance-kpis > .oj-metric")].map(
          rect,
        ),
        chart: rect(node.querySelector(".finance-chart-overdue > section")),
        overdue: [
          ...node.querySelectorAll(".finance-overdue > .oj-metric"),
        ].map(rect),
        open: [
          ...node.querySelectorAll(".finance-open-invoices > section"),
        ].map(rect),
      };
    });
    expect(boxes.kpis[0].y).toBeGreaterThan(
      boxes.filters.y + boxes.filters.height,
    );
    expect(boxes.chart.y).toBeGreaterThan(
      boxes.kpis.at(-1).y + boxes.kpis.at(-1).height,
    );
    expect(
      Math.abs(boxes.overdue[0].x - boxes.overdue[1].x),
    ).toBeLessThanOrEqual(1);
    expect(boxes.overdue[1].y).toBeGreaterThan(
      boxes.overdue[0].y + boxes.overdue[0].height,
    );
    if (width >= 1440) {
      expect(
        Math.max(...boxes.kpis.map((box) => box.y)) -
          Math.min(...boxes.kpis.map((box) => box.y)),
      ).toBeLessThanOrEqual(1);
      for (let index = 1; index < boxes.kpis.length; index++)
        expect(boxes.kpis[index].x).toBeGreaterThan(boxes.kpis[index - 1].x);
      expect(boxes.overdue[0].x).toBeGreaterThan(
        boxes.chart.x + boxes.chart.width,
      );
      expect(Math.abs(boxes.overdue[0].y - boxes.chart.y)).toBeLessThanOrEqual(
        1,
      );
      expect(boxes.chart.width).toBeGreaterThan(boxes.overdue[0].width);
      expect(Math.abs(boxes.open[0].y - boxes.open[1].y)).toBeLessThanOrEqual(
        1,
      );
      expect(boxes.open[1].x).toBeGreaterThan(
        boxes.open[0].x + boxes.open[0].width,
      );
    } else {
      expect(boxes.kpis[1].y).toBeGreaterThan(boxes.kpis[0].y);
      expect(boxes.overdue[0].y).toBeGreaterThan(
        boxes.chart.y + boxes.chart.height,
      );
      expect(boxes.open[1].y).toBeGreaterThan(
        boxes.open[0].y + boxes.open[0].height,
      );
    }
    const layout = await page.locator("#main").evaluate((main) => ({
      main: main.getBoundingClientRect().width,
      container: main.parentElement.getBoundingClientRect().width,
    }));
    expect(Math.abs(layout.main - layout.container)).toBeLessThanOrEqual(1);
    await expect(
      page.getByRole("img", { name: /Einnahmen, Ausgaben und Gewinn/ }),
    ).toBeVisible();
    await screenshot(page, testInfo, "overview", width);
    await page.getByText("Monatswerte anzeigen", { exact: true }).click();
    await expect(
      page
        .getByRole("table", { name: "Monatliche Finanzwerte", exact: true })
        .locator("tbody tr"),
    ).toHaveCount(12);
    await check(page);
    const storedDollar = await (
      await request.get("/api/finance/invoices/" + dollar.id)
    ).json();
    expect(storedDollar.currency).toBe("USD");
    expect(storedDollar.total_amount_minor).toBe(90000);
    await page.goto(
      "/#/invoices?category=revenue&sort=total_amount_minor&order=desc",
    );
    await expect(
      page.getByRole("button", { name: "PDF importieren", exact: true }),
    ).toBeVisible();
    await page
      .getByLabel("Suchen", { exact: true })
      .fill("Revenue-" + testInfo.project.name);
    await expect(
      page.getByRole("link", { name: revenue.invoice_number, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: dollar.invoice_number, exact: true }),
    ).toHaveCount(0);
    await expect(page.getByLabel("Suchen", { exact: true })).toBeFocused();
    await check(page);
    await screenshot(page, testInfo, "list", width);
  }
  await page.getByLabel("Suchen", { exact: true }).fill(dollar.invoice_number);
  await expect(
    page.getByRole("link", { name: dollar.invoice_number, exact: true }),
  ).toBeVisible();
  const legacyAddress = "Historische Kundenanschrift 9\n9999 Altstadt";
  const legacyProfile = await request.patch(`/api/customers/${customer.id}`, {
    data: { billing_address: legacyAddress },
  });
  expect(legacyProfile.ok(), await legacyProfile.text()).toBe(true);
  await page.goto("/#/finance-customers/" + customer.id);
  await expect(page).toHaveURL(new RegExp("#/customers/" + customer.id + "$"));
  await expect(
    page.getByRole("heading", { name: customer.name, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Umsatz · EUR", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Umsatz · USD", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Angaben aus Rechnung ergänzen",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Automatische Ergänzung", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: /Rechnungsprofil ergänzen|Rechnungsdaten bearbeiten|Tags bearbeiten/,
    }),
  ).toHaveCount(0);
  await page
    .locator("#main > header")
    .getByRole("button", { name: "Bearbeiten", exact: true })
    .click();
  let dialog = page.getByRole("dialog", {
    name: "Bearbeiten",
    exact: true,
  });
  await dialog
    .getByLabel("Haupt-E-Mail", { exact: true })
    .fill("office@example.test");
  await expect(dialog.locator('[name="billing_address"]')).toHaveCount(0);
  for (const [label, value] of Object.entries({
    "Zusätzliche Namenszeile": "Rechnungsabteilung",
    "Straße und Hausnummer": "Beispielgasse 1",
    Postleitzahl: "1010",
    Ort: "Wien",
    Ländercode: "AT",
  }))
    await dialog.getByLabel(label, { exact: true }).fill(value);
  const profileSaveRequest = page.waitForRequest(
    (request) =>
      request.method() === "PATCH" &&
      request.url().endsWith(`/api/customers/${customer.id}`),
  );
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  const profileSaveBody = (await profileSaveRequest).postDataJSON();
  expect(profileSaveBody).not.toHaveProperty("billing_address");
  expect(profileSaveBody.street).toBe("Beispielgasse 1");
  await expect(page.locator("#main")).toContainText("office@example.test");
  await expect(page.locator("#main")).toContainText("Beispielgasse 1");
  await expect(page.locator("#main")).not.toContainText(legacyAddress);
  const savedProfile = await (
    await request.get(`/api/customers/${customer.id}`)
  ).json();
  expect(savedProfile.billing_address).toBe(legacyAddress);
  expect(savedProfile.additional_name).toBe("Rechnungsabteilung");
  expect(savedProfile.street).toBe("Beispielgasse 1");
  expect(savedProfile.postal_code).toBe("1010");
  expect(savedProfile.city).toBe("Wien");
  expect(savedProfile.country_code).toBe("AT");
  await page
    .getByRole("button", { name: "Mitarbeiter anlegen", exact: true })
    .click();
  dialog = page.getByRole("dialog", {
    name: "Mitarbeiter anlegen",
    exact: true,
  });
  await dialog.getByLabel("Name", { exact: true }).fill("Rechnungskontakt");
  await dialog
    .getByLabel("E-Mail", { exact: true })
    .fill("billing@example.test");
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: "Rechnungskontakt", exact: true }),
  ).toBeVisible();
  await check(page);
  await screenshot(page, testInfo, "customer", 320);
  const contactRow = page
    .getByRole("table", { name: "Mitarbeiter", exact: true })
    .getByRole("row")
    .filter({ hasText: "Rechnungskontakt" });
  await contactRow
    .getByRole("button", { name: "Archivieren", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Archivieren?", exact: true })
    .getByRole("button", { name: "Archivieren", exact: true })
    .click();
  await expect(
    contactRow.getByText("Archiviert", { exact: true }),
  ).toBeVisible();
  await contactRow
    .getByRole("button", { name: "Wiederherstellen", exact: true })
    .click();
  await expect(
    page.getByRole("cell", { name: "Rechnungskontakt", exact: true }),
  ).toBeVisible();
  await page.goto("/#/finance-customers?year=2026&currency=EUR");
  await expect(
    page.getByRole("heading", { name: "Auswertung", level: 1, exact: true }),
  ).toBeVisible();
  await page.getByLabel("Kunde suchen", { exact: true }).fill(customer.name);
  await expect(
    page.getByRole("button", { name: customer.name, exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Kunde suchen", { exact: true })).toBeFocused();
  await check(page);
  const storedDollarExpense = await (
    await request.get("/api/finance/invoices/" + dollarExpense.id)
  ).json();
  expect(storedDollarExpense.currency).toBe("USD");
  expect(storedDollarExpense.total_amount_minor).toBe(10482);
  expect(storedDollarExpense.invoice_date).toBe("2025-09-17");
  for (const row of [revenue, expense, dollar, dollarExpense])
    await request.delete("/api/finance/invoices/" + row.id);
});

test("expenses can be edited in place from the invoice list and report without losing other fields", async ({
  page,
  request,
}, testInfo) => {
  const label = "Edit-expense-" + testInfo.project.name;
  const row = await invoice(request, label, {
    category: "payable",
    currency: "USD",
    invoice_date: "2026-03-01",
    due_date: "2026-03-15",
    net_amount_minor: 8000,
    tax_amount_minor: 2000,
    tags: ["SaaS"],
    status: "paid",
    paid_at: "2026-03-03",
  });
  try {
    const edit = page.getByRole("button", {
      name: `Ausgabe „${label}“ bearbeiten`,
      exact: true,
    });
    const dialog = page.getByRole("dialog", { name: "Rechnung bearbeiten" });
    const save = dialog.getByRole("button", { name: "Speichern", exact: true });
    await page.goto("/#/invoices?category=payable&search=" + label);
    await edit.click();
    await dialog.getByLabel("Firma auf der Rechnung").fill(label + " Studio");
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".finance-invoice-table")).toContainText(
      label + " Studio",
    );
    await expect(page).toHaveURL(/#\/invoices\?category=payable/);

    await resizeBeforeNavigation(page, { width: 320, height: 900 });
    await page.goto(
      "/#/finance-customers?category=payable&year=2026&currency=USD&search=" +
        label,
    );
    const group = page.locator(".report-group").filter({ hasText: label });
    await group.click();
    await expect(edit).toBeVisible();
    await check(page);
    await edit.click();
    await expect(dialog.getByLabel("Netto", { exact: true })).toHaveValue(
      "80,00",
    );
    await expect(dialog.getByLabel("SaaS", { exact: true })).toBeChecked();
    await dialog.getByLabel("Gesamtbetrag", { exact: true }).fill("108,50");
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(group).toContainText("108,50");
    await expect(
      page.getByRole("combobox", { name: "Währung", exact: true }),
    ).toHaveValue("USD");
    const stored = await (
      await request.get("/api/finance/invoices/" + row.id)
    ).json();
    expect(stored).toMatchObject({
      total_amount_minor: 10850,
      currency: "USD",
      net_amount_minor: 8000,
      tax_amount_minor: 2000,
      paid_at: "2026-03-03",
      tags: ["SaaS"],
    });
    expect(stored.original).toEqual({
      ...row.original,
      updated_at: expect.any(String),
    });
  } finally {
    await request.delete("/api/finance/invoices/" + row.id);
  }
});

test("reports keep currencies and years separate and drill into the selected invoices", async ({
  page,
  request,
}, testInfo) => {
  const name = "Nordlicht " + testInfo.project.name;
  const customer = await (
    await request.post("/api/customers", { data: { name } })
  ).json();
  const rows = [];
  const create = async (label, amount, patch = {}) => {
    const row = await invoice(request, label + "-" + testInfo.project.name, {
      customer_id: customer.id,
      counterparty_name: name,
      invoice_date: "2021-04-01",
      due_date: "2021-05-01",
      total_amount_minor: amount,
      status: "open",
      ...patch,
    });
    rows.push(row);
    return row;
  };
  try {
    const due = await create("Report-Due", 10000);
    const paid = await create("Report-Paid", 5000, {
      status: "paid",
      paid_at: "2021-04-20",
      invoice_date: "2021-04-12",
    });
    await create("Report-Open", 5000, {
      customer_id: null,
      counterparty_name: "Studio West",
      due_date: "2099-12-01",
    });
    await create("Report-Earlier", 20000, { invoice_date: "2020-04-01" });
    await create("Report-Dollar", 3550, { currency: "USD" });
    await create("Report-Expense", 2050, {
      category: "payable",
      customer_id: null,
      counterparty_name: "Alpenhost",
      currency: "USD",
    });
    await create("Report-Other", 6500, {
      category: "payable",
      customer_id: null,
      counterparty_name: "Studio Süd",
    });
    const groups = page.locator(".report-group");
    const year = page.getByLabel("Jahr", { exact: true });
    const currency = page.getByLabel("Währung", { exact: true });
    const cards = page.locator(".report-metrics button");
    const tab = (label) =>
      page
        .locator(".finance-category label")
        .filter({ hasText: label })
        .click();
    for (const width of [1440, 768, 320]) {
      await resizeBeforeNavigation(page, { width, height: 1000 });
      await page.goto(
        "/#/finance-customers?year=2021&currency=EUR&category=revenue&status=all",
      );
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Auswertung",
      );
      await expect(
        page.getByRole("link", { name: "Auswertung", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(cards).toHaveCount(3);
      await expect(cards.nth(0)).toContainText("200,00");
      await expect(cards.nth(1)).toContainText("150,00");
      await expect(cards.nth(2)).toContainText("100,00");
      await expect(groups).toHaveCount(2);
      await expect(groups.first()).toContainText(name);
      await expect(groups.first()).toContainText(/75\s*%/);
      await expect(groups.first().locator("progress")).toHaveJSProperty(
        "value",
        0.75,
      );
      await expect(page.locator("th[aria-sort=descending]")).toHaveText(
        "Umsatz",
      );
      await screenshot(page, testInfo, "report", width);
      await groups.first().locator("td").last().click();
      await expect(page.locator(".report-detail li")).toHaveCount(2);
      await expect(page.locator(".report-detail li").first()).toContainText(
        paid.invoice_number,
      );
      await check(page);
      await screenshot(page, testInfo, "report-expanded", width);
      await page.getByRole("button", { name, exact: true }).press("Enter");
      await expect(page.locator(".report-detail")).toHaveCount(0);
      await page.getByRole("button", { name: "Umsatz", exact: true }).click();
      await expect(groups.first()).toContainText("Studio West");
      const search = page.getByRole("searchbox", { name: "Kunde suchen" });
      await search.fill("nOrDLiCHT");
      await expect(groups).toHaveCount(1);
      await expect(groups.first()).toContainText(name);
      await search.fill("");
      await cards.nth(1).click();
      await expect(cards.nth(1)).toHaveAttribute("aria-pressed", "true");
      await expect(groups).toHaveCount(2);
      await cards.nth(2).click();
      await expect(groups).toHaveCount(1);
      await expect(groups.first()).toContainText(/100\s*%/);
      await groups.first().click();
      await expect(page.locator(".report-detail li")).toHaveCount(1);
      await expect(page.locator(".report-detail li a")).toHaveAttribute(
        "href",
        "#/invoices/" + due.id,
      );
      await cards.first().click();
      await expect(groups).toHaveCount(2);
      await year.selectOption("2020");
      await expect(groups).toHaveCount(1);
      await expect(groups.first()).toContainText("200,00");
      await year.selectOption("all");
      await expect(groups.filter({ hasText: name })).toContainText("350,00");
      await currency.selectOption("USD");
      await expect(groups.filter({ hasText: name })).toContainText("35,50");
      await tab("Ausgaben");
      await expect(
        page.getByRole("heading", { name: "Lieferanten", exact: true }),
      ).toBeVisible();
      await expect(year).toHaveValue("all");
      await expect(currency).toHaveValue("USD");
      await page
        .getByRole("searchbox", { name: "Lieferant suchen" })
        .fill("alpenhost");
      await expect(groups).toHaveCount(1);
      await expect(groups.first()).toContainText("20,50");
      await page.getByRole("searchbox", { name: "Lieferant suchen" }).fill("");
      await year.selectOption("2021");
      await expect(page.locator("#main")).toHaveAttribute("aria-busy", "false");
      await expect(cards.first()).toContainText("20,50");
      await expect(groups).toHaveCount(1);
      await groups.first().click();
      await expect(page.locator(".report-detail li")).toContainText(
        "Report-Expense",
      );
      await check(page);
      await tab("Einnahmen");
      await expect(cards.first()).toContainText("35,50");
      await expect(year).toHaveValue("2021");
      await expect(currency).toHaveValue("USD");
    }
  } finally {
    for (const row of rows)
      await request.delete("/api/finance/invoices/" + row.id);
  }
});

test("Mixed groups expenses by currency and counts each supplier once", async ({
  page,
  request,
}, testInfo) => {
  const rows = [];
  try {
    for (const [currency, name, amount, paid] of [
      ["EUR", "Studio West", 15000, false],
      ["EUR", "Atlas", 5000, true],
      ["USD", "Example OpCo, LLC", 3000, true],
      ["USD", "Studio West", 2000, true],
    ]) {
      rows.push(
        await invoice(
          request,
          `Mixed-${currency}-${amount}-${testInfo.project.name}`,
          {
            category: "payable",
            currency,
            counterparty_name: name,
            invoice_date: "2018-03-01",
            due_date: "2018-03-31",
            total_amount_minor: amount,
            status: paid ? "paid" : "open",
            paid_at: paid ? "2018-03-15" : null,
          },
        ),
      );
    }
    await page.goto(
      "/#/finance-customers?category=payable&year=2018&currency=EUR",
    );
    const currency = page.getByLabel("Währung", { exact: true });
    const cards = page.locator(".report-metrics button");
    const groups = page.locator(".report-group");
    const headers = page.locator('.report-table th[scope="rowgroup"]');
    const count = page.getByRole("status", { name: "Lieferanten" });
    await currency.selectOption({ label: "Mixed" });
    await expect(headers).toHaveText(["EUR", "USD"]);
    await expect(count).toHaveText("3");
    await expect(cards.first().locator(".report-amount")).toHaveText([
      /EUR.*200,00|200,00.*EUR/,
      /USD.*50,00|50,00.*USD/,
    ]);
    await expect(cards.first()).toContainText("4 Rechnungen");
    await expect(cards.nth(1).locator(".report-amount")).toHaveText([
      /150,00/,
      /0,00/,
    ]);
    await expect(groups.nth(0)).toContainText(/75\s*%/);
    await expect(groups.nth(2)).toContainText(/60\s*%/);
    await groups.nth(2).click();
    await expect(page.locator(".report-detail li")).toContainText(
      "Mixed-USD-3000",
    );
    await expect(page.locator(".report-detail .oj-icon-button")).toBeVisible();
    for (const width of [1440, 768, 320]) {
      const colorScheme = width === 768 ? "dark" : "light";
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveAttribute(
        "data-oj-theme",
        colorScheme,
      );
      await page.setViewportSize({ width, height: 900 });
      await check(page);
      await screenshot(page, testInfo, "mixed", width);
    }
    await page
      .locator(".report-table")
      .getByRole("button", { name: "Ausgaben" })
      .click();
    await expect(groups.locator(".report-party")).toHaveText([
      /Atlas/,
      /Studio West/,
      /Studio West/,
      /Example OpCo/,
    ]);
    const search = page.getByRole("searchbox", { name: "Lieferant suchen" });
    await search.fill("studio");
    await expect(groups).toHaveCount(2);
    await expect(count).toHaveText("1");
    await groups.last().click();
    await expect(page.locator(".report-detail li")).toContainText(
      "Mixed-USD-2000",
    );
    await search.fill("");
    await cards.last().click();
    await expect(headers).toHaveText(["EUR"]);
    await expect(groups).toHaveCount(1);
    await expect(groups.first()).toContainText(/100\s*%/);
    await cards.first().click();
    await expect(headers).toHaveCount(2);
    await page
      .locator(".finance-category label")
      .filter({ hasText: "Einnahmen" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Kunden", exact: true }),
    ).toBeVisible();
    await expect(currency).toHaveValue("mixed");
    await expect(page.getByLabel("Jahr", { exact: true })).toHaveValue("2018");
    await expect(cards.first()).toContainText("0 Rechnungen");
    await expect(page.locator(".report-table")).toContainText(
      "Keine Einträge.",
    );
  } finally {
    for (const row of rows)
      await request.delete("/api/finance/invoices/" + row.id);
  }
});

test("finance settings preserve company data and mask keys without a migration card", async ({
  page,
  request,
}, testInfo) => {
  const initial = await (await request.get("/api/finance/settings")).json();
  const initialCreation = await (
    await request.get("/api/finance/creation/settings")
  ).json();
  const version = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url)),
  ).version;
  expect(initial.app_version).toBe(version);
  const originalAddress = "Originalgasse 7\n1010 Wien";
  const legacyCompany = await request.patch("/api/finance/creation/settings", {
    data: {
      street: "",
      postal_code: "",
      city: "",
      country_code: "",
    },
  });
  expect(legacyCompany.ok(), await legacyCompany.text()).toBe(true);
  expect(
    (
      await request.patch("/api/finance/settings", {
        data: { company_address: originalAddress },
      })
    ).ok(),
  ).toBe(true);
  let sentKey = null;
  let scans = 0;
  await page.route("**/api/finance/scan", async (route) => {
    scans++;
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        imported: 0,
        skipped: 0,
        failed: 0,
        missing: 0,
        pending: 0,
      }),
    });
  });
  await page.route("**/api/finance/settings/test-key", async (route) => {
    sentKey = route.request().postDataJSON();
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/#/finance-settings");
    await expect(
      page.getByRole("heading", { name: "Einstellungen", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".finance-tabs")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/legacy/i);
    const identity = page.locator(".oj-app-settings-identity");
    await expect(identity.getByRole("heading")).toHaveText("Pitchary");
    await expect(identity.locator("img")).toHaveAttribute(
      "src",
      "/assets/logo.svg",
    );
    await expect(identity.locator("p")).toHaveText(version);
    await expect(page.locator('[name="company_address"]')).toHaveCount(0);
    await expect(page.getByLabel("Firmenadresse", { exact: true })).toHaveCount(
      0,
    );
    const companyTab = page.getByRole("tab", { name: "Firma", exact: true });
    const generalTab = page.getByRole("tab", {
      name: "Allgemein",
      exact: true,
    });
    const outgoingTab = page.getByRole("tab", {
      name: "Ausgangsrechnung",
      exact: true,
    });
    await expect(page.getByRole("tab")).toHaveText([
      "Allgemein",
      "Firma",
      "Rechnungserstellung",
      "Ausgangsrechnung",
    ]);
    await expect(generalTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toHaveCount(1);
    await expect(
      page
        .getByRole("tabpanel", { name: "Allgemein", exact: true })
        .getByRole("radiogroup", { name: "Sprache", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".finance-settings-form")).toBeHidden();
    await expect(page.locator("form form")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Ordnerüberwachung", exact: true }),
    ).toBeHidden();
    await generalTab.focus();
    await generalTab.press("ArrowRight");
    await expect(companyTab).toBeFocused();
    await expect(companyTab).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".finance-company-settings")).toBeVisible();
    for (const label of [
      "Straße und Hausnummer",
      "Postleitzahl",
      "Ort",
      "Ländercode",
    ])
      await expect(page.getByLabel(label, { exact: true })).toHaveValue("");
    await expect(page.locator(".finance-settings-form")).toBeHidden();
    await companyTab.press("ArrowRight");
    const creationTab = page.getByRole("tab", {
      name: "Rechnungserstellung",
      exact: true,
    });
    await expect(creationTab).toBeFocused();
    await expect(creationTab).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".invoice-creation-settings")).toBeVisible();
    await creationTab.press("ArrowRight");
    await expect(outgoingTab).toBeFocused();
    await expect(outgoingTab).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#settings-panel-outgoing")).toContainText(
      "Wird ausschließlich für die automatische Erkennung von Ausgabenrechnungen verwendet.",
    );
    await expect(page.locator("#settings-panel-outgoing")).toContainText(
      "Beide Verfahren senden den ausgelesenen Text von Ausgabenrechnungen an OpenAI.",
    );
    await outgoingTab.press("Home");
    await expect(generalTab).toBeFocused();
    await expect(generalTab).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".finance-settings-form")).toBeHidden();
    await companyTab.click();
    const companyEmail = page.getByLabel("Firmen-E-Mail", { exact: true });
    await companyEmail.fill("not-an-email");
    await page
      .getByRole("button", { name: "Einstellungen speichern", exact: true })
      .click();
    await expect(companyTab).toHaveAttribute("aria-selected", "true");
    await expect(companyEmail).toBeFocused();
    await companyEmail.fill(initial.company_email || "");
    await companyTab.focus();
    await companyTab.press("End");
    await expect(outgoingTab).toBeFocused();
    await expect(outgoingTab).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(/tab=outgoing$/);
    await expect(
      page.getByRole("heading", { name: "Ordnerüberwachung", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Ordner jetzt einlesen", exact: true })
      .click();
    await expect.poll(() => scans).toBe(1);
    await expect(outgoingTab).toHaveAttribute("aria-selected", "true");
    await check(page);
    await expect(page.locator("#settings-panel-outgoing form")).toHaveCount(1);
    await expect(page.locator('[name="revenue_folder"]')).toHaveCount(0);
    const payableFolder = page.getByLabel("Ausgaben-Ordner", { exact: true });
    await payableFolder.fill("/pitchary-missing-fixture-folder");
    await page
      .getByRole("button", { name: "Einstellungen speichern", exact: true })
      .click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Dieser Ordner ist nicht erreichbar." }),
    ).toBeVisible();
    await expect(outgoingTab).toHaveAttribute("aria-selected", "true");
    await expect(payableFolder).toHaveValue("/pitchary-missing-fixture-folder");
    await payableFolder.fill(initial.payable_folder || "");
    await expect(
      page.getByRole("heading", {
        name: "Daten in Pitchary übernehmen",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByLabel("Quelldatenbank", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: "Quelle prüfen und übernehmen",
        exact: true,
      }),
    ).toHaveCount(0);
    const model = page.getByLabel("Erkennungsmodell", { exact: true });
    await expect(model).toHaveValue(initial.model);
    await expect(model.locator("option")).toHaveCount(initial.models.length);
    expect(
      await model
        .locator("option")
        .evaluateAll((options) => options.map((option) => option.value)),
    ).toEqual(initial.models.map((model) => model.id));
    await model.selectOption("gpt-4.1-mini");
    await page
      .getByRole("button", { name: "Einstellungen speichern", exact: true })
      .click();
    await expect(model).toHaveValue("gpt-4.1-mini");
    await expect(outgoingTab).toHaveAttribute("aria-selected", "true");
    expect(
      (await (await request.get("/api/finance/settings")).json())
        .company_address,
    ).toBe(originalAddress);
    await check(page);
    await screenshot(page, testInfo, "settings", 1440);
    await page.setViewportSize({ width: 320, height: 900 });
    await companyTab.click();
    await page
      .getByLabel("Firmenname", { exact: true })
      .fill("Finance Test " + testInfo.project.name);
    await page
      .getByLabel("Firmen-E-Mail", { exact: true })
      .fill("me@example.test");
    for (const [label, value] of Object.entries({
      "Straße und Hausnummer": "Testgasse 42",
      Postleitzahl: "1010",
      Ort: "Wien",
      Ländercode: "AT",
    }))
      await page.getByLabel(label, { exact: true }).fill(value);
    await check(page);
    await screenshot(page, testInfo, "settings-company", 320);
    const companySaveRequest = page.waitForRequest(
      (request) =>
        request.method() === "PATCH" &&
        request.url().endsWith("/api/finance/creation/settings"),
    );
    await page
      .getByRole("button", { name: "Einstellungen speichern", exact: true })
      .click();
    const companySaveBody = (await companySaveRequest).postDataJSON();
    expect(companySaveBody).not.toHaveProperty("company_address");
    expect(companySaveBody.street).toBe("Testgasse 42");
    expect(companySaveBody.postal_code).toBe("1010");
    expect(companySaveBody.city).toBe("Wien");
    expect(companySaveBody.country_code).toBe("AT");
    const key = "sk-local-fixture-1234";
    await outgoingTab.click();
    await expect(page.getByLabel("Firmenname", { exact: true })).toHaveValue(
      "Finance Test " + testInfo.project.name,
    );
    await page.getByLabel("Neuer OpenAI-Schlüssel", { exact: true }).fill(key);
    await expect(
      page.getByRole("button", { name: "Schlüssel prüfen", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Schlüssel prüfen", exact: true })
      .click();
    expect(sentKey).toEqual({ api_key: key, model: "gpt-4.1-mini" });
    await page
      .getByRole("button", { name: "Einstellungen speichern", exact: true })
      .click();
    await expect(
      page.getByText("Gespeichert · •••• 1234", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Neuer OpenAI-Schlüssel", { exact: true }),
    ).toHaveValue("");
    const settings = await (await request.get("/api/finance/settings")).json();
    expect(settings.model).toBe("gpt-4.1-mini");
    expect(settings.company_address).toBe("Testgasse 42\n1010 Wien\nAT");
    await expect(model).toHaveValue("gpt-4.1-mini");
    await page.reload();
    await expect(outgoingTab).toHaveAttribute("aria-selected", "true");
    await expect(model).toHaveValue("gpt-4.1-mini");
    expect(settings.openai_api_key_last4).toBe("1234");
    expect(JSON.stringify(settings)).not.toContain(key);
    await page
      .getByRole("button", { name: "Schlüssel entfernen", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "OpenAI-Schlüssel entfernen?", exact: true })
      .getByRole("button", { name: "Entfernen", exact: true })
      .click();
    await expect(
      page.getByText("Nicht konfiguriert", { exact: true }),
    ).toBeVisible();
    await check(page);
    await screenshot(page, testInfo, "settings", 320);
    await expect(
      page.getByRole("heading", {
        name: "Daten in Pitchary übernehmen",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/legacy/i);
  } finally {
    await request.delete("/api/finance/settings/key");
    await request.patch("/api/finance/creation/settings", {
      data: {
        street: initialCreation.street,
        postal_code: initialCreation.postal_code,
        city: initialCreation.city,
        country_code: initialCreation.country_code,
      },
    });
    await request.patch("/api/finance/settings", {
      data: {
        company_name: initial.company_name,
        company_email: initial.company_email,
        company_address: initial.company_address,
        model: initial.model,
      },
    });
  }
});

test("general settings keep language and finance forms separate across tabs and deep links", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const general = page.locator("#settings-panel-general");
  const finance = page.locator(".finance-settings-form");
  for (const [query, active] of [
    ["", "general"],
    ["?tab=general", "general"],
    ["?tab=company", "company"],
    ["?tab=outgoing", "outgoing"],
    ["?tab=recognition", "outgoing"],
    ["?tab=watcher", "outgoing"],
  ]) {
    await page.goto("/#/finance-settings" + query);
    for (let pass = 0; pass < 2; pass++) {
      if (pass) await page.reload();
      await expect(page.locator("#main")).toHaveAttribute("aria-busy", "false");
      await expect(page.locator(`#settings-tab-${active}`)).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(page.getByRole("tabpanel")).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Einstellungen",
      );
      await expect(page.getByRole("tabpanel")).toHaveAttribute(
        "id",
        `settings-panel-${active}`,
      );
      if (active === "general") {
        await expect(
          general.getByRole("radiogroup", { name: "Sprache", exact: true }),
        ).toBeVisible();
        await expect(finance).toBeHidden();
      } else if (active === "company") {
        await expect(general).toBeHidden();
        await expect(finance).toBeHidden();
        await expect(page.locator(".finance-company-settings")).toBeVisible();
        await expect(
          page.locator(".finance-company-settings").getByRole("button", {
            name: "Einstellungen speichern",
            exact: true,
          }),
        ).toBeVisible();
      } else {
        await expect(general).toBeHidden();
        await expect(finance).toBeVisible();
        await expect(
          finance.getByRole("button", {
            name: "Einstellungen speichern",
            exact: true,
          }),
        ).toBeVisible();
      }
      await expect(page).toHaveURL(
        new RegExp("#\\/finance-settings" + query.replace("?", "\\?") + "$"),
      );
    }
  }
  await expect(page.locator("form form")).toHaveCount(0);
  const radios = general.locator('.oj-app-settings input[type="radio"]');
  await expect(radios).toHaveCount(5);
  expect(
    await radios.evaluateAll((inputs) => inputs.every((input) => !input.form)),
  ).toBe(true);
  for (const id of ["company", "creation", "outgoing"])
    await expect(
      page.locator(`#settings-panel-${id} .oj-app-settings`),
    ).toHaveCount(0);

  const companyTab = page.locator("#settings-tab-company");
  const generalTab = page.locator("#settings-tab-general");
  await companyTab.click();
  const companyName = page.getByLabel("Firmenname", { exact: true });
  const originalName = await companyName.inputValue();
  await companyName.fill("Unsaved company tab value");
  await generalTab.click();
  await expect(page).toHaveURL(/#\/finance-settings$/);
  await expect(finance).toBeHidden();
  await companyTab.click();
  await expect(page).toHaveURL(/#\/finance-settings\?tab=company$/);
  await expect(companyName).toHaveValue("Unsaved company tab value");
  await companyName.fill(originalName);

  await page.setViewportSize({ width: 320, height: 1000 });
  await companyTab.focus();
  await companyTab.press("Home");
  await expect(generalTab).toBeFocused();
  await expect(generalTab).toHaveAttribute("aria-selected", "true");
  await expect(finance).toBeHidden();
  await expect(page.getByRole("tab")).toHaveText([
    "Allgemein",
    "Firma",
    "Rechnungserstellung",
    "Ausgangsrechnung",
  ]);
  for (const tab of await page.getByRole("tab").all())
    await expect(tab).toBeVisible();
  await check(page);
  expect(errors).toEqual([]);
});

test("recognition switches between API and Codex CLI without sharing keys or triggering a scan", async ({
  page,
  request,
}, testInfo) => {
  const path = "/api/finance/settings";
  const initial = await (await request.get(path)).json();
  const apiMode = page.getByRole("radio", { name: "OpenAI API", exact: true });
  const cliMode = page.getByRole("radio", { name: "Codex CLI", exact: true });
  const key = page.getByLabel("Neuer OpenAI-Schlüssel", { exact: true });
  const model = page.getByLabel("Erkennungsmodell", { exact: true });
  const testCLI = page.getByRole("button", {
    name: "Codex CLI prüfen",
    exact: true,
  });
  const scan = page.getByRole("button", {
    name: "Ordner jetzt einlesen",
    exact: true,
  });
  const save = page.getByRole("button", {
    name: "Einstellungen speichern",
    exact: true,
  });
  let checks = 0;
  await page.route("**/api/finance/settings/test-cli", async (route) => {
    expect(route.request().postDataJSON()).toEqual({});
    if (++checks === 1)
      return route.fulfill({
        status: 422,
        json: {
          error: {
            message: "Bitte zuerst im Terminal mit „codex login“ anmelden.",
          },
        },
      });
    await route.fulfill({ json: { ok: true } });
  });
  try {
    await page.goto("/#/finance-settings?tab=outgoing");
    await expect(apiMode).toBeChecked();
    await expect(testCLI).toBeHidden();
    await key.fill("sk-unsaved-fixture-7890");
    await cliMode.check();
    await expect(scan).toBeDisabled();
    await expect(key).toBeDisabled();
    await expect(key).toBeHidden();
    await expect(model).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Schlüssel prüfen", exact: true }),
    ).toHaveCount(0);
    await testCLI.click();
    await expect(
      page.getByText("Bitte zuerst im Terminal mit „codex login“ anmelden."),
    ).toBeVisible();
    await testCLI.click();
    await expect(
      page.getByText("Codex CLI ist installiert und angemeldet."),
    ).toBeVisible();
    expect(checks).toBe(2);
    const patch = page.waitForRequest(
      (r) => r.method() === "PATCH" && r.url().endsWith(path),
    );
    await save.click();
    expect((await patch).postDataJSON()).toEqual({
      payable_folder: initial.payable_folder || "",
      recognition_provider: "codex_cli",
    });
    await expect(scan).toBeEnabled();
    await page.reload();
    await expect(cliMode).toBeChecked();
    await expect(testCLI).toBeVisible();
    expect(checks).toBe(2);
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await check(page);
      await screenshot(page, testInfo, "cli", width);
    }
    await cliMode.press("ArrowLeft");
    await expect(apiMode).toBeChecked();
    await expect(model).toHaveValue(initial.model);
    await expect(key).toHaveValue("");
    await save.click();
    await expect(scan).toBeEnabled();
    await page.reload();
    await expect(apiMode).toBeChecked();
    expect(
      (await (await request.get(path)).json()).openai_api_key_present,
    ).toBe(initial.openai_api_key_present);
  } finally {
    await request.patch(path, {
      data: { recognition_provider: initial.recognition_provider },
    });
  }
});
