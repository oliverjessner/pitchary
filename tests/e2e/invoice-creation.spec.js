import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { logoFormats } from "../fixtures/logo-formats.js";

test("the desktop PDF picker preserves the path on cancel and supports clearing it", async ({
  page,
  request,
}, testInfo) => {
  const folder = testInfo.outputPath("Rechnungen Ä");
  mkdirSync(folder, { recursive: true });
  await request.patch("/api/settings", { data: { language: "de" } });
  await page.addInitScript((folder) => {
    window.pitcharyDesktop = {
      takeAboutRequest: () => false,
      async pickPdfFolder(current, title) {
        window.lastPicker = { current, title };
        return current ? null : folder;
      },
    };
  }, folder);
  await page.goto("/#/finance-settings?tab=creation");
  const section = page.locator(".invoice-creation-settings");
  const choose = section.getByRole("button", {
    name: "Speicherort auswählen",
    exact: true,
  });
  const clear = section.getByRole("button", {
    name: "Auswahl entfernen",
    exact: true,
  });
  const path = section.locator('output[name="pdf_folder"]');
  const save = async () => {
    await section
      .getByRole("button", {
        name: "Rechnungseinstellungen speichern",
        exact: true,
      })
      .click();
    await expect(
      page.getByText("Rechnungseinstellungen gespeichert.", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(choose).toBeVisible();
  };
  await expect(choose).toBeVisible();
  await expect(section.getByText("PDF-Ordner", { exact: true })).toHaveCount(0);
  await expect(clear).toBeHidden();
  await choose.click();
  await expect(path).toHaveText(folder);
  expect(await page.evaluate(() => window.lastPicker)).toEqual({
    current: "",
    title: "Speicherort auswählen",
  });
  expect(
    (await (await request.get("/api/finance/creation/settings")).json())
      .pdf_folder,
  ).toBe("");
  await save();
  const saved = realpathSync(folder);
  await expect(path).toHaveText(saved);
  await choose.click();
  expect(await page.evaluate(() => window.lastPicker.current)).toBe(saved);
  await expect(path).toHaveText(saved);
  await page.evaluate(() => {
    window.pitcharyDesktop.pickPdfFolder = async () => {
      throw new Error("unavailable");
    };
  });
  await choose.click();
  await expect(section.getByRole("alert")).toContainText(
    "Der Ordnerdialog konnte nicht geöffnet werden.",
  );
  await expect(path).toHaveText(saved);
  await clear.click();
  await expect(path).toBeHidden();
  await save();
  await expect(clear).toBeHidden();
  await expect(path).toHaveText("");
});

test("browser users can still enter an absolute PDF path", async ({
  page,
  request,
}, testInfo) => {
  const folder = testInfo.outputPath("issued");
  mkdirSync(folder, { recursive: true });
  await request.patch("/api/settings", { data: { language: "de" } });
  await page.goto("/#/finance-settings?tab=creation");
  await page.getByRole("button", { name: "Speicherort auswählen" }).click();
  const dialog = page.getByRole("dialog", { name: "Speicherort auswählen" });
  await dialog.getByLabel("Ordnerpfad").fill(folder);
  await dialog.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.locator('output[name="pdf_folder"]')).toHaveText(folder);
  await page
    .getByRole("button", { name: "Rechnungseinstellungen speichern" })
    .click();
  await expect(
    page.getByText("Rechnungseinstellungen gespeichert.", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator('output[name="pdf_folder"]')).toHaveText(
    realpathSync(folder),
  );
  await request.patch("/api/finance/creation/settings", {
    data: { pdf_folder: "" },
  });
});

test("invoice subjects follow the month and document language until edited", async ({
  page,
  request,
}, testInfo) => {
  await request.patch("/api/settings", { data: { language: "de" } });
  const name = `Betreff ${testInfo.project.name} ${randomUUID()}`;
  const created = await request.post("/api/customers", { data: { name } });
  expect(created.status()).toBe(201);
  const customer = await created.json();
  await page.goto("/#/invoice-editor");
  const subject = page.getByLabel("Betreff", { exact: true });
  await page.getByLabel("Rechnungsdatum", { exact: true }).fill("2026-11-17");
  await expect(subject).toHaveValue("November Rechnung 2026");
  await page.getByLabel("Dokumentsprache", { exact: true }).selectOption("en");
  await expect(subject).toHaveValue("November Invoice 2026");
  await page.getByLabel("Rechnungsdatum", { exact: true }).fill("2026-12-01");
  await expect(subject).toHaveValue("December Invoice 2026");
  await subject.fill("Individueller Betreff");
  await page.getByLabel("Rechnungsdatum", { exact: true }).fill("2027-01-01");
  await page.getByLabel("Dokumentsprache", { exact: true }).selectOption("de");
  await page
    .getByLabel("Rechnungskunde", { exact: true })
    .selectOption(customer.id);
  await expect(subject).toHaveValue("Individueller Betreff");
  await page
    .getByLabel("Leistungsdatum von", { exact: true })
    .fill("2026-12-01");
  await page
    .getByLabel("Leistungsdatum bis", { exact: true })
    .fill("2026-12-31");
  await page
    .getByRole("button", { name: "Entwurf speichern", exact: true })
    .click();
  await expect(page).toHaveURL(/#\/invoice-editor\/[0-9a-f-]{36}$/);
  await page.reload();
  await expect(subject).toHaveValue("Individueller Betreff");
});

test("customer numbers and billing addresses are edited in the customer record and stay fixed in invoices", async ({
  page,
  request,
}, testInfo) => {
  await request.patch("/api/settings", { data: { language: "de" } });
  const name = `Kundenanschrift ${testInfo.project.name} ${randomUUID()}`;
  const customerNumber = `K-UI-${randomUUID()}`;
  await page.goto("/#/customers");
  await page
    .getByRole("button", { name: "Kunde anlegen", exact: true })
    .click();
  const create = page.getByRole("dialog", {
    name: "Kunde anlegen",
    exact: true,
  });
  await create.getByLabel("Name", { exact: true }).fill(name);
  await expect(create.locator('[name="billing_address"]')).toHaveCount(0);
  for (const [label, value] of Object.entries({
    "Straße und Hausnummer": "Beispielstraße 3",
    Postleitzahl: "1010",
    Ort: "Wien",
    Ländercode: "AT",
  }))
    await create.getByLabel(label, { exact: true }).fill(value);
  const createRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" && request.url().endsWith("/api/customers"),
  );
  await create.getByRole("button", { name: "Speichern", exact: true }).click();
  expect((await createRequest).postDataJSON()).not.toHaveProperty(
    "billing_address",
  );
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  const id = page.url().split("/customers/")[1];
  const initial = await (await request.get(`/api/customers/${id}`)).json();
  expect(initial.customer_number).toMatch(/^K-\d{5,}$/);
  expect(initial.billing_address).toBe("");
  expect(initial.street).toBe("Beispielstraße 3");
  const legacyAddress = "Historische Freitextadresse 8\n9999 Altstadt";
  const seededLegacy = await request.patch(`/api/customers/${id}`, {
    data: { billing_address: legacyAddress },
  });
  expect(seededLegacy.ok(), await seededLegacy.text()).toBe(true);
  await page.reload();
  await expect(page.locator("#main")).toContainText(initial.customer_number);
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Bearbeiten", exact: true });
  await expect(edit.getByLabel("Kundennummer", { exact: true })).toHaveValue(
    initial.customer_number,
  );
  await edit.getByLabel("Kundennummer", { exact: true }).fill(customerNumber);
  await expect(edit.locator('[name="billing_address"]')).toHaveCount(0);
  await edit
    .getByLabel("Straße und Hausnummer", { exact: true })
    .fill("Musterstraße 4");
  await edit.getByLabel("Postleitzahl", { exact: true }).fill("1020");
  const editRequest = page.waitForRequest(
    (request) =>
      request.method() === "PATCH" &&
      request.url().endsWith(`/api/customers/${id}`),
  );
  await edit.getByRole("button", { name: "Speichern", exact: true }).click();
  expect((await editRequest).postDataJSON()).not.toHaveProperty(
    "billing_address",
  );
  await expect(edit).toHaveCount(0);
  const customer = await (await request.get(`/api/customers/${id}`)).json();
  expect(customer.customer_number).toBe(customerNumber);
  expect(customer.billing_address).toBe(legacyAddress);
  expect(customer.street).toBe("Musterstraße 4");
  expect(customer.postal_code).toBe("1020");
  await page
    .getByRole("link", { name: "Rechnung erstellen", exact: true })
    .click();
  const editor = page.locator(".invoice-editor");
  await expect(editor).toContainText(customerNumber);
  await expect(editor).not.toContainText(
    "Diese Angaben stammen aus dem Kundeneintrag",
  );
  await expect(editor).toContainText("Musterstraße 4");
  await expect(
    editor.locator(
      '[name="customer_number"], [name="billing_address"], [name="street"], [name="name"], [name="buyer_reference"], [name="endpoint_id"]',
    ),
  ).toHaveCount(1);
  // The only remaining name input belongs to an invoice position, not the recipient.
  await expect(editor.locator('.invoice-line [name="name"]')).toHaveCount(1);
  await expect(
    page.getByRole("button", {
      name: "Anschrift im Kundenprofil speichern",
      exact: true,
    }),
  ).toHaveCount(0);
  const line = editor.locator(".invoice-line").first();
  for (const [scope, labels] of [
    [editor, ["Betreff", "Dokumentsprache", "Zahlungsziel (Tage)"]],
    [editor, ["Rechnungsdatum", "Fälligkeitsdatum", "Währung"]],
    [editor, ["Leistungsdatum von", "Leistungsdatum bis"]],
    [line, ["Menge", "Einheit", "Netto-Einzelpreis"]],
    [line, ["Steuerbehandlung", "Steuersatz (%)", "Gesamt"]],
  ]) {
    const boxes = await Promise.all(
      labels.map((label) =>
        scope.getByLabel(label, { exact: true }).boundingBox(),
      ),
    );
    for (let index = 1; index < boxes.length; index++) {
      expect(
        Math.abs(boxes[0].y - boxes[index].y),
        labels.join(" | "),
      ).toBeLessThan(2);
      expect(boxes[index - 1].x).toBeLessThan(boxes[index].x);
    }
  }
  await expect(
    editor.getByText(
      "Die Dokumentensprache bleibt nach der Ausstellung erhalten.",
      { exact: true },
    ),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 900 });
  for (const [scope, labels] of [
    [editor, ["Betreff", "Dokumentsprache", "Zahlungsziel (Tage)"]],
    [editor, ["Rechnungsdatum", "Fälligkeitsdatum", "Währung"]],
    [line, ["Menge", "Einheit", "Netto-Einzelpreis"]],
    [line, ["Steuerbehandlung", "Steuersatz (%)", "Gesamt"]],
  ]) {
    const boxes = await Promise.all(
      labels.map((label) =>
        scope.getByLabel(label, { exact: true }).boundingBox(),
      ),
    );
    for (let index = 1; index < boxes.length; index++) {
      expect(Math.abs(boxes[0].x - boxes[index].x)).toBeLessThan(2);
      expect(boxes[index - 1].y).toBeLessThan(boxes[index].y);
    }
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(editor.locator('[name="service_date"]')).toHaveCount(0);
  await page
    .getByLabel("Leistungsdatum von", { exact: true })
    .fill("2026-11-01");
  await page
    .getByLabel("Leistungsdatum bis", { exact: true })
    .fill("2026-11-30");
  await page
    .getByLabel("Betreff", { exact: true })
    .fill("Kundenprofil übernehmen");
  const update = await request.patch(`/api/customers/${id}`, {
    data: {
      billing_address: "Abweichende Freitextadresse 99\n9999 Altstadt",
      street: "Neue Beispielstraße 5",
      postal_code: "1030",
    },
  });
  expect(update.ok(), await update.text()).toBe(true);
  const sent = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      request.url().endsWith("/api/finance/creation/drafts"),
  );
  await page
    .getByRole("button", { name: "Entwurf speichern", exact: true })
    .click();
  const body = (await sent).postDataJSON();
  expect(body).not.toHaveProperty("recipient");
  expect(body).not.toHaveProperty("buyer_reference");
  expect(body).not.toHaveProperty("service_date");
  await expect(page).toHaveURL(/#\/invoice-editor\/[0-9a-f-]{36}$/);
  await expect(editor).toContainText("Neue Beispielstraße 5");
  await expect(editor).not.toContainText("Abweichende Freitextadresse 99");
  const draftId = page.url().split("/invoice-editor/")[1];
  const draft = await (
    await request.get(`/api/finance/creation/drafts/${draftId}`)
  ).json();
  expect(draft.recipient.customer_number).toBe(customerNumber);
  expect(draft.recipient.billing_address).toBe(
    "Abweichende Freitextadresse 99\n9999 Altstadt",
  );
  expect(draft.recipient.street).toBe("Neue Beispielstraße 5");
});

test("company invoice details have one form and preserve edits in other settings tabs", async ({
  page,
  request,
}) => {
  await request.patch("/api/settings", { data: { language: "de" } });
  const initial = await (
    await request.get("/api/finance/creation/settings")
  ).json();
  const finance = await (await request.get("/api/finance/settings")).json();
  const hiddenIssuerValues = {
    tax_id: "TEST-STEUER-1",
    endpoint_id: "preserved@example.test",
    endpoint_scheme: "EM",
    contact_name: "Fiktiver Verkäuferkontakt",
  };
  try {
    await request.patch("/api/finance/creation/settings", {
      data: {
        company_address: "Example street 1\n10115 Berlin",
        street: "",
        postal_code: "",
        city: "",
        country_code: "",
        ...hiddenIssuerValues,
      },
    });
    await page.goto("/#/finance-settings?tab=outgoing");
    await page
      .getByLabel("Erkennungsmodell", { exact: true })
      .selectOption("gpt-4.1-mini");
    await page.getByRole("tab", { name: "Firma", exact: true }).click();
    const creation = page.locator(".invoice-creation-settings");
    const company = page.locator(".finance-company-settings");
    await expect(
      company.getByRole("heading", {
        name: "Eigene Rechnungsdaten",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      creation.getByRole("heading", {
        name: "Eigene Rechnungsdaten",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(company).not.toContainText("Firmenname und E-Mail werden");
    await expect(creation).not.toContainText(
      "Entwürfe und Vorschauen verbrauchen",
    );

    await expect(
      company.getByLabel("Straße und Hausnummer", { exact: true }),
    ).toBeVisible();
    await expect(
      company.getByLabel("Eigenes Rechnungslogo hochladen", { exact: true }),
    ).toBeVisible();
    await expect(
      creation.locator(
        '[name="street"], [name="postal_code"], [name="city"], [name="country_code"], [name="logo"]',
      ),
    ).toHaveCount(0);
    await expect(page.locator('[name="company_name"]')).toHaveCount(1);
    await expect(page.locator('[name="company_email"]')).toHaveCount(1);
    await expect(page.locator('[name="company_address"]')).toHaveCount(0);
    for (const label of [
      "Weitere Steuerkennung",
      "Elektronische Adresse",
      "Adressschema",
      "Verkäuferkontakt",
    ])
      await expect(company.getByLabel(label, { exact: true })).toHaveCount(0);
    await expect(
      company.locator(
        '[name="tax_id"], [name="endpoint_id"], [name="endpoint_scheme"], [name="contact_name"]',
      ),
    ).toHaveCount(0);
    const vat = company.getByLabel("UID / USt-IdNr.", { exact: true });
    await expect(vat).toBeVisible();
    const website = await company
      .getByLabel("Website", { exact: true })
      .boundingBox();
    const email = await company.locator('[name="company_email"]').boundingBox();
    expect(website.y).toBeCloseTo((await vat.boundingBox()).y, 0);
    expect(website.height).toBeCloseTo(email.height, 0);
    expect(website.x).toBeCloseTo(email.x, 0);
    expect(website.width).toBeCloseTo(email.width, 0);
    await expect(page.locator("form form")).toHaveCount(0);
    await company
      .getByLabel("Firmenname", { exact: true })
      .fill("Invoice form company");
    await company
      .getByLabel("Firmen-E-Mail", { exact: true })
      .fill("invoice-form@example.test");
    await expect(
      creation.getByLabel("Bisherige Freitextadresse", { exact: true }),
    ).toHaveCount(0);
    await expect(creation.locator('[name="company_address"]')).toHaveCount(0);
    const companySaveRequest = page.waitForRequest(
      (request) =>
        request.method() === "PATCH" &&
        request.url().endsWith("/api/finance/creation/settings"),
    );
    await company
      .getByRole("button", {
        name: "Einstellungen speichern",
        exact: true,
      })
      .click();
    const companySaveBody = (await companySaveRequest).postDataJSON();
    expect(companySaveBody).not.toHaveProperty("company_address");
    for (const key of Object.keys(hiddenIssuerValues))
      expect(companySaveBody).not.toHaveProperty(key);
    await expect(
      page.getByText("Finanz-Einstellungen gespeichert.", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("tab", { name: "Ausgangsrechnung", exact: true })
      .click();
    await expect(
      page.getByLabel("Erkennungsmodell", { exact: true }),
    ).toHaveValue("gpt-4.1-mini");
    await page
      .getByRole("button", { name: "Einstellungen speichern", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await (await request.get("/api/finance/settings")).json())
            .company_name,
      )
      .toBe("Invoice form company");
    expect(
      (await (await request.get("/api/finance/settings")).json())
        .company_address,
    ).toBe("Example street 1\n10115 Berlin");
    await page
      .getByRole("tab", { name: "Rechnungserstellung", exact: true })
      .click();
    await creation
      .getByLabel("Bankname", { exact: true })
      .fill("Unsaved invoice bank");
    await page.getByRole("tab", { name: "Firma", exact: true }).click();
    await page
      .getByLabel("Firmenname", { exact: true })
      .fill("Company form company");
    await page
      .getByLabel("Firmen-E-Mail", { exact: true })
      .fill("company-form@example.test");
    await page
      .getByRole("button", { name: "Einstellungen speichern", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await (await request.get("/api/finance/settings")).json())
            .company_name,
      )
      .toBe("Company form company");
    await company
      .getByLabel("Inhaber / zusätzliche Namenszeile", { exact: true })
      .fill("Unsaved invoice owner");
    await page
      .getByRole("tab", { name: "Rechnungserstellung", exact: true })
      .click();
    await expect(company.getByLabel("Firmenname", { exact: true })).toHaveValue(
      "Company form company",
    );
    await expect(
      company.getByLabel("Firmen-E-Mail", { exact: true }),
    ).toHaveValue("company-form@example.test");
    await expect(creation.getByLabel("Bankname", { exact: true })).toHaveValue(
      "Unsaved invoice bank",
    );
    await creation
      .getByRole("button", {
        name: "Rechnungseinstellungen speichern",
        exact: true,
      })
      .click();
    await expect
      .poll(
        async () =>
          (await (await request.get("/api/finance/creation/settings")).json())
            .bank_name,
      )
      .toBe("Unsaved invoice bank");
    await expect(
      company.getByLabel("Inhaber / zusätzliche Namenszeile", { exact: true }),
    ).toHaveValue("Unsaved invoice owner");
    expect(
      (await (await request.get("/api/finance/creation/settings")).json())
        .owner_name,
    ).toBe(initial.owner_name);
    await page.getByRole("tab", { name: "Firma", exact: true }).click();
    await company
      .getByRole("button", { name: "Einstellungen speichern", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await (await request.get("/api/finance/creation/settings")).json())
            .owner_name,
      )
      .toBe("Unsaved invoice owner");
    const saved = await (
      await request.get("/api/finance/creation/settings")
    ).json();
    expect(saved.company_name).toBe("Company form company");
    expect(saved.company_email).toBe("company-form@example.test");
    expect(saved.company_address).toBe("Example street 1\n10115 Berlin");
    for (const [key, value] of Object.entries(hiddenIssuerValues))
      expect(saved[key]).toBe(value);
  } finally {
    await request.patch("/api/finance/creation/settings", {
      data: {
        company_name: initial.company_name,
        company_email: initial.company_email,
        company_address: initial.company_address,
        street: initial.street,
        postal_code: initial.postal_code,
        city: initial.city,
        country_code: initial.country_code,
        bank_name: initial.bank_name,
        owner_name: initial.owner_name,
        ...Object.fromEntries(
          Object.keys(hiddenIssuerValues).map((key) => [key, initial[key]]),
        ),
      },
    });
    await request.patch("/api/finance/settings", {
      data: { model: finance.model },
    });
  }
});

test("create a collective invoice from offers, preview, issue PDF/XML and record payment", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(180000);
  const prefix = `Rechnung UI ${testInfo.project.name} ${randomUUID()}`;
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await request.patch("/api/settings", { data: { language: "de" } });
  async function create(resource, data) {
    const response = await request.post("/api/" + resource, { data });
    expect(response.status(), await response.text()).toBe(201);
    return response.json();
  }
  const resetHiddenIssuer = await request.patch(
    "/api/finance/creation/settings",
    {
      data: {
        contact_name: "",
        endpoint_id: "",
        endpoint_scheme: "",
        tax_id: "",
      },
    },
  );
  expect(resetHiddenIssuer.ok(), await resetHiddenIssuer.text()).toBe(true);
  await page.goto("/#/finance-settings?tab=company");
  const companySettings = page.locator(".finance-company-settings");
  await expect(companySettings).toBeVisible();
  for (const [label, value] of Object.entries({
    Firmenname: "Fiktive Testberatung GmbH",
    "Inhaber / zusätzliche Namenszeile": "Erika Beispiel",
    "Straße und Hausnummer": "Beispielweg 1",
    Postleitzahl: "10115",
    Ort: "Berlin",
    Ländercode: "DE",
    "Firmen-E-Mail": "invoice@example.test",
    Telefon: "+49 30 000000",
    "UID / USt-IdNr.": "DE123456789",
  }))
    await companySettings.getByLabel(label, { exact: true }).fill(value);
  await companySettings
    .getByLabel("Eigenes Rechnungslogo hochladen", { exact: true })
    .setInputFiles({
      name: "testlogo.jpg",
      mimeType: logoFormats.jpeg.mime_type,
      buffer: Buffer.from(logoFormats.jpeg.data_base64, "base64"),
    });
  await companySettings
    .getByRole("button", { name: "Einstellungen speichern", exact: true })
    .click();
  await expect(
    page.getByText("Finanz-Einstellungen gespeichert.", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    companySettings.getByLabel("Firmenname", { exact: true }),
  ).toHaveValue("Fiktive Testberatung GmbH");
  await expect(
    companySettings.locator(".invoice-issuer-logo img"),
  ).toBeVisible();
  await page
    .getByRole("tab", { name: "Rechnungserstellung", exact: true })
    .click();
  const settings = page.locator(".invoice-creation-settings");
  await expect(settings).toBeVisible();
  await expect(
    settings.locator(
      '[name="company_name"], [name="company_email"], [name="logo"]',
    ),
  ).toHaveCount(0);
  for (const [label, value] of Object.entries({
    Bankname: "Fiktive Testbank",
    Kontoinhaber: "Fiktive Testberatung GmbH",
    IBAN: "DE09000000000000000001",
    BIC: "TESTDEFFXXX",
    "Standardzahlungsziel (Tage)": "14",
    "Standard-Steuersatz (%)": "19",
    Nummernpräfix: `UI-${testInfo.project.name}-`,
    "Anzahl Ziffern": "5",
    "Nächster Zählerwert": "1",
  }))
    await settings.getByLabel(label, { exact: true }).fill(value);
  await expect(settings.getByLabel("IBAN", { exact: true })).toHaveValue(
    "DE09 0000 0000 0000 0000 01",
  );
  await settings
    .getByRole("button", {
      name: "Rechnungseinstellungen speichern",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Rechnungseinstellungen gespeichert.", { exact: true }),
  ).toBeVisible();
  const legacyAddress = "Abweichende alte Adresse 99\n99999 Altstadt";
  const customer = await create("customers", {
    name: prefix,
    billing_address: legacyAddress,
  });
  const offers = [];
  for (const [index, amount] of [10000, 5000].entries()) {
    const service = await create("services", {
      name: `${prefix} Leistung ${index + 1}`,
    });
    const offer = await create("customer-services", {
      customer_id: customer.id,
      service_id: service.id,
      current_offered_price_minor: amount,
    });
    for (const status of ["pitched", "accepted"]) {
      const response = await request.post(
        `/api/customer-services/${offer.id}/status`,
        { data: { status } },
      );
      expect(response.ok(), await response.text()).toBe(true);
    }
    offers.push(offer);
  }
  await page.goto("/#/customers/" + customer.id);
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const profile = page.getByRole("dialog", { name: "Bearbeiten", exact: true });
  await expect(profile.locator('[name="billing_address"]')).toHaveCount(0);
  for (const [label, value] of Object.entries({
    Kundennummer: "K-UI-" + testInfo.project.name,
    "Straße und Hausnummer": "Musterstraße 2",
    Postleitzahl: "20095",
    Ort: "Hamburg",
    Ländercode: "DE",
    "E-Mail für Rechnungen": "buyer@example.test",
    "UID / USt-IdNr.": "DE987654321",
    "Elektronische Adresse": "buyer@example.test",
    Adressschema: "EM",
    "Käuferreferenz (BT-10)": "UI-ORDER-1",
  }))
    await profile.getByLabel(label, { exact: true }).fill(value);
  const profileSaveRequest = page.waitForRequest(
    (request) =>
      request.method() === "PATCH" &&
      request.url().endsWith(`/api/customers/${customer.id}`),
  );
  await profile.getByRole("button", { name: "Speichern", exact: true }).click();
  expect((await profileSaveRequest).postDataJSON()).not.toHaveProperty(
    "billing_address",
  );
  await expect(profile).toHaveCount(0);
  expect(
    (await (await request.get(`/api/customers/${customer.id}`)).json())
      .billing_address,
  ).toBe(legacyAddress);
  await expect(page.locator("#main")).toContainText("Musterstraße 2");
  await expect(page.locator("#main")).not.toContainText(
    "Abweichende alte Adresse 99",
  );
  await page
    .getByRole("link", { name: "Rechnung erstellen", exact: true })
    .click();
  await expect(page.getByLabel("Rechnungskunde", { exact: true })).toHaveValue(
    customer.id,
  );
  await expect(page.locator(".invoice-editor")).toContainText("Musterstraße 2");
  await expect(page.locator(".invoice-editor")).not.toContainText(
    "Abweichende alte Adresse 99",
  );
  await page.getByLabel("Betreff", { exact: true }).fill(prefix);
  await page
    .getByLabel("Leistungsdatum von", { exact: true })
    .fill("2026-11-16");
  await page
    .getByLabel("Leistungsdatum bis", { exact: true })
    .fill("2026-11-16");
  await expect(
    page.locator(
      '.invoice-editor [name="recipient"], .invoice-editor [name="customer_number"], .invoice-editor [name="billing_address"], .invoice-editor [name="street"], .invoice-editor [name="endpoint_id"], .invoice-editor [name="buyer_reference"]',
    ),
  ).toHaveCount(0);
  await expect(page.getByLabel("Leistungsdatum", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", {
      name: "Anschrift im Kundenprofil speichern",
      exact: true,
    }),
  ).toHaveCount(0);
  for (const offer of offers) {
    await page
      .getByLabel("Weiteres Angebot übernehmen", { exact: true })
      .selectOption(offer.id);
    await page
      .getByRole("button", { name: "Angebot übernehmen", exact: true })
      .click();
  }
  await expect(page.locator(".invoice-line")).toHaveCount(2);
  const items = page.getByRole("table", { name: "Rechnungspositionen" });
  await expect(items.locator("tbody tr")).toHaveCount(2);
  await expect(items.locator("tbody a")).toHaveCount(0);
  await expect(items).not.toContainText("Preisvorschlag");
  await page
    .locator(".invoice-line")
    .first()
    .getByLabel("Menge", { exact: true })
    .fill("1,5");
  await page
    .getByLabel("E-Rechnung zusätzlich erstellen", { exact: true })
    .check();
  const total = page.locator(".invoice-totals strong");
  await expect(total).toContainText("238,00");
  await page
    .getByRole("button", { name: "Entwurf speichern", exact: true })
    .click();
  await expect(page).toHaveURL(/#\/invoice-editor\/[0-9a-f-]{36}$/);
  const draftId = page.url().split("/invoice-editor/")[1];
  const config = await (
    await request.get("/api/finance/creation/settings")
  ).json();
  expect(config.next_number).toBe(1);
  expect(config.iban).toBe("DE09000000000000000001");
  for (const key of [
    "contact_name",
    "endpoint_id",
    "endpoint_scheme",
    "tax_id",
  ])
    expect(config[key]).toBe("");
  await page.goto("/#/invoices");
  await expect(
    page.getByRole("link", { name: prefix, exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: prefix, exact: true }).click();
  await expect(page.locator(".invoice-line")).toHaveCount(2);
  // Reopening the draft recalculates the total and moves the preview button.
  await expect(total).toContainText("238,00");
  const previewPath = `/api/finance/creation/drafts/${draftId}/preview`;
  const opening = page
    .context()
    .waitForEvent(
      "request",
      (r) => r.url().endsWith(previewPath) && r.isNavigationRequest(),
    );
  const popup = page.waitForEvent("popup");
  await page
    .getByRole("button", { name: "Vorschau ansehen", exact: true })
    .click();
  await opening;
  await (await popup).close();
  await expect(
    page.getByRole("link", { name: "PDF-Vorschau öffnen" }),
  ).toHaveCount(0);
  const preview = await request.get(
    `/api/finance/creation/drafts/${draftId}/preview`,
  );
  expect(preview.ok(), await preview.text()).toBe(true);
  expect((await preview.body()).subarray(0, 5).toString()).toBe("%PDF-");
  mkdirSync("artifacts/screenshots", { recursive: true });
  await page.screenshot({
    path: `artifacts/screenshots/${testInfo.project.name}-invoice-editor.png`,
    fullPage: true,
  });
  await page
    .getByRole("button", {
      name: "Rechnung verbindlich erstellen",
      exact: true,
    })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Verbindlich erstellen", exact: true })
    .click();
  await expect(page).toHaveURL(/#\/invoices\/[0-9a-f-]{36}$/, {
    timeout: 120000,
  });
  const invoiceId = page.url().split("/invoices/")[1];
  const invoiceURL = "/api/finance/invoices/" + invoiceId;
  const createdInvoice = await (await request.get(invoiceURL)).json();
  const pdfName = `${createdInvoice.invoice_number}_${prefix.replaceAll(" ", "_")}_${createdInvoice.invoice_date}.pdf`;
  expect(createdInvoice.file_name).toBe(pdfName);
  await expect(page.locator("#main")).toContainText("Musterstraße 2");
  await expect(page.locator("#main")).not.toContainText(
    "Abweichende alte Adresse 99",
  );
  const xml = await request.get(`/api/finance/invoices/${invoiceId}/xml`);
  expect(xml.ok(), await xml.text()).toBe(true);
  expect(await xml.text()).toContain("Musterstraße 2");
  expect(await xml.text()).not.toContain("Abweichende alte Adresse 99");
  expect(await xml.text()).toContain(
    '<cbc:EndpointID schemeID="EM">invoice@example.test</cbc:EndpointID>',
  );
  expect(await xml.text()).toContain(
    "<cac:Contact><cbc:Name>Erika Beispiel</cbc:Name>",
  );
  await expect(
    page.getByRole("link", {
      name: "E-Rechnung herunterladen (XML)",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Bearbeiten", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Erneut verarbeiten", exact: true }),
  ).toHaveCount(0);
  for (const [name, suffix] of [
    ["PDF herunterladen", ".pdf"],
    ["E-Rechnung herunterladen (XML)", ".xml"],
  ]) {
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("link", { name, exact: true }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(new RegExp(`${suffix}$`));
    if (suffix === ".pdf") expect(download.suggestedFilename()).toBe(pdfName);
    expect(await download.failure()).toBeNull();
  }
  await page.getByRole("radio", { name: "Bezahlt", exact: true }).check();
  await expect(
    page.getByRole("radio", { name: "Bezahlt", exact: true }),
  ).toBeChecked();
  const invoice = await (await request.get(invoiceURL)).json();
  expect(invoice.status).toBe("paid");
  expect(invoice.total_amount_minor).toBe(23800);
  expect(invoice.customer_service_ids.sort()).toEqual(
    offers.map((offer) => offer.id).sort(),
  );
  for (const offer of offers) {
    const result = await (
      await request.get(`/api/finance/invoices?customer_service_id=${offer.id}`)
    ).json();
    expect(result.items.map((row) => row.id)).toContain(invoiceId);
    await page.goto("/#/relationships/" + offer.id);
    await expect(
      page.getByRole("link", { name: invoice.invoice_number, exact: true }),
    ).toBeVisible();
  }
  await page.goto("/#/invoices/" + invoiceId);
  await request.patch("/api/settings", { data: { language: "en" } });
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Download e-invoice (XML)", exact: true }),
  ).toBeVisible();
  const issued = await (
    await request.get(`/api/finance/creation/drafts/${draftId}`)
  ).json();
  expect(issued.language).toBe("de");
  await page.setViewportSize({ width: 375, height: 900 });
  await page.screenshot({
    path: `artifacts/screenshots/${testInfo.project.name}-invoice-issued-mobile.png`,
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  const remove = page.getByRole("button", {
    name: "Delete invoice",
    exact: true,
  });
  const dialog = page.getByRole("dialog", { name: "Delete invoice?" });
  await remove.click();
  await expect(dialog).toContainText(invoice.invoice_number);
  await expect(dialog).toContainText("External PDF copies");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect((await request.get(invoiceURL)).status()).toBe(200);
  await remove.click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/#\/invoices(?:\?|$)/);
  expect((await request.get(invoiceURL)).status()).toBe(404);
  expect(pageErrors).toEqual([]);
  await request.patch("/api/settings", { data: { language: "de" } });
});

test("invoice lines stay in one row with keyboard entry, totals, menus and drag sorting", async ({
  page,
  request,
}, testInfo) => {
  await request.patch("/api/settings", { data: { language: "de" } });
  const customer = await (
    await request.post("/api/customers", {
      data: { name: "Tabelle " + randomUUID() },
    })
  ).json();
  await page.setViewportSize({ width: 1600, height: 980 });
  await page.goto("/#/invoice-editor?customer_id=" + customer.id);
  const items = page.getByRole("table", { name: "Rechnungspositionen" });
  const rows = items.locator(".invoice-line");
  const first = rows.first();
  const byName = (row, name) => row.locator('[name="' + name + '"]');
  const title = byName(first, "name");
  await title.fill("Redaktion");
  await title.press("Tab");
  await expect(byName(first, "quantity")).toBeFocused();
  await byName(first, "quantity").fill("3");
  await byName(first, "unit_price").fill("100,00");
  await byName(first, "tax_category").selectOption("AE");
  await expect(byName(first, "line_total")).toHaveValue("300,00");
  await byName(first, "line_total").fill("100,00");
  await expect(byName(first, "unit_price")).toHaveValue("33,3333");
  await expect(page.locator(".invoice-totals")).toContainText("100,00");
  await expect(first.locator("tr")).toHaveCount(1);
  await expect(
    first.getByRole("button", { name: "Positionsdetails" }),
  ).toHaveCount(0);
  await expect(
    first.locator('[name="description"], [name="tax_reason"]'),
  ).toHaveCount(0);
  await title.press("Enter");
  await expect(rows).toHaveCount(2);
  const second = rows.nth(1);
  await expect(byName(second, "name")).toBeFocused();
  await byName(second, "name").fill("Recherche");
  await byName(second, "unit_price").fill("40");
  const menu = (row) => row.getByRole("button", { name: "Positionsmenü" });
  const action = async (row, name) => {
    await menu(row).click();
    await row.getByRole("menuitem", { name }).click();
  };
  await menu(first).click();
  await page.keyboard.press("Escape");
  await expect(menu(first)).toBeFocused();
  await action(first, "Position duplizieren");
  await expect(rows).toHaveCount(3);
  await expect(byName(second, "name")).toHaveValue("Redaktion");
  await expect(byName(second, "tax_category")).toHaveValue("AE");
  await action(second, "Position nach unten");
  await expect(byName(second, "name")).toHaveValue("Recherche");
  await action(second, "Position nach oben");
  await expect(title).toHaveValue("Recherche");
  await action(second, "Position entfernen");
  await expect(rows).toHaveCount(2);
  await first.locator(".invoice-grip").dragTo(second.locator(".invoice-grip"));
  await expect(title).toHaveValue("Redaktion");
  await expect(byName(first, "line_total")).toHaveValue("100,00");
  await page.getByRole("button", { name: "Entwurf speichern" }).click();
  await expect(page).toHaveURL(/#\/invoice-editor\/[0-9a-f-]{36}$/);
  await page.reload();
  await expect(title).toHaveValue("Redaktion");
  await expect(byName(second, "name")).toHaveValue("Recherche");
  for (let i = 2; i < 10; i++) await action(first, "Position duplizieren");
  await expect(rows).toHaveCount(10);
  await expect(items.locator("tbody tr")).toHaveCount(10);
  const heights = await rows.evaluateAll((elements) =>
    elements.map((node) => node.getBoundingClientRect().height),
  );
  for (const height of heights) {
    expect(height).toBeGreaterThanOrEqual(48);
    expect(height).toBeLessThanOrEqual(56);
  }
  await expect(byName(first, "line_total")).toHaveValue("100,00");
  await items.screenshot({ path: testInfo.outputPath("ten-lines.png") });
  await byName(first, "quantity").fill("1000");
  await byName(first, "line_total").fill("0,01");
  await expect(page.locator(".invoice-totals")).toContainText(
    "vier Nachkommastellen",
  );
  await byName(first, "unit_price").fill("1");
  await expect(byName(first, "line_total")).toHaveValue("1000,00");
});

test("exempt lines share a required reason outside the table and keep existing draft descriptions", async ({
  page,
  request,
}) => {
  await request.patch("/api/settings", { data: { language: "de" } });
  const customer = await (
    await request.post("/api/customers", {
      data: { name: "Befreiung " + randomUUID() },
    })
  ).json();
  const item = {
    name: "Redaktion",
    description: "Bestehende Beschreibung",
    unit_price: "100.00",
    tax_category: "E",
    tax_reason: "Bisheriger Grund\nZweite Zeile",
  };
  const created = await request.post("/api/finance/creation/drafts", {
    data: { customer_id: customer.id, items: [item] },
  });
  expect(created.status(), await created.text()).toBe(201);
  const draft = await created.json();
  await page.goto("/#/invoice-editor/" + draft.id);
  const table = page.getByRole("table", { name: "Rechnungspositionen" });
  const category = table.getByLabel("Steuerbehandlung");
  const reason = page.getByLabel("Grund für die Steuerbefreiung");
  await expect(reason).toHaveValue(item.tax_reason);
  await expect(reason).toHaveJSProperty("required", true);
  await reason.fill("");
  await expect(page.locator(".invoice-totals")).toContainText(
    "Bitte einen Grund für die Steuerbefreiung angeben.",
  );
  await category.selectOption("AE");
  await expect(reason).toBeHidden();
  await expect(reason).toBeDisabled();
  await expect(page.locator(".invoice-totals strong")).toContainText("100,00");
  await category.selectOption("E");
  await expect(reason).toBeVisible();
  await table.getByRole("button", { name: "Positionsmenü" }).click();
  await table.getByRole("menuitem", { name: "Position duplizieren" }).click();
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(table.locator('[name="tax_reason"]')).toHaveCount(0);
  await reason.fill("Gemeinsamer Grund");
  await expect(page.locator(".invoice-totals strong")).toContainText("200,00");
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      response.url().endsWith("/drafts/" + draft.id),
  );
  await page.getByRole("button", { name: "Entwurf speichern" }).click();
  const updated = await (await saved).json();
  expect(updated.items).toHaveLength(2);
  for (const line of updated.items) {
    expect(line.description).toBe(item.description);
    expect(line.tax_reason).toBe("Gemeinsamer Grund");
  }
  await category.last().selectOption("S");
  await expect(reason).toBeVisible();
  const first = table.locator(".invoice-line").first();
  await first.getByRole("button", { name: "Positionsmenü" }).click();
  await first.getByRole("menuitem", { name: "Position entfernen" }).click();
  await expect(reason).toBeHidden();
  await expect(reason).toBeDisabled();
});

test("the compact recipient shows only relevant warnings and edits the customer without losing lines", async ({
  page,
  request,
}) => {
  await request.patch("/api/settings", { data: { language: "de" } });
  const name = "Empfänger " + randomUUID().slice(0, 8);
  const customer = await (
    await request.post("/api/customers", {
      data: {
        name,
        street: "Testweg 1",
        postal_code: "1010",
        city: "Wien",
        country_code: "AT",
        tax_id: "TEST-ALTERNATIVE",
      },
    })
  ).json();
  const person = await (
    await request.post("/api/employees", {
      data: { name: "Alex Beispiel", customer_id: customer.id },
    })
  ).json();
  await page.goto("/#/invoice-editor?customer_id=" + customer.id);
  const section = page.locator(".invoice-recipient");
  const warning = section.locator(".oj-alert");
  await expect(section).toContainText("Testweg 1, 1010 Wien, AT");
  await section
    .getByLabel("Ansprechpartner", { exact: true })
    .selectOption(person.id);
  const height = (await section.boundingBox()).height;
  expect(height).toBeGreaterThanOrEqual(120);
  expect(height).toBeLessThanOrEqual(150);
  await expect(warning).toBeHidden();
  await expect(section.getByText("E-Mail für Rechnungen")).toHaveCount(0);
  const extra = section.getByText("TEST-ALTERNATIVE");
  await expect(extra).toBeHidden();
  await section.getByText("Weitere Empfängerdaten").click();
  await expect(extra).toBeVisible();
  await section.getByText("Weitere Empfängerdaten").click();
  await page
    .getByLabel("Bezeichnung", { exact: true })
    .fill("Ungespeicherte Beratung");
  await page.getByLabel("Steuerbehandlung", { exact: true }).selectOption("AE");
  await expect(warning).toBeHidden();
  const electronic = page.getByLabel("E-Rechnung zusätzlich erstellen");
  await electronic.check();
  await expect(warning).toContainText("UID / USt-IdNr.");
  await expect(warning).toContainText("Käuferreferenz (BT-10)");
  await expect(warning).toContainText("Elektronische Adresse");
  await electronic.uncheck();
  await expect(warning).toBeHidden();
  await section.getByRole("button", { name: "Bearbeiten" }).click();
  const dialog = page.getByRole("dialog", { name: "Bearbeiten" });
  await dialog.getByLabel("Name", { exact: true }).fill(name + " GmbH");
  await dialog
    .getByLabel("UID / USt-IdNr.", { exact: true })
    .fill("ATU12345678");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(
    section.locator('[name="customer_id"] option:checked'),
  ).toHaveText(name + " GmbH");
  await expect(section).toContainText("ATU12345678");
  await expect(
    section.getByLabel("Ansprechpartner", { exact: true }),
  ).toHaveValue(person.id);
  await expect(warning).toBeHidden();
  await expect(page.getByLabel("Bezeichnung", { exact: true })).toHaveValue(
    "Ungespeicherte Beratung",
  );
  await page.getByRole("button", { name: "Entwurf speichern" }).click();
  await expect(page).toHaveURL(/#\/invoice-editor\/[0-9a-f-]{36}$/);
  await page.reload();
  await expect(section).toContainText("ATU12345678");
  await expect(
    section.getByLabel("Ansprechpartner", { exact: true }),
  ).toHaveValue(person.id);
});

test("invoice layout keeps compact rows alongside totals and stacks on small screens", async ({
  page,
  request,
}) => {
  await request.patch("/api/settings", { data: { language: "de" } });
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto("/#/invoice-editor");
  const editor = page.locator(".invoice-editor");
  const sheet = editor.locator(".invoice-sheet");
  const sidebar = editor.locator(".invoice-sidebar");
  const total = sidebar.locator(".invoice-totals strong");
  await expect(total).toBeVisible();
  await expect(editor).toHaveCSS("max-width", "1600px");
  await expect(editor).toHaveCSS("column-gap", "24px");
  await expect(total).toHaveCSS("font-size", "30px");
  await expect(total).toHaveCSS("font-weight", "600");
  await expect(sheet.locator('[name="subject"]')).toHaveCSS("height", "36px");
  await expect(sheet.locator(".oj-panel")).toHaveCount(0);
  for (const width of [1920, 1440, 1280, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 960 });
    const main = await sheet.boundingBox();
    const side = await sidebar.boundingBox();
    if (width >= 1280) {
      expect(side.width).toBe(320);
      expect(Math.abs(side.x - main.x - main.width - 24)).toBeLessThan(1);
      expect(Math.abs(side.y - main.y)).toBeLessThan(1);
    } else expect(side.y).toBeGreaterThan(main.y + main.height);
    if (width >= 1024) {
      const size = await page.locator(".invoice-line-main").boundingBox();
      expect(size.height).toBeGreaterThanOrEqual(48);
      expect(size.height).toBeLessThanOrEqual(56);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
});
