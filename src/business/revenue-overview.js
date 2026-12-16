import { choice, invalid } from "./validation.js";
import {
  invoiceCurrency,
  invoiceYears,
  normalizedName,
  sum,
} from "./finance-values.js";

const empty = () => ({ total_amount_minor: 0, invoice_count: 0 });
function add(group, invoice) {
  group.total_amount_minor = sum(
    group.total_amount_minor,
    invoice.total_amount_minor,
  );
  group.invoice_count++;
}

function addInvoice(groups, invoice) {
  const name = invoice.customer_name || invoice.counterparty_name || null;
  const key = invoice.customer_id
    ? "customer:" + invoice.customer_id
    : "name:" + normalizedName(name ?? "");
  if (!groups.has(key))
    groups.set(key, {
      ...empty(),
      customer_id: invoice.customer_id ?? null,
      logo_url: invoice.logo_url ?? null,
      name,
      invoices: [],
    });
  const group = groups.get(key);
  add(group, invoice);
  group.invoices.push({
    id: invoice.id,
    file_name: invoice.file_name,
    invoice_number: invoice.invoice_number,
    invoice_date: invoice.invoice_date,
    due_date: invoice.due_date,
    status: invoice.status,
    is_overdue: invoice.is_overdue,
    total_amount_minor: invoice.total_amount_minor,
    currency: invoice.currency,
  });
}

export function revenueOverview(invoices, filters, currentYear) {
  const year = filters.year ?? currentYear;
  if (
    year !== "all" &&
    (typeof year !== "string" || !/^(?!0000)\d{4}$/.test(year))
  )
    invalid("Ungültiges Jahr.", "year");
  const category = choice(
    filters.category ?? "revenue",
    ["revenue", "payable"],
    "category",
  );
  const status = choice(
    filters.status ?? "all",
    ["all", "open", "overdue"],
    "status",
  );
  // Keep the selectors stable across tabs, even for an empty selection.
  const currencies = new Set(invoices.map((row) => row.currency));
  const currency = invoiceCurrency(
    filters.currency ??
      (currencies.has("EUR") ? "EUR" : ([...currencies].sort()[0] ?? "EUR")),
  );
  currencies.add(currency);
  const total = empty(),
    open = empty(),
    overdue = empty();
  const groups = new Map();
  for (const invoice of invoices) {
    if (
      invoice.category !== category ||
      invoice.currency !== currency ||
      (year !== "all" && !invoice.invoice_date?.startsWith(year + "-"))
    )
      continue;
    add(total, invoice);
    if (invoice.status === "open") add(open, invoice);
    if (invoice.is_overdue) add(overdue, invoice);
    if (
      (status === "open" && invoice.status !== "open") ||
      (status === "overdue" && !invoice.is_overdue)
    )
      continue;
    addInvoice(groups, invoice);
  }
  const denominator = { all: total, open, overdue }[status].total_amount_minor;
  const items = [...groups.values()].sort(
    (a, b) =>
      b.total_amount_minor - a.total_amount_minor ||
      (a.name ?? "").localeCompare(b.name ?? "", "de-AT"),
  );
  for (const group of items) {
    group.invoices.sort(
      (a, b) =>
        (b.invoice_date ?? "").localeCompare(a.invoice_date ?? "") ||
        a.id.localeCompare(b.id),
    );
    group.last_invoice_date = group.invoices[0].invoice_date;
    group.share = denominator ? group.total_amount_minor / denominator : null;
  }
  return {
    year,
    years: invoiceYears(
      invoices,
      year === "all" ? [currentYear] : [currentYear, year],
    ),
    category,
    currency,
    currencies: [...currencies].sort(),
    status,
    total,
    open,
    overdue,
    items,
  };
}
