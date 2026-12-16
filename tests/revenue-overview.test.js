import { test } from "node:test";
import assert from "node:assert/strict";
import { revenueOverview } from "../src/business/revenue-overview.js";
import { buildApp } from "../src/server/app.js";
import { demoCustomerLogo } from "../scripts/demo-assets.js";

const invoice = (id, name, amount, fields = {}) => ({
  id,
  counterparty_name: name,
  total_amount_minor: amount,
  currency: "EUR",
  category: "revenue",
  invoice_date: "2026-10-01",
  invoice_number: id,
  due_date: null,
  status: "open",
  is_overdue: false,
  ...fields,
});
const report = (rows, filters = {}) => revenueOverview(rows, filters, "2026");

test("year, currency and category scope every metric and detail, without a ranking limit", () => {
  const rows = [
    invoice("A", "Alpha", 4000, { invoice_date: "2026-11-01" }),
    invoice("A2", "ALPHA", 6000, { currency: "USD" }),
    invoice("A3", "Alpha", -500),
    invoice("B", "Beta", 9000, { status: "paid" }),
    invoice("C", "Gamma", 500),
    invoice("D", "Delta", 400),
    invoice("E", "Epsilon", 600),
    invoice("A4", "Alpha", 2300, { invoice_date: "2025-01-01" }),
    invoice("U", null, 500, { invoice_date: null }),
    invoice("P", "Supplier", 8000, {
      category: "payable",
      currency: "GBP",
      invoice_date: "2024-12-31",
    }),
  ];
  const before = structuredClone(rows);
  const result = report(rows);
  assert.equal(result.currency, "EUR");
  assert.deepEqual(result.currencies, ["EUR", "GBP", "USD"]);
  assert.deepEqual(result.years, ["2026", "2025", "2024"]);
  assert.deepEqual(result.total, {
    invoice_count: 6,
    total_amount_minor: 14000,
  });
  assert.deepEqual(result.open, { invoice_count: 5, total_amount_minor: 5000 });
  assert.deepEqual(result.overdue, { invoice_count: 0, total_amount_minor: 0 });
  assert.deepEqual(
    result.items.map((row) => row.name),
    ["Beta", "Alpha", "Epsilon", "Gamma", "Delta"],
  );
  const alpha = result.items[1];
  assert.equal(alpha.last_invoice_date, "2026-11-01");
  assert.equal(alpha.invoice_count, 2);
  assert.equal(alpha.share, 0.25);
  assert.deepEqual(
    alpha.invoices.map((row) => row.id),
    ["A", "A3"],
  );
  const all = report(rows, { year: "all" });
  assert.equal(all.total.total_amount_minor, 16800);
  assert.equal(
    all.items.find((row) => row.name === null).last_invoice_date,
    null,
  );
  const usd = report(rows, { currency: "USD" });
  assert.deepEqual(usd.total, { invoice_count: 1, total_amount_minor: 6000 });
  assert.equal(usd.items[0].invoices[0].id, "A2");
  const empty = report(rows, { currency: "USD", category: "payable" });
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.currencies, result.currencies);
  assert.deepEqual(empty.years, result.years);
  assert.equal(empty.currency, "USD");
  assert.deepEqual(rows, before);
});

