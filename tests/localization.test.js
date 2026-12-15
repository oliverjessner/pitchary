import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import english, { catalogs } from "../public/js/locales/en.js";
import messages from "../public/js/locales/messages.js";
import pdf from "../public/js/locales/pdf.js";
import {
  invoiceTranslator,
  languages,
  localeFor,
  translate,
  translateMessage,
} from "../public/js/translate.js";
import { getLanguage, getLocale, t } from "../public/js/i18n.js";

const placeholders = (text) =>
  [
    ...new Set([...text.matchAll(/\{([a-zA-Z][\w]*)\}/g)].map((m) => m[1])),
  ].sort();

test("German is the default and supported languages have explicit formatting locales", () => {
  assert.deepEqual(languages, ["de", "en"]);
  assert.equal(getLanguage(), "de");
  assert.equal(getLocale(), "de-AT");
  assert.equal(localeFor("de"), "de-AT");
  assert.equal(localeFor("en"), "en-GB");
  assert.equal(t("Kunden"), "Kunden");
  assert.equal(translate("Kunden", "en"), "Customers");
});

test("all authored literal translation calls have English catalog entries", () => {
  const directory = new URL("../public/js/", import.meta.url);
  const missing = [];
  let calls = 0;
  for (const file of readdirSync(directory).filter((name) =>
    name.endsWith(".js"),
  )) {
    const source = readFileSync(new URL(file, directory), "utf8");
    for (const match of source.matchAll(/\bt\(\s*("(?:\\.|[^"\\])*")/g)) {
      const key = JSON.parse(match[1]);
      calls++;
      if (
        !Object.hasOwn(english, key) &&
        !Object.hasOwn(messages.en, key) &&
        !Object.hasOwn(messages.en, key + "_other")
      )
        missing.push({ file, key });
    }
  }
  assert.ok(calls > 100, "The completeness check must cover the authored UI.");
  assert.deepEqual(missing, []);
});

test("every catalog translation retains its named parameters", () => {
  const shared = new Map();
  for (const [catalog, entries] of Object.entries(catalogs)) {
    assert.ok(
      Object.keys(entries).length,
      `${catalog} must contain translations`,
    );
    for (const [source, translated] of Object.entries(entries)) {
      if (shared.has(source))
        assert.equal(
          translated,
          shared.get(source),
          `Conflicting shared key: ${source}`,
        );
      shared.set(source, translated);
      assert.equal(typeof translated, "string", `${catalog}: ${source}`);
      assert.ok(translated.length, `${catalog}: ${source}`);
      assert.equal(translate(source, "de"), source);
      assert.equal(translate(source, "en"), translated);
      assert.deepEqual(
        placeholders(translated),
        placeholders(source),
        `${catalog}: ${source}`,
      );
    }
  }
});

test("named UI and PDF keys cover both languages with matching parameters and plural forms", () => {
  for (const { de, en } of [messages, pdf]) {
    assert.deepEqual(Object.keys(de).sort(), Object.keys(en).sort());
    for (const [key, text] of Object.entries(de)) {
      assert.ok(text && en[key], key);
      assert.deepEqual(placeholders(text), placeholders(en[key]), key);
      if (key.endsWith("_one") || key.endsWith("_other")) {
        const base = key.replace(/_(one|other)$/, "");
        assert.ok(de[base + "_one"] && de[base + "_other"], base);
        assert.ok(placeholders(text).includes("count"), key);
      }
    }
  }
});

test("i18next selects plural forms before applying regional number formatting", () => {
  assert.equal(translate("customer.count", "de", { count: 1 }), "1 Kunde");
  assert.equal(translate("customer.count", "en", { count: 0 }), "0 customers");
  assert.equal(translate("person.count", "en", { count: 1 }), "1 person");
  assert.equal(
    translate("person.count", "en", { count: 1234 }),
    "1,234 people",
  );
  assert.equal(translate("duration.days", "de", { count: 1.5 }), "1,5 Tage");
  assert.equal(translate("duration.days", "en", { count: 1.5 }), "1.5 days");
  assert.equal(
    translate("duration.months", "unknown", { count: 1 }),
    "1 Monat",
  );
  assert.equal(translate("invoice.expenses", "en", { count: 1 }), "1 expense");
  assert.equal(translate("invoice.revenue", "de", { count: 2 }), "2 Einnahmen");
});

test("PDF labels stay bound to the document language across other translations", () => {
  const en = invoiceTranslator("en");
  const de = invoiceTranslator("de");
  assert.equal(en("units.C62"), "Item");
  assert.equal(translate("Kunden", "de"), "Kunden");
  assert.equal(en("page", { page: 2, total: 3 }), "Page 2 of 3");
  assert.equal(de("page", { page: 2, total: 3 }), "Seite 2 von 3");
  assert.equal(invoiceTranslator("fr")("draft"), "ENTWURF");
  assert.equal(getLanguage(), "de");
});

test("interpolation cannot change i18next options or evaluate customer input", () => {
  const name = "A & B <img> $t(Kunden) {count} {{name}} $&";
  assert.equal(
    translate("Logo von {name}", "en", {
      name,
      count: 3,
      lng: "de",
      ns: "pdf",
      returnObjects: true,
    }),
    "Logo of " + name,
  );
  assert.equal(
    translateMessage(name + ": Text erwartet.", "en"),
    name + ": Text is required.",
  );
  assert.equal(translate("Text: $t(Kunden)", "en"), "Text: $t(Kunden)");
});

test("translation interpolates values once and safely falls back to the source", () => {
  const name = "Kunden & Söhne $& <img> {count}";
  assert.equal(
    translate("Logo von {name}", "en", { name, count: 4 }),
    "Logo of " + name,
  );
  assert.equal(
    translate("Logo von {name}", "de", { name }),
    "Logo von " + name,
  );
  assert.equal(translate("Logo von {name}", "en"), "Logo of {name}");
  assert.equal(
    translate("Neuer Quelltext {name}", "en", { name: "Anna" }),
    "Neuer Quelltext Anna",
  );
  assert.equal(translate("Kunden", "unknown"), "Kunden");
  for (const source of ["constructor", "__proto__", "toString", "Unbekannt"]) {
    assert.equal(translate(source, "en"), source);
    assert.equal(translateMessage(source, "en"), source);
  }
});

test("controlled API errors translate exact messages and preserve template substitutions", () => {
  assert.equal(
    translateMessage("Ungültige E-Mail-Adresse.", "en"),
    "Invalid email address.",
  );
  assert.equal(
    translateMessage("name.*[x]$&: Text erwartet.", "en"),
    "name.*[x]$&: Text is required.",
  );
  assert.equal(
    translateMessage("Feld user_supplied_key ist hier nicht änderbar.", "en"),
    "The user_supplied_key field cannot be changed here.",
  );
  assert.equal(
    translateMessage("Statuswechsel open → rejected ist nicht erlaubt.", "en"),
    "The status change open → rejected is not allowed.",
  );
  assert.equal(
    translateMessage(
      "OpenAI-Anfrage fehlgeschlagen (HTTP 429). Schlüssel und Kontingent prüfen.",
      "en",
    ),
    "The OpenAI request failed (HTTP 429). Check the API key and quota.",
  );
  assert.equal(
    translateMessage(
      "Die Quelldatenbank enthält einen ungültigen Wert im Feld customer_name.",
      "en",
    ),
    "The source database contains an invalid value in the customer_name field.",
  );
  for (const message of [
    "Unveränderter Kundentext",
    "Vorwort: Ungültige E-Mail-Adresse.",
    "Ungültige E-Mail-Adresse. Nachwort",
    "<script>alert('Kunden')</script>",
    "3 Tage",
    "€100 · Einmalig",
  ]) {
    assert.equal(translateMessage(message, "en"), message);
  }
  assert.equal(
    translateMessage("Ungültige E-Mail-Adresse.", "de"),
    "Ungültige E-Mail-Adresse.",
  );
  assert.equal(translateMessage(null, "en"), null);
  assert.equal(translateMessage(undefined, "en"), undefined);
});
