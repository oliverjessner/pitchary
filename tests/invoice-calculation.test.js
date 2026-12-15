import { priceForTotal } from "../public/js/invoice-price.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateInvoice } from "../src/business/invoice-calculation.js";

test("invoice decimal arithmetic rounds net lines and category VAT half-up without floating point", () => {
  const result = calculateInvoice({
    items: [
      {
        name: "Fraction A",
        quantity: "0.1",
        unit_price: "0.15",
        tax_category: "S",
        tax_rate: "20",
      },
      {
        name: "Fraction B",
        quantity: "0.1",
        unit_price: "0.15",
        tax_category: "S",
        tax_rate: "20",
      },
      {
        name: "Time",
        quantity: "1.234567",
        unit_price: "123.4567",
        tax_category: "S",
        tax_rate: "20",
      },
    ],
  });
  assert.deepEqual(
    result.items.map((row) => row.net_amount_minor),
    [2, 2, 15242],
  );
  assert.deepEqual(result.totals, {
    net_amount_minor: 15246,
    tax_amount_minor: 3049,
    total_amount_minor: 18295,
    tax_breakdown: [
      {
        tax_category: "S",
        tax_rate: "20",
        tax_reason: "",
        net_amount_minor: 15246,
        tax_amount_minor: 3049,
      },
    ],
  });
});

test("invoice VAT categories retain their explicit reasons and cannot masquerade as 0 percent standard VAT", () => {
  const result = calculateInvoice({
    items: [
      {
        name: "Reverse charge",
        quantity: "1",
        unit_price: "10",
        tax_category: "AE",
        tax_rate: "0",
      },
      {
        name: "Exempt",
        quantity: "1",
        unit_price: "20",
        tax_category: "E",
        tax_rate: "0",
        tax_reason: "Fictional exemption reason",
      },
    ],
  });
  assert.equal(result.totals.total_amount_minor, 3000);
  assert.equal(result.totals.tax_breakdown.length, 2);
  assert.equal(result.items[0].tax_reason, "Reverse Charge");
  for (const item of [
    { name: "Zero standard", tax_category: "S", tax_rate: "0" },
    { name: "Taxed reverse", tax_category: "AE", tax_rate: "20" },
    { name: "Unexplained exemption", tax_category: "E", tax_rate: "0" },
    { name: "Zero quantity", quantity: "0" },
    { name: "Huge", quantity: "100000000000", unit_price: "100000000000" },
    { name: "Invalid decimals", quantity: "1.0000001" },
    { name: "Negative", unit_price: "-1" },
  ])
    assert.throws(
      () => calculateInvoice({ items: [item] }),
      (error) => error.status === 422,
    );
  assert.throws(
    () =>
      calculateInvoice({
        items: [
          {
            name: "Exempt one",
            tax_category: "E",
            tax_rate: "0",
            tax_reason: "Reason A",
          },
          {
            name: "Exempt two",
            tax_category: "E",
            tax_rate: "0",
            tax_reason: "Reason B",
          },
        ],
      }),
    /Steuergrund/,
  );
});

test("editing a line total derives a four-decimal net price only for reachable cents", () => {
  for (const [quantity, total, price] of [
    ["1,5", "300,00", "200.00"],
    ["3", "1", "0.3333"],
    ["0.000001", "0.01", "10000.00"],
    ["2", "0", "0.00"],
  ]) {
    assert.equal(priceForTotal(total, quantity), price);
    assert.equal(
      calculateInvoice([
        {
          name: "Line",
          quantity: quantity.replace(",", "."),
          unit_price: price,
        },
      ]).totals.net_amount_minor,
      Number(total.replace(",", ".")) * 100,
    );
  }
  for (const [quantity, total] of [
    ["1000", "0.01"],
    ["0", "1"],
    ["1", "-1"],
    ["1", "1.234"],
    ["", "1"],
    ["1", ""],
  ])
    assert.equal(priceForTotal(total, quantity), null);
});