test("mixed reports keep totals, shares and invoice details separate for each currency", () => {
  const rows = [
    invoice("A1", "Alpha", 3000, { currency: "USD", status: "paid" }),
    invoice("A2", "Alpha", 1000, { is_overdue: true }),
    invoice("B", "Beta", 3000),
    invoice("C", "Gamma", 1000, { currency: "USD" }),
    invoice("D", "Delta", 2000, {
      currency: "CHF",
      invoice_date: "2025-01-01",
    }),
    invoice("P", "Supplier", 500, { currency: "GBP", category: "payable" }),
  ];
  const filters = { currency: "mixed" };
  const mixed = report(rows, filters);
  assert.equal(mixed.currency, "mixed");
  assert.deepEqual(mixed.currencies, ["CHF", "EUR", "GBP", "USD"]);
  assert.deepEqual(mixed.years, ["2026", "2025"]);
  for (const key of ["total", "open", "overdue"])
    assert.equal(Object.hasOwn(mixed, key), false);
  assert.deepEqual(
    mixed.by_currency.map(({ currency }) => currency),
    ["EUR", "USD"],
  );
  const [eur, usd] = mixed.by_currency;
  assert.deepEqual(eur.total, { invoice_count: 2, total_amount_minor: 4000 });
  assert.deepEqual(usd.open, { invoice_count: 1, total_amount_minor: 1000 });
  assert.equal(eur.items[1].share, 0.25);
  assert.equal(usd.items[0].share, 0.75);
  assert.deepEqual(
    eur.items[1].invoices.map((row) => row.id),
    ["A2"],
  );
  assert.deepEqual(
    usd.items[0].invoices.map((row) => row.id),
    ["A1"],
  );
  for (const status of ["all", "open", "overdue"]) {
    const result = report(rows, { ...filters, status });
    const expected = ["EUR", "USD"].map((currency) => {
      const { total, open, overdue, items } = report(rows, {
        currency,
        status,
      });
      return { currency, total, open, overdue, items };
    });
    assert.deepEqual(result.by_currency, expected);
  }
  assert.deepEqual(
    report(rows, { ...filters, year: "all" }).by_currency.map(
      (row) => row.currency,
    ),
    ["CHF", "EUR", "USD"],
  );
  assert.deepEqual(report(rows, { ...filters, year: "2024" }).by_currency, []);
});

test("supplier groups normalize names, preserve distinct CRM identities and handle a net zero total", () => {
  const rows = [
    invoice("A", "Äudit Studio", 4000),
    invoice("B", " A\u0308UDIT  STUDIO ", -500),
    invoice("C", "Äudit Studio", 1500, { customer_id: "one" }),
    invoice("D", "Äudit Studio", -5000, { customer_id: "two" }),
  ].map((row) => ({ ...row, category: "payable", currency: "CHF" }));
  const result = report(rows, { category: "payable" });
  assert.equal(result.currency, "CHF");
  assert.equal(result.total.total_amount_minor, 0);
  assert.deepEqual(
    result.items.map(({ customer_id, total_amount_minor, share }) => [
      customer_id,
      total_amount_minor,
      share,
    ]),
    [
      [null, 3500, null],
      ["one", 1500, null],
      ["two", -5000, null],
    ],
  );
});

test("invalid filters and unsafe sums are rejected, with no cross-currency overflow", () => {
  const empty = report([]);
  assert.deepEqual(empty.total, { invoice_count: 0, total_amount_minor: 0 });
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.currencies, ["EUR"]);
  for (const filters of [
    { year: "bad" },
    { year: "0000" },
    { currency: "all" },
    { status: "paid" },
    { category: "other" },
  ])
    assert.throws(() => report([], filters), { status: 422 });
  const first = invoice("A", "A", Number.MAX_SAFE_INTEGER);
  assert.throws(() => report([first, invoice("B", "B", 1)]), { status: 422 });
  const rows = [first, invoice("B", "B", 1, { currency: "USD" })];
  assert.equal(report(rows).total.total_amount_minor, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(
    report(rows, { currency: "mixed" }).by_currency.map(
      (row) => row.total.total_amount_minor,
    ),
    [Number.MAX_SAFE_INTEGER, 1],
  );
  assert.throws(
    () => report([...rows, invoice("C", "C", 1)], { currency: "mixed" }),
    { status: 422 },
  );
});

