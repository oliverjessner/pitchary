import { invalid } from "./validation.js";

export const normalizedName = (value) =>
  value
    .normalize("NFC")
    .trim()
    .replace(/\s+/gu, " ")
    .toLocaleLowerCase("de-AT");

export function sum(a, b) {
  const value = a + b;
  if (!Number.isSafeInteger(value))
    invalid(
      "Die Summe der Rechnungsbeträge überschreitet den unterstützten Bereich.",
    );
  return value;
}

export function invoiceYears(rows, include = []) {
  const years = new Set(include);
  for (const { invoice_date } of rows)
    if (invoice_date) years.add(invoice_date.slice(0, 4));
  return [...years].sort().reverse();
}

export function invoiceCurrency(value) {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value))
    invalid("Währung muss aus drei Großbuchstaben bestehen.", "currency");
  try {
    new Intl.NumberFormat("de-AT", {
      style: "currency",
      currency: value,
    });
  } catch {
    invalid("Ungültige Währung.", "currency");
  }
  return value;
}

export function isOverdue(invoice, today) {
  return Boolean(
    invoice.status === "open" && invoice.due_date && invoice.due_date < today,
  );
}