test("API applies corrections, returns compact rows and uses the Vienna due-date boundary for both tabs", async (t) => {
  const app = await buildApp({
    databasePath: ":memory:",
    clock: () => "2026-10-01T22:30:00.000Z",
    financeOptions: { watchEnabled: false },
  });
  t.after(() => app.close());
  const customer = app.crm.createEntity("customers", {
    name: "Corrected identity",
    logo: demoCustomerLogo,
  });
  const get = async (filters) => {
    const response = await app.inject(
      "/api/finance/revenue-overview?" + new URLSearchParams(filters),
    );
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  };
  for (const category of ["revenue", "payable"]) {
    const row = app.finance.record({
      category: category === "revenue" ? "payable" : "revenue",
      counterparty_name: "Source",
      invoice_date: "2025-12-01",
      currency: "USD",
      total_amount_minor: 9999,
      file_name: "example.pdf",
      ocr_text: "Unrelated private text",
    });
    app.finance.update(row.id, {
      category,
      customer_id: customer.id,
      invoice_number: "C-1",
      invoice_date: "2026-09-10",
      due_date: "2026-10-01",
      currency: "EUR",
      total_amount_minor: 3000,
    });
    for (const fields of [
      { due_date: "2026-10-02", total_amount_minor: 1500 },
      { due_date: null, total_amount_minor: 500 },
      { due_date: "2026-09-30", total_amount_minor: 4000, status: "paid" },
    ])
      app.finance.record({
        category,
        invoice_date: "2026-09-28",
        counterparty_name: "Other",
        ...fields,
      });
    const all = await get({ category });
    assert.equal(all.year, "2026");
    assert.deepEqual(all.currencies, ["EUR"]);
    assert.deepEqual(all.years, ["2026"]);
    assert.deepEqual(all.total, { invoice_count: 4, total_amount_minor: 9000 });
    assert.deepEqual(all.open, { invoice_count: 3, total_amount_minor: 5000 });
    assert.deepEqual(all.overdue, {
      invoice_count: 1,
      total_amount_minor: 3000,
    });
    const open = await get({ category, status: "open" });
    assert.deepEqual(
      open.items.map((item) => item.share),
      [0.6, 0.4],
    );
    assert.equal(open.items[1].invoices.length, 2);
    const overdue = await get({ category, status: "overdue" });
    for (const metric of ["total", "open", "overdue"]) {
      assert.deepEqual(open[metric], all[metric]);
      assert.deepEqual(overdue[metric], all[metric]);
    }
    assert.equal(overdue.items.length, 1);
    const group = overdue.items[0];
    assert.equal(group.name, customer.name);
    assert.equal(group.logo_url, customer.logo_url);
    assert.ok(group.logo_url);
    assert.equal(group.share, 1);
    assert.deepEqual(group.invoices, [
      {
        id: row.id,
        file_name: "example.pdf",
        invoice_number: "C-1",
        invoice_date: "2026-09-10",
        due_date: "2026-10-01",
        total_amount_minor: 3000,
        currency: "EUR",
        status: "open",
        is_overdue: true,
      },
    ]);
    assert.equal(app.finance.get(row.id).original.currency, "USD");
    assert.equal(app.finance.get(row.id).original.total_amount_minor, 9999);
    app.finance.update(row.id, { status: "paid" });
    assert.deepEqual((await get({ category, status: "overdue" })).items, []);
  }
  app.finance.record({
    category: "payable",
    invoice_date: "2026-09-10",
    counterparty_name: "Example Studio, LLC",
    currency: "USD",
    total_amount_minor: 2000,
    status: "paid",
  });
  const expenses = await get({
    category: "payable",
    year: "2026",
    currency: "mixed",
  });
  assert.deepEqual(
    expenses.by_currency.map(({ currency, total }) => [
      currency,
      total.invoice_count,
    ]),
    [
      ["EUR", 4],
      ["USD", 1],
    ],
  );
  assert.equal(expenses.by_currency[1].items[0].name, "Example Studio, LLC");
  for (const query of [
    "year=bad",
    "currency=eur",
    "currency=mixed&currency=USD",
    "year=2026&year=2025",
  ]) {
    assert.equal(
      (await app.inject("/api/finance/revenue-overview?" + query)).statusCode,
      422,
    );
  }
});
