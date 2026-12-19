import { api } from "./api.js";
import { t, getLocale } from "./i18n.js";
import { appSettings } from "./app-settings.js";
import { showForm } from "./dialogs.js";
import { toast, confirmDialog } from "../vendor/oli-designsystem/index.js";
import {
  el,
  icon,
  link,
  button,
  field,
  selectField,
  viewSwitch,
  table,
  sortableTable,
  percent,
  panel,
  heading,
  metric,
  empty,
  facts,
  money,
  datetime,
} from "./dom.js";
import { customerLogo, billingAddress } from "./customer-branding.js";
import { restoreParams, saveFilters } from "./filter-state.js";
import { invoiceCreationSettings, invoiceDrafts } from "./invoice-editor.js";

const categories = () => ({ revenue: t("Einnahmen"), payable: t("Ausgaben") });
const states = () => ({ open: t("Offen"), paid: t("Bezahlt") });
const ingestion = () => ({
  pending: t("Rechnungsdaten ergänzen"),
  processed: t("Verarbeitet"),
  failed: t("Verarbeitung fehlgeschlagen"),
  missing: t("Quelldatei fehlt"),
});
const payableTags = [
  "Device",
  "SaaS",
  "Insurance",
  "Membership",
  "Marketing",
  "Domain",
  "Rent",
];
const monthNames = () => [
  t("Jänner"),
  t("Februar"),
  t("März"),
  t("April"),
  t("Mai"),
  t("Juni"),
  t("Juli"),
  t("August"),
  t("September"),
  t("Oktober"),
  t("November"),
  t("Dezember"),
];
const financePath = "/finance";
let groupNumber = 0;

const notice = (message, type = "success") =>
  toast(message, { type, dismissLabel: t("Schließen") });
const options = (map, first) => [
  ...(first ? [["", first]] : []),
  ...Object.entries(map),
];
const amountText = (value) =>
  value === null || value === undefined
    ? ""
    : new Intl.NumberFormat(getLocale(), {
        useGrouping: false,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value / 100);
function amountMinor(value, optional = false) {
  const normalized = String(value).trim().replace(",", ".");
  if (!normalized && optional) return null;
  if (!/^-?\d{1,11}(\.\d{1,2})?$/.test(normalized))
    throw new Error(
      t(
        "Betrag mit maximal zwei Nachkommastellen eingeben, z. B. 1200,50. Gutschriften können negativ sein.",
      ),
    );
  const sign = normalized.startsWith("-") ? -1 : 1;
  const [whole, fraction = ""] = normalized.replace(/^-/, "").split(".");
  const valueMinor =
    Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))) * sign;
  if (Math.abs(valueMinor) > 1000000000000)
    throw new Error(t("Der Betrag ist zu groß."));
  return valueMinor;
}
function dateLabel(value) {
  if (!value) return "–";
  const date = new Date(value.slice(0, 10) + "T12:00:00");
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(getLocale(), { dateStyle: "medium" }).format(date)
    : value;
}
const dayCount = (count) => t("duration.days", { count });
const daysSince = (date) =>
  !date
    ? "–"
    : dayCount(
        Math.max(
          0,
          Math.floor((Date.now() - Date.parse(date + "T00:00:00Z")) / 86400000),
        ),
      );
const customerDays = (row) =>
  Number.isInteger(row.days_since_last_invoice)
    ? dayCount(row.days_since_last_invoice)
    : daysSince(row.last_invoice_date);
const invoiceLabel = (row) =>
  row.invoice_number || row.file_name || t("Rechnung ohne Nummer");
const currencyMetrics = (row) => row.currencies || row.stats || [];
const currencyTotal = (row) =>
  row.total_amount_minor ?? row.lifetime_value_minor ?? 0;
const currencyAverage = (row) =>
  row.average_monthly_minor ?? row.avg_monthly_revenue_minor ?? 0;
const invoiceURL = (id) => "#/invoices/" + id;
const fileLink = (row) =>
  row.has_file
    ? el(
        "a",
        {
          class: "oj-button oj-button-secondary",
          href: `/api/finance/invoices/${row.id}/file`,
          target: "_blank",
          rel: "noopener",
        },
        icon("file-pdf"),
        t("PDF öffnen"),
      )
    : el(
        "span",
        { class: "oj-small oj-muted" },
        t("Keine PDF-Datei verfügbar"),
      );
function routeFilter(route, params, values, { replace = false } = {}) {
  const next = replace ? params : new URLSearchParams(params);
  for (const [key, value] of Object.entries(values))
    value === "" || value === null
      ? next.delete(key)
      : next.set(key, String(value));
  saveFilters(route.slice(1), Object.fromEntries(next));
  const hash = "#" + route + (next.size ? "?" + next : "");
  if (replace) history.replaceState(null, "", hash);
  else location.hash = hash;
}
function disposable(nodes, actions, ...cleanups) {
  let busy = false;
  const timer = setInterval(async () => {
    const active = document.activeElement;
    if (
      busy ||
      document.hidden ||
      document.querySelector(
        'dialog[open], .report-table [aria-expanded="true"]',
      ) ||
      active?.matches("input,textarea,select,summary")
    )
      return;
    busy = true;
    try {
      await actions.financeRefresh();
    } finally {
      busy = false;
    }
  }, 10000);
  nodes.dispose = () => {
    clearInterval(timer);
    cleanups.forEach((cleanup) => cleanup());
  };
  return nodes;
}
function statusControl(row, actions) {
  const id = "finance-status-" + ++groupNumber;
  return el(
    "div",
    {
      class: "oj-segmented finance-status",
      role: "group",
      "aria-label": t("Rechnungsstatus: {invoice}", {
        invoice: invoiceLabel(row),
      }),
    },
    Object.entries(states()).map(([value, text]) =>
      el(
        "label",
        {},
        el("input", {
          type: "radio",
          name: id,
          value,
          checked: row.status === value,
          onchange: async (event) => {
            event.target
              .closest(".finance-status")
              .querySelectorAll("input")
              .forEach((input) => (input.disabled = true));
            const result = await actions.financePatch(row.id, {
              status: value,
            });
            if (event.target.isConnected) {
              event.target
                .closest(".finance-status")
                .querySelectorAll("input")
                .forEach((input) => {
                  input.disabled = false;
                  if (!result) input.checked = input.value === row.status;
                });
            }
          },
        }),
        el("span", {}, text),
      ),
    ),
  );
}
function tagEditor(selected = []) {
  const choices = payableTags.map((name) =>
    el(
      "label",
      { class: "finance-tag-choice" },
      el("input", {
        type: "checkbox",
        value: name,
        checked: selected.includes(name),
      }),
      el("span", { class: "oj-tag" }, name),
    ),
  );
  return {
    node: el(
      "fieldset",
      { class: "finance-tag-picker wide" },
      el("legend", { class: "oj-label" }, t("Ausgaben-Tags")),
      el("div", { class: "finance-tag-options" }, choices),
    ),
    value: () =>
      choices.flatMap((choice) =>
        choice.querySelector("input").checked
          ? [choice.querySelector("input").value]
          : [],
      ),
  };
}
function moneyCell(value, currency) {
  return el("span", { class: "oj-mono finance-money" }, money(value, currency));
}
function invoiceReference(row, actions, category = row.category) {
  const reference = link(invoiceLabel(row), invoiceURL(row.id));
  if (category !== "payable" || row.is_generated) return reference;
  const label = t("Ausgabe „{invoice}“ bearbeiten", {
    invoice: invoiceLabel(row),
  });
  return el(
    "div",
    { class: "expense-reference" },
    reference,
    el(
      "button",
      {
        type: "button",
        class: "oj-icon-button",
        "aria-label": label,
        title: label,
        onclick: async ({ currentTarget }) => {
          if (currentTarget.hasAttribute("aria-busy")) return;
          currentTarget.setAttribute("aria-busy", "true");
          try {
            // Report rows omit fields such as tax, CRM links and tags.
            const invoice = await api(financePath + "/invoices/" + row.id);
            if (!currentTarget.isConnected) return;
            if (invoice.is_generated || invoice.category !== "payable") {
              await actions.financeRefresh();
              return;
            }
            await editInvoice(invoice, actions);
          } catch (error) {
            notice(error.message, "error");
          } finally {
            currentTarget.removeAttribute("aria-busy");
          }
        },
      },
      icon("pen"),
    ),
  );
}
function invoiceTable(rows, actions, { sorting, onSort } = {}) {
  const heads = [
    [t("Rechnung"), "invoice_number"],
    [t("Datum"), "invoice_date"],
    [t("Firma"), "counterparty_name"],
    [t("Betrag"), "total_amount_minor"],
    [t("Status"), "status"],
    [t("Datei"), "file_name"],
  ];
  const result = table(
    t("Rechnungen"),
    heads.map(([label, key]) =>
      !onSort
        ? label
        : el(
            "button",
            {
              type: "button",
              class: "finance-sort",
              onclick: () => onSort(key),
              "aria-label": t("{label} sortieren", { label }),
            },
            label,
            sorting.sort === key
              ? icon(sorting.order === "asc" ? "arrow-up" : "arrow-down")
              : icon("sort"),
          ),
    ),
    rows.map((row) => [
      el(
        "div",
        {},
        invoiceReference(row, actions),
        row.ingestion_status === "failed" || row.ingestion_status === "missing"
          ? el(
              "p",
              { class: "oj-small finance-warning" },
              icon("triangle-exclamation"),
              " ",
              ingestion()[row.ingestion_status],
            )
          : null,
      ),
      dateLabel(row.invoice_date),
      el(
        "div",
        {},
        row.customer_id
          ? link(
              row.customer_name || row.counterparty_name || "–",
              "#/customers/" + row.customer_id,
            )
          : row.counterparty_name || "–",
        row.is_overdue
          ? el(
              "p",
              { class: "oj-small finance-warning" },
              t("Überfällig seit {date}", { date: dateLabel(row.due_date) }),
            )
          : null,
      ),
      moneyCell(row.total_amount_minor, row.currency),
      statusControl(row, actions),
      row.has_file
        ? el(
            "a",
            {
              class: "oj-link finance-file-name",
              href: `/api/finance/invoices/${row.id}/file`,
              title: row.file_name || t("PDF öffnen"),
              target: "_blank",
              rel: "noopener",
            },
            icon("file-pdf"),
            " ",
            row.file_name || t("PDF öffnen"),
          )
        : el("span", { class: "oj-small oj-muted" }, row.file_name || "–"),
    ]),
  );
  result.classList.add("finance-invoice-table");
  if (onSort)
    result
      .querySelectorAll("th")
      .forEach((head, index) =>
        head.setAttribute(
          "aria-sort",
          sorting.sort === heads[index][1]
            ? sorting.order === "asc"
              ? "ascending"
              : "descending"
            : "none",
        ),
      );
  return result;
}
function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(new Error(t("Die PDF-Datei konnte nicht gelesen werden.")));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
}

export function createFinanceActions(refresh, navigate) {
  const saved = async (request, message = t("Gespeichert.")) => {
    const result = await request;
    if (message) notice(message);
    await refresh();
    return result;
  };
  return {
    financeRefresh: () => refresh(),
    financeImport: (category = "revenue") =>
      showForm(
        t("PDF importieren"),
        [
          field(t("Art"), "category", {
            value: category,
            options: options(categories()),
          }),
          field(t("PDF-Datei"), "file", {
            type: "file",
            accept: ".pdf,application/pdf",
            required: true,
            wide: true,
            helper: t(
              "Die PDF wird lokal gespeichert. Für Ausgabenrechnungen kannst du die Erkennung über die OpenAI API oder Codex CLI einrichten. Einnahmenrechnungen werden lokal gelesen und manuell ergänzt.",
            ),
          }),
        ],
        async (data, form) => {
          const file = form.elements.namedItem("file").files[0];
          if (!file || !/\.pdf$/i.test(file.name))
            throw new Error(t("Bitte eine PDF-Datei auswählen."));
          if (file.size > 20 * 1024 * 1024)
            throw new Error(t("Die PDF darf maximal 20 MiB groß sein."));
          return api(financePath + "/import", {
            method: "POST",
            body: {
              category: data.category,
              file_name: file.name,
              data: await readFile(file),
            },
          });
        },
        {
          submitLabel: t("Importieren"),
          onSaved: (result) => navigate("/invoices/" + result.invoice.id),
          successMessage: t("PDF importiert."),
        },
      ),
    financePatch: (id, body) =>
      saved(api(financePath + "/invoices/" + id, { method: "PATCH", body })),
    financeReset: async (id, fieldName) => {
      if (
        !(await confirmDialog({
          title: fieldName
            ? t("Korrektur zurücksetzen?")
            : t("Alle Korrekturen zurücksetzen?"),
          message: t(
            "Die ursprünglich erkannten Rechnungsdaten werden wieder verwendet.",
          ),
          confirmLabel: t("Zurücksetzen"),
          cancelLabel: t("Abbrechen"),
        }))
      )
        return;
      return saved(
        api(financePath + "/invoices/" + id + "/reset", {
          method: "POST",
          body: fieldName ? { field: fieldName } : {},
        }),
        t("Korrekturen zurückgesetzt."),
      );
    },
    financeReprocess: (id) =>
      saved(
        api(financePath + "/invoices/" + id + "/reprocess", {
          method: "POST",
          body: {},
        }),
        t("Rechnung neu verarbeitet. Manuelle Korrekturen bleiben erhalten."),
      ),
    financeDelete: async (row) => {
      const invoice = invoiceLabel(row);
      const message = row.is_generated
        ? t(
            "„{invoice}“ und die zugehörigen Dokumente werden endgültig aus Pitchary gelöscht. Externe PDF-Kopien bleiben erhalten. Der Rechnungszähler läuft weiter.",
            { invoice },
          )
        : t(
            "„{invoice}“ wird mit den Korrekturen und Verarbeitungsprotokollen aus Pitchary gelöscht. Die ursprüngliche PDF im überwachten Ordner bleibt erhalten.",
            { invoice },
          );
      if (
        !(await confirmDialog({
          title: t("Rechnung löschen?"),
          message,
          confirmLabel: t("Löschen"),
          cancelLabel: t("Abbrechen"),
          variant: "danger",
        }))
      )
        return;
      try {
        await api(financePath + "/invoices/" + row.id, { method: "DELETE" });
        notice(t("Rechnung gelöscht."));
        navigate("/invoices");
      } catch (error) {
        notice(error.message, "error");
      }
    },
    financeContact: (customerId, row) =>
      showForm(
        row ? t("Ansprechpartner bearbeiten") : t("Ansprechpartner hinzufügen"),
        [
          field(t("Name"), "name", {
            value: row?.name || "",
            required: true,
            maxlength: 200,
          }),
          field(t("E-Mail"), "email", {
            type: "email",
            value: row?.email || "",
            maxlength: 500,
          }),
          field(t("Position"), "position", {
            value: row?.position || "",
            maxlength: 500,
          }),
          field(t("Telefon"), "phone", {
            type: "tel",
            value: row?.phone || "",
            maxlength: 100,
          }),
          field(t("LinkedIn"), "linkedin", {
            type: "url",
            value: row?.linkedin || "",
            maxlength: 500,
          }),
        ],
        (data) =>
          api("/employees" + (row ? "/" + row.id : ""), {
            method: row ? "PATCH" : "POST",
            body: row ? data : { ...data, customer_id: customerId },
          }),
        { onSaved: refresh },
      ),
    financeArchiveContact: async (row) => {
      if (
        !(await confirmDialog({
          title: t("Ansprechpartner archivieren?"),
          message: t("„{name}“ bleibt in historischen Vorgängen erhalten.", {
            name: row.name,
          }),
          confirmLabel: t("Archivieren"),
          cancelLabel: t("Abbrechen"),
        }))
      )
        return;
      return saved(
        api("/employees/" + row.id, { method: "DELETE" }),
        t("Ansprechpartner archiviert."),
      );
    },
    financeRestoreContact: (row) =>
      saved(
        api("/employees/" + row.id + "/restore", { method: "POST", body: {} }),
        t("Ansprechpartner wiederhergestellt."),
      ),
    financeScan: async () => {
      const result = await api(financePath + "/scan", {
        method: "POST",
        body: {},
      });
      notice(
        t(
          "{imported} importiert · {skipped} unverändert · {failed} fehlgeschlagen · {missing} fehlende Dateien",
          {
            imported: result.imported || 0,
            skipped: result.skipped || 0,
            failed: result.failed || 0,
            missing: result.missing || 0,
          },
        ),
        result.failed ? "warning" : "success",
      );
      await refresh();
      return result;
    },
    financeSettingsSave: (body) =>
      saved(
        api(financePath + "/settings", { method: "PATCH", body }),
        t("Finanz-Einstellungen gespeichert."),
      ),
    financeKeyTest: async (key, model) => {
      const result = await api(financePath + "/settings/test-key", {
        method: "POST",
        body: { ...(key ? { api_key: key } : {}), ...(model ? { model } : {}) },
      });
      notice(
        result.ok
          ? t("OpenAI-Schlüssel gültig.")
          : t("OpenAI-Schlüssel konnte nicht bestätigt werden."),
        result.ok ? "success" : "error",
      );
      return result;
    },
    financeKeyRemove: async () => {
      if (
        !(await confirmDialog({
          title: t("OpenAI-Schlüssel entfernen?"),
          message: t(
            "Manuelle Bearbeitung und lokal gespeicherte Rechnungen bleiben verfügbar.",
          ),
          confirmLabel: t("Entfernen"),
          cancelLabel: t("Abbrechen"),
        }))
      )
        return;
      return saved(
        api(financePath + "/settings/key", { method: "DELETE" }),
        t("OpenAI-Schlüssel entfernt."),
      );
    },
  };
}

function svgNode(tag, attrs = {}, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attrs))
    node.setAttribute(name, String(value));
  children
    .flat()
    .forEach((child) =>
      node.append(
        child instanceof Node ? child : document.createTextNode(String(child)),
      ),
    );
  return node;
}
function monthlyChart(rows, currency, { split = false } = {}) {
  const series = rows.filter((row) => row.currency === currency);
  if (!series.length)
    return el("p", { class: "oj-muted" }, t("Noch keine Monatswerte."));
  const containerWidth =
    document.querySelector(".app-content")?.clientWidth || window.innerWidth;
  const chartWidth =
    split && window.innerWidth > 900
      ? ((containerWidth - 88 - 16) * 2) / 3
      : containerWidth - 88;
  const narrow = chartWidth <= 700;
  const width = Math.max(360, chartWidth),
    height = 290,
    left = narrow ? 60 : 76,
    right = 18,
    top = 20,
    bottom = 45;
  const all = series.flatMap((row) => [
    row.revenue || 0,
    row.payable || 0,
    row.profit || 0,
  ]);
  const max = Math.max(100, ...all),
    min = Math.min(0, ...all),
    range = max - min;
  const x = (index) =>
    left + (index * (width - left - right)) / Math.max(1, series.length - 1);
  const y = (value) => top + ((max - value) / range) * (height - top - bottom);
  const svg = svgNode(
    "svg",
    {
      viewBox: `0 0 ${width} ${height}`,
      class: "finance-chart",
      role: "img",
      "aria-label": t(
        "Einnahmen, Ausgaben und Gewinn der letzten zwölf Monate in {currency}",
        { currency },
      ),
    },
    svgNode(
      "title",
      {},
      t(
        "Monatsentwicklung in {currency}. Die genauen Werte stehen in der Tabelle unter dem Diagramm.",
        { currency },
      ),
    ),
  );
  for (let index = 0; index <= 4; index++) {
    const value = min + (range * index) / 4;
    svg.append(
      svgNode("line", {
        x1: left,
        x2: width - right,
        y1: y(value),
        y2: y(value),
        class: "finance-chart-grid",
      }),
      svgNode(
        "text",
        {
          x: left - 8,
          y: y(value) + 4,
          "text-anchor": "end",
          class: "finance-chart-label",
        },
        new Intl.NumberFormat(getLocale(), {
          notation: "compact",
          maximumFractionDigits: 1,
        }).format(value / 100),
      ),
    );
  }
  series.forEach((row, index) =>
    svg.append(
      svgNode(
        "text",
        {
          x: x(index),
          y: height - 14,
          "text-anchor": "middle",
          class: "finance-chart-label",
        },
        row.month.slice(5, 7),
      ),
    ),
  );
  for (const [key, label] of [
    ["revenue", t("Einnahmen")],
    ["payable", t("Ausgaben")],
    ["profit", t("Gewinn")],
  ]) {
    svg.append(
      svgNode("polyline", {
        points: series
          .map((row, index) => `${x(index)},${y(row[key] || 0)}`)
          .join(" "),
        class: "finance-chart-line finance-chart-" + key,
        fill: "none",
      }),
    );
    series.forEach((row, index) =>
      svg.append(
        svgNode(
          "circle",
          {
            cx: x(index),
            cy: y(row[key] || 0),
            r: 3.5,
            class: "finance-chart-point finance-chart-" + key,
          },
          svgNode(
            "title",
            {},
            `${row.month} · ${label}: ${money(row[key] || 0, currency)}`,
          ),
        ),
      ),
    );
  }
  return el(
    "div",
    { class: "finance-chart-wrap" },
    el(
      "div",
      { class: "finance-chart-legend oj-small" },
      ["revenue", "payable", "profit"].map((key) =>
        el(
          "span",
          {},
          el("span", {
            class: "finance-legend-dot finance-chart-" + key,
            "aria-hidden": "true",
          }),
          {
            revenue: t("Einnahmen"),
            payable: t("Ausgaben"),
            profit: t("Gewinn"),
          }[key],
        ),
      ),
    ),
    svg,
    el(
      "details",
      { class: "oj-accordion" },
      el("summary", {}, t("Monatswerte anzeigen")),
      el(
        "div",
        { class: "oj-accordion-body" },
        table(
          t("Monatliche Finanzwerte"),
          [t("Monat"), t("Einnahmen"), t("Ausgaben"), t("Gewinn")],
          series.map((row) => [
            row.month,
            moneyCell(row.revenue, currency),
            moneyCell(row.payable, currency),
            moneyCell(row.profit, currency),
          ]),
        ),
      ),
    ),
  );
}
export async function financeDashboard(
  actions,
  params = new URLSearchParams(),
) {
  params = restoreParams("dashboard", params);
  const today = new Date();
  const year = params.get("year") || String(today.getFullYear()),
    month =
      params.get("month") || String(today.getMonth() + 1).padStart(2, "0");
  const data = await api(financePath + "/dashboard", {
    query: { year, month },
  });
  const years = [...new Set([year, ...(data.years || [])])].sort().reverse();
  const visibleCurrency = (row) => row.currency !== "USD";
  const currencies = data.currencies.filter(visibleCurrency);
  const currency = currencies.some(
    (row) => row.currency === params.get("currency"),
  )
    ? params.get("currency")
    : currencies[0]?.currency || "EUR";
  const controls = el(
    "div",
    { class: "finance-filters" },
    selectField(t("Jahr"), "year", {
      options: years.map((value) => [value, value]),
      value: year,
      onchange: (event) =>
        routeFilter("/dashboard", params, { year: event.target.value }),
    }),
    selectField(t("Monat"), "month", {
      options: monthNames().map((label, index) => [
        String(index + 1).padStart(2, "0"),
        label,
      ]),
      value: month,
      onchange: (event) =>
        routeFilter("/dashboard", params, { month: event.target.value }),
    }),
    currencies.length > 1
      ? selectField(t("Diagramm-Währung"), "currency", {
          options: currencies.map((row) => [row.currency, row.currency]),
          value: currency,
          onchange: (event) =>
            routeFilter("/dashboard", params, { currency: event.target.value }),
        })
      : null,
  );
  const metrics = currencies.map((row) =>
    el(
      "section",
      {
        class: "finance-currency-group oj-stack",
        "aria-label": t("Kennzahlen in {currency}", { currency: row.currency }),
      },
      currencies.length > 1
        ? el("h2", { class: "oj-heading-3" }, row.currency)
        : null,
      el(
        "div",
        { class: "finance-kpis" },
        [
          [
            t("Einnahmen · {period}", {
              period: monthNames()[Number(month) - 1],
            }),
            row.month.revenue,
            "revenue",
          ],
          [
            t("Ausgaben · {period}", {
              period: monthNames()[Number(month) - 1],
            }),
            row.month.payable,
            "payable",
          ],
          [
            t("Gewinn · {period}", { period: monthNames()[Number(month) - 1] }),
            row.month.profit,
            "profit",
          ],
          [
            t("Einnahmen · {period}", { period: year }),
            row.year.revenue,
            "revenue",
          ],
          [
            t("Ausgaben · {period}", { period: year }),
            row.year.payable,
            "payable",
          ],
          [t("Gewinn · {period}", { period: year }), row.year.profit, "profit"],
        ].map(([label, value, kind]) => {
          const card = metric(label, money(value, row.currency));
          card.classList.add("finance-metric-" + kind);
          return card;
        }),
      ),
    ),
  );
  const overdueValue = (category) =>
    currencies.length === 1
      ? money(currencies[0].overdue[category], currencies[0].currency)
      : el(
          "span",
          { class: "finance-money-list" },
          currencies.map((row) =>
            moneyCell(row.overdue[category], row.currency),
          ),
        );
  const nodes = [
    controls,
    ...metrics,
    !currencies.length
      ? empty(
          data.currencies.length
            ? t("Keine Finanzwerte für diese Übersicht")
            : t("Noch keine Rechnungen"),
          data.currencies.length
            ? t(
                "Deine gespeicherten Rechnungen findest du in der Rechnungsverwaltung.",
              )
            : t("Erstelle eine Rechnung oder importiere eine PDF."),
          link(t("Rechnungen öffnen"), "#/invoices"),
        )
      : null,
    currencies.length
      ? el(
          "div",
          { class: "finance-chart-overdue" },
          panel(
            t("Monatsentwicklung · {currency}", { currency }),
            monthlyChart(data.months.filter(visibleCurrency), currency, {
              split: true,
            }),
          ),
          el(
            "div",
            { class: "finance-overdue" },
            metric(
              t("Überfällige Einnahmen"),
              overdueValue("revenue"),
              t("Offene Rechnungen vor dem heutigen Fälligkeitsdatum"),
            ),
            metric(
              t("Überfällige Ausgaben"),
              overdueValue("payable"),
              t("Offene Rechnungen vor dem heutigen Fälligkeitsdatum"),
            ),
          ),
        )
      : null,
    el(
      "div",
      { class: "finance-two-columns finance-open-invoices" },
      panel(
        t("Offene Einnahmen"),
        invoiceTable(data.open_revenue || [], actions),
      ),
      panel(
        t("Offene Ausgaben"),
        invoiceTable(data.open_payable || [], actions),
      ),
    ),
  ];
  return disposable(
    [
      el(
        "section",
        {
          class: "dashboard-finance oj-stack",
          "aria-label": t("Finanzübersicht"),
        },
        nodes,
      ),
    ],
    actions,
  );
}

function invoiceCategoryControl(category, onChange) {
  return viewSwitch(
    "finance-category",
    t("Rechnungsart"),
    category,
    Object.entries(categories()).map(([value, label]) => [
      value,
      label,
      "arrow-right",
    ]),
    onChange,
  );
}

export async function invoiceList(actions, params = new URLSearchParams()) {
  params = restoreParams("invoices", params);
  const category = params.get("category") === "payable" ? "payable" : "revenue";
  const query = {
    category,
    year: params.get("year") || "",
    status: params.get("status") || "",
    search: params.get("search") || "",
    sort: params.get("sort") || "invoice_date",
    order: params.get("order") === "asc" ? "asc" : "desc",
    customer_id: params.get("customer_id") || "",
    customer_service_id: params.get("customer_service_id") || "",
  };
  const data = await api(financePath + "/invoices", { query });
  const drafts = category === "revenue" ? await invoiceDrafts(params) : null;
  let timer,
    requestNumber = 0,
    disposed = false;
  const content = el("div", {});
  const count = el("p", { class: "oj-small oj-muted", role: "status" });
  function renderRows(items) {
    count.textContent =
      category === "payable"
        ? t("invoice.expenses", { count: items.length })
        : t("invoice.revenue", { count: items.length });
    content.replaceChildren(
      invoiceTable(items, actions, {
        sorting: query,
        onSort: (sort) =>
          routeFilter("/invoices", params, {
            sort,
            order:
              query.sort === sort && query.order === "asc" ? "desc" : "asc",
          }),
      }),
    );
  }
  renderRows(data.items);
  const filters = el(
    "div",
    { class: "finance-filters" },
    field(t("Suchen"), "search", {
      type: "search",
      value: query.search,
      placeholder: t("Firma, Nummer oder Datei"),
      oninput: (event) => {
        clearTimeout(timer);
        const value = event.target.value;
        const token = ++requestNumber;
        query.search = value;
        routeFilter("/invoices", params, { search: value }, { replace: true });
        timer = setTimeout(async () => {
          content.setAttribute("aria-busy", "true");
          try {
            const result = await api(financePath + "/invoices", { query });
            if (!disposed && token === requestNumber) renderRows(result.items);
          } catch (error) {
            if (!disposed && token === requestNumber)
              notice(error.message, "error");
          } finally {
            if (!disposed && token === requestNumber)
              content.removeAttribute("aria-busy");
          }
        }, 300);
      },
    }),
    selectField(t("Jahr"), "year", {
      options: [
        ["", t("Alle Jahre")],
        ...(data.years || []).map((value) => [value, value]),
      ],
      value: query.year,
      onchange: (event) =>
        routeFilter("/invoices", params, { year: event.target.value }),
    }),
    selectField(t("Status"), "status", {
      options: options(states(), t("Alle Status")),
      value: query.status,
      onchange: (event) =>
        routeFilter("/invoices", params, { status: event.target.value }),
    }),
  );
  return disposable(
    [
      heading(
        t("Rechnungen"),
        t("PDFs, Zahlungsstatus und erkannte Rechnungsdaten."),
        [
          category === "revenue"
            ? el(
                "a",
                {
                  class: "oj-button oj-button-primary",
                  href: "#/invoice-editor",
                },
                icon("plus"),
                t("Neue Rechnung"),
              )
            : null,
          button(t("PDF importieren"), () => actions.financeImport(category), {
            primary: category !== "revenue",
            iconName: "file-arrow-up",
          }),
          category === "payable"
            ? button(t("Ordner einlesen"), () => actions.financeScan(), {
                iconName: "folder-open",
              })
            : null,
        ],
      ),
      query.customer_id || query.customer_service_id
        ? el(
            "div",
            { class: "finance-actions" },
            el(
              "p",
              { class: "oj-small oj-muted" },
              query.customer_service_id
                ? t("Rechnungen für diesen Vorgang")
                : t("Rechnungen für diesen Kunden"),
            ),
            button(
              t("Zuordnungsfilter entfernen"),
              () =>
                routeFilter("/invoices", params, {
                  customer_id: "",
                  customer_service_id: "",
                }),
              { compact: true, iconName: "xmark" },
            ),
          )
        : null,
      invoiceCategoryControl(category, (value) =>
        routeFilter("/invoices", params, { category: value, year: "" }),
      ),
      drafts,
      filters,
      count,
      content,
    ],
    actions,
    () => {
      disposed = true;
      clearTimeout(timer);
    },
  );
}

async function editInvoice(row, actions) {
  const [customers, relationships] = await Promise.all([
    api("/customers", { query: { archived: "false" } }),
    api("/customer-services", { query: { archived: "false" } }),
  ]);
  const allCustomers = [...customers];
  if (
    row.customer_id &&
    !allCustomers.some((customer) => customer.id === row.customer_id)
  )
    allCustomers.push({
      id: row.customer_id,
      name: row.customer_name || t("Archivierter Kunde"),
    });
  const allRelationships = [...relationships];
  if (
    row.customer_service_id &&
    !allRelationships.some(
      (relationship) => relationship.id === row.customer_service_id,
    )
  )
    allRelationships.push({
      id: row.customer_service_id,
      customer_id: row.customer_id,
      customer_name: row.customer_name,
      service_name: row.service_name || t("Archiviertes Angebot"),
    });
  const tags = tagEditor(row.tags);
  const fields = [
    selectField(t("Art"), "category", {
      value: row.category,
      options: options(categories()),
    }),
    field(t("Rechnungsnummer"), "invoice_number", {
      value: row.invoice_number || "",
      maxlength: 200,
    }),
    field(t("Rechnungsdatum"), "invoice_date", {
      type: "date",
      value: row.invoice_date || "",
    }),
    field(t("Fällig am"), "due_date", {
      type: "date",
      value: row.due_date || "",
    }),
    field(t("Firma auf der Rechnung"), "counterparty_name", {
      value: row.counterparty_name || "",
      maxlength: 500,
    }),
    field(t("Währung"), "currency", {
      value: row.currency || "EUR",
      minlength: 3,
      maxlength: 3,
      required: true,
      pattern: "[A-Za-z]{3}",
    }),
    field(t("Gesamtbetrag"), "total_amount_minor", {
      value: amountText(row.total_amount_minor),
      inputmode: "decimal",
      required: true,
      helper: t(
        "Ohne Tausendertrennzeichen. Negative Beträge für Gutschriften.",
      ),
    }),
    field(t("Netto"), "net_amount_minor", {
      value: amountText(row.net_amount_minor),
      inputmode: "decimal",
    }),
    field(t("Steuer"), "tax_amount_minor", {
      value: amountText(row.tax_amount_minor),
      inputmode: "decimal",
    }),
    selectField(t("Status"), "status", {
      value: row.status,
      options: options(states()),
    }),
    field(t("Bezahlt am"), "paid_at", {
      type: "date",
      value: row.paid_at?.slice(0, 10) || "",
      helper: t(
        "Beim Wechsel auf Bezahlt wird ohne Angabe das heutige Datum gesetzt.",
      ),
    }),
    selectField(t("CRM-Kunde"), "customer_id", {
      value: row.customer_id || "",
      options: [
        ["", t("Keine Zuordnung")],
        ...allCustomers.map((customer) => [customer.id, customer.name]),
      ],
    }),
    selectField(t("Angebot / Vorgang"), "customer_service_id", {
      value: row.customer_service_id || "",
      options: [
        ["", t("Keine Zuordnung")],
        ...allRelationships
          .filter(
            (relationship) =>
              !row.customer_id || relationship.customer_id === row.customer_id,
          )
          .map((relationship) => [
            relationship.id,
            relationship.customer_name + " · " + relationship.service_name,
          ]),
      ],
      wide: true,
    }),
    tags.node,
  ];
  showForm(
    t("Rechnung bearbeiten"),
    fields,
    (data) => {
      const body = {
        ...data,
        currency: data.currency.toUpperCase(),
        customer_id: data.customer_id || null,
        customer_service_id: data.customer_service_id || null,
        invoice_number: data.invoice_number || null,
        counterparty_name: data.counterparty_name || null,
        invoice_date: data.invoice_date || null,
        due_date: data.due_date || null,
        ...(data.status === "paid"
          ? data.paid_at
            ? { paid_at: data.paid_at }
            : {}
          : { paid_at: null }),
        ...(data.category === "payable" ? { tags: tags.value() } : {}),
      };
      if (body.status === "paid" && !data.paid_at) delete body.paid_at;
      for (const name of [
        "total_amount_minor",
        "net_amount_minor",
        "tax_amount_minor",
      ])
        body[name] = amountMinor(data[name], name !== "total_amount_minor");
      for (const [name, value] of Object.entries(body)) {
        const previous = row[name] ?? null;
        if (JSON.stringify(value) === JSON.stringify(previous))
          delete body[name];
      }
      return api(financePath + "/invoices/" + row.id, {
        method: "PATCH",
        body,
      });
    },
    {
      onSaved: () => actions.financeRefresh(),
      pinnedFooter: true,
      dialogClass: "offer-dialog finance-invoice-dialog",
      onMount: (form) => {
        const customer = form.elements.namedItem("customer_id"),
          relationship = form.elements.namedItem("customer_service_id"),
          category = form.elements.namedItem("category");
        const status = form.elements.namedItem("status"),
          paidDate = form.elements.namedItem("paid_at");
        const updatePaidDate = () =>
          (paidDate.disabled = status.value !== "paid");
        status.addEventListener("change", updatePaidDate);
        updatePaidDate();
        const updateTags = () =>
          (tags.node.hidden = category.value !== "payable");
        category.addEventListener("change", updateTags);
        updateTags();
        customer.addEventListener("change", () => {
          relationship.replaceChildren(
            el("option", { value: "" }, t("Keine Zuordnung")),
            ...allRelationships
              .filter(
                (item) =>
                  !customer.value || item.customer_id === customer.value,
              )
              .map((item) =>
                el(
                  "option",
                  { value: item.id },
                  item.customer_name + " · " + item.service_name,
                ),
              ),
          );
        });
        relationship.addEventListener("change", () => {
          const selected = allRelationships.find(
            (item) => item.id === relationship.value,
          );
          if (selected) customer.value = selected.customer_id;
        });
      },
    },
  );
}

export async function invoiceDetail(id, actions) {
  const [row, logs] = await Promise.all([
    api(financePath + "/invoices/" + id),
    api(financePath + "/invoices/" + id + "/logs"),
  ]);
  const deleteAction = el(
    "div",
    { class: "finance-actions" },
    button(t("Rechnung löschen"), () => actions.financeDelete(row), {
      danger: true,
      iconName: "trash",
    }),
  );
  if (row.is_generated) {
    const document = await api("/finance/creation/drafts/" + row.document_id);
    return disposable(
      [
        heading(invoiceLabel(row), t("Ausgestellte Rechnung"), [
          fileLink(row),
          el(
            "a",
            {
              class: "oj-button oj-button-secondary",
              href: `/api/finance/invoices/${id}/file?download=1`,
              download: row.file_name || "",
            },
            t("PDF herunterladen"),
          ),
          row.has_xml
            ? el(
                "a",
                {
                  class: "oj-button oj-button-secondary",
                  href: `/api/finance/invoices/${id}/xml`,
                  download: "",
                },
                t("E-Rechnung herunterladen (XML)"),
              )
            : null,
        ]),
        link(t("← Alle Rechnungen"), "#/invoices"),
        el(
          "p",
          { class: "oj-alert oj-alert-info" },
          t(
            "Rechnungsinhalt und Dokumente sind unveränderlich. Zahlungsstatus und Zahlungsdatum bleiben bearbeitbar.",
          ),
        ),
        panel(
          t("Rechnungsdaten"),
          el(
            "div",
            { class: "finance-detail-status" },
            el("span", { class: "oj-label" }, t("Zahlungsstatus")),
            statusControl(row, actions),
          ),
          row.status === "paid"
            ? button(t("Zahlungsdatum ändern"), () =>
                showForm(
                  t("Zahlungsdatum ändern"),
                  [
                    field(t("Bezahlt am"), "paid_at", {
                      type: "date",
                      value: row.paid_at || "",
                      required: true,
                    }),
                  ],
                  (body) =>
                    api(financePath + "/invoices/" + id, {
                      method: "PATCH",
                      body,
                    }),
                  { onSaved: () => actions.financeRefresh() },
                ),
              )
            : null,
          facts([
            [t("Betreff"), document.subject],
            [t("Rechnungsdatum"), dateLabel(row.invoice_date)],
            [t("Fälligkeitsdatum"), dateLabel(row.due_date)],
            [
              t("Empfängername"),
              document.recipient?.name || row.counterparty_name,
            ],
            [
              t("Rechnungsadresse"),
              el(
                "span",
                { class: "note-text" },
                billingAddress(document.recipient || {}) || "–",
              ),
            ],
            [
              t("Dokumentsprache"),
              document.language === "en" ? t("Englisch") : t("Deutsch"),
            ],
            [t("Netto"), money(row.net_amount_minor, row.currency)],
            [t("Steuer"), money(row.tax_amount_minor, row.currency)],
            [t("Gesamtbetrag"), money(row.total_amount_minor, row.currency)],
          ]),
        ),
        panel(
          t("Rechnungspositionen"),
          el(
            "div",
            { class: "invoice-issued-lines" },
            table(
              t("Rechnungspositionen"),
              [
                t("Position"),
                t("Bezeichnung"),
                t("Menge"),
                t("Einheit"),
                t("Netto-Einzelpreis"),
                t("Netto"),
              ],
              (document.items || []).map((item, index) => [
                String(index + 1),
                el(
                  "div",
                  {},
                  item.name,
                  item.description
                    ? el("p", { class: "oj-small note-text" }, item.description)
                    : null,
                ),
                item.quantity,
                item.unit,
                item.unit_price,
                money(item.net_amount_minor, row.currency),
              ]),
            ),
          ),
        ),
        panel(
          t("Verknüpfte Angebote"),
          el(
            "div",
            { class: "oj-cluster" },
            (row.related_relationships || []).map((offer) =>
              link(
                offer.service_name || t("Angebot"),
                "#/relationships/" + offer.id,
              ),
            ),
          ),
        ),
        row.has_xml
          ? panel(
              t("Erstellte Dokumente"),
              el("p", { class: "oj-helper" }, t("XRechnung lokal geprüft")),
            )
          : null,
        deleteAction,
      ],
      actions,
    );
  }
  const fields = [
    ["invoice_number", t("Rechnungsnummer"), row.invoice_number || "–"],
    ["category", t("Art"), categories()[row.category]],
    ["invoice_date", t("Rechnungsdatum"), dateLabel(row.invoice_date)],
    ["due_date", t("Fällig am"), dateLabel(row.due_date)],
    ["counterparty_name", t("Firma"), row.counterparty_name || "–"],
    [
      "total_amount_minor",
      t("Gesamtbetrag"),
      money(row.total_amount_minor, row.currency),
    ],
    ["net_amount_minor", t("Netto"), money(row.net_amount_minor, row.currency)],
    [
      "tax_amount_minor",
      t("Steuer"),
      money(row.tax_amount_minor, row.currency),
    ],
    ["currency", t("Währung"), row.currency],
    ["paid_at", t("Bezahlt am"), dateLabel(row.paid_at)],
    [
      "customer_id",
      t("CRM-Kunde"),
      row.customer_id
        ? link(
            row.customer_name || t("Kunde"),
            "#/customers/" + row.customer_id,
          )
        : t("Nicht zugeordnet"),
    ],
    [
      "customer_service_id",
      t("Angebot / Vorgang"),
      row.customer_service_id
        ? link(
            row.service_name || row.relationship_name || t("Angebot"),
            "#/relationships/" + row.customer_service_id,
          )
        : t("Nicht zugeordnet"),
    ],
  ];
  const overrides = row.overrides || {};
  let rawJSON = row.extracted_json || "{}";
  try {
    rawJSON = JSON.stringify(JSON.parse(rawJSON), null, 2);
  } catch {}
  const nodes = [
    heading(
      invoiceLabel(row),
      `${categories()[row.category]} · ${row.counterparty_name || t("Firma noch nicht erkannt")}`,
      [
        fileLink(row),
        button(
          t("Bearbeiten"),
          () =>
            editInvoice(row, actions).catch((error) =>
              notice(error.message, "error"),
            ),
          { primary: true, iconName: "pen" },
        ),
      ],
    ),
    link(t("← Alle Rechnungen"), "#/invoices"),
    ["failed", "missing", "pending"].includes(row.ingestion_status)
      ? el(
          "div",
          { class: "oj-alert oj-alert-warning", role: "status" },
          icon("triangle-exclamation"),
          " ",
          ingestion()[row.ingestion_status],
          row.ingestion_status === "failed"
            ? t(
                ". Du kannst die Werte manuell bearbeiten oder die Verarbeitung erneut starten.",
              )
            : row.ingestion_status === "pending"
              ? row.category === "payable"
                ? t(
                    ". Du kannst die Daten manuell ergänzen oder die Erkennung in den Einstellungen einrichten.",
                  )
                : t(
                    ". Bitte ergänze die Rechnungsdaten manuell. Die PDF bleibt lokal.",
                  )
              : t(". Die gespeicherten Rechnungsdaten bleiben verfügbar."),
        )
      : null,
    panel(
      t("Rechnungsdaten"),
      el(
        "div",
        { class: "finance-detail-status" },
        el("span", { class: "oj-label" }, t("Zahlungsstatus")),
        statusControl(row, actions),
      ),
      el(
        "dl",
        { class: "finance-invoice-facts" },
        fields.map(([name, label, value]) =>
          el(
            "div",
            {},
            el("dt", {}, label),
            el(
              "dd",
              {},
              el("span", { class: "finance-fact-value" }, value),
              Object.hasOwn(overrides, name)
                ? button(
                    t("Korrektur zurücksetzen"),
                    () => actions.financeReset(id, name),
                    { compact: true, iconName: "rotate-left" },
                  )
                : null,
            ),
          ),
        ),
      ),
      row.category === "payable"
        ? el(
            "div",
            { class: "oj-stack" },
            el("h3", { class: "oj-heading-4" }, t("Ausgaben-Tags")),
            el(
              "div",
              { class: "finance-tag-options" },
              payableTags.map((tag) => {
                const selected = (row.tags || []).includes(tag);
                return el(
                  "button",
                  {
                    class: "oj-tag finance-tag-button",
                    type: "button",
                    "aria-pressed": String(selected),
                    onclick: () =>
                      actions.financePatch(id, {
                        tags: selected
                          ? row.tags.filter((value) => value !== tag)
                          : [...(row.tags || []), tag],
                      }),
                  },
                  selected ? icon("check") : icon("plus"),
                  " ",
                  tag,
                );
              }),
            ),
          )
        : null,
    ),
    panel(
      t("Erkennung"),
      row.category === "revenue"
        ? el(
            "p",
            { class: "oj-helper" },
            t(
              "Einnahmenrechnungen werden ausschließlich lokal verarbeitet. Rechnungsdaten und Kundenangaben pflegst du manuell.",
            ),
          )
        : null,
      facts([
        [
          t("Verarbeitung"),
          ingestion()[row.ingestion_status] || row.ingestion_status,
        ],
        [
          t("Sprache"),
          { deu: t("Deutsch"), eng: t("Englisch") }[row.document_language] ||
            row.document_language ||
            "–",
        ],
        [
          t("Konfidenz"),
          row.confidence_score === null || row.confidence_score === undefined
            ? "–"
            : new Intl.NumberFormat(getLocale(), {
                style: "percent",
                maximumFractionDigits: 0,
              }).format(row.confidence_score),
        ],
        [t("Datei"), row.file_name || "–"],
        [t("Historisch versendet am"), dateLabel(row.send_date)],
      ]),
      row.extraction_notes
        ? el("p", { class: "note-text oj-small" }, t(row.extraction_notes))
        : null,
      el(
        "div",
        { class: "finance-actions" },
        button(t("Erneut verarbeiten"), () => actions.financeReprocess(id), {
          disabled: !row.has_file,
          iconName: "rotate",
        }),
        Object.keys(overrides).length
          ? button(
              t("Alle Korrekturen zurücksetzen"),
              () => actions.financeReset(id),
              { iconName: "rotate-left" },
            )
          : null,
      ),
      el(
        "details",
        { class: "oj-accordion" },
        el("summary", {}, t("Ausgelesener Text")),
        el(
          "div",
          { class: "oj-accordion-body" },
          el(
            "pre",
            { class: "finance-source-text oj-mono" },
            row.ocr_text || t("Noch kein Text gespeichert."),
          ),
        ),
      ),
      el(
        "details",
        { class: "oj-accordion" },
        el("summary", {}, t("Extraktions-JSON")),
        el(
          "div",
          { class: "oj-accordion-body" },
          el("pre", { class: "finance-source-text oj-mono" }, rawJSON),
        ),
      ),
    ),
    panel(
      t("Verarbeitungsprotokoll"),
      table(
        t("Verarbeitungsprotokoll"),
        [t("Zeitpunkt"), t("Vorgang"), t("Status"), t("Meldung")],
        (logs.items || []).map((log) => [
          datetime(log.created_at),
          log.process_type,
          log.status,
          log.message ? t(log.message) : "–",
        ]),
      ),
    ),
    deleteAction,
  ];
  return disposable(nodes, actions);
}

function reportIdentity(row) {
  if (row.logo_url) {
    const logo = customerLogo(row);
    logo.setAttribute("aria-hidden", "true");
    return logo;
  }
  const words = row.name.match(/[\p{L}\p{N}]+/gu) || [];
  const initials = words
    .slice(0, 2)
    .map((word) => [...word][0])
    .join("");
  return el(
    "span",
    {
      class: "customer-logo report-initials",
      "data-tone": (row.name.codePointAt(0) + row.name.length) % 4,
      "aria-hidden": "true",
    },
    initials.toLocaleUpperCase(getLocale()) || "–",
  );
}

function reportInvoices(row, category, actions) {
  return el(
    "div",
    { class: "report-detail" },
    row.customer_id ? link(row.name, "#/customers/" + row.customer_id) : null,
    el(
      "ul",
      { "aria-label": t("Rechnungen") },
      row.invoices.map((invoice) =>
        el(
          "li",
          {},
          invoiceReference(invoice, actions, category),
          el("span", { class: "oj-muted" }, dateLabel(invoice.invoice_date)),
          el(
            "span",
            {
              class: invoice.is_overdue
                ? "oj-badge oj-badge-danger"
                : "oj-badge",
              title: invoice.due_date
                ? t("Fällig am") + " " + dateLabel(invoice.due_date)
                : undefined,
            },
            invoice.is_overdue ? t("Überfällig") : states()[invoice.status],
          ),
          moneyCell(invoice.total_amount_minor, invoice.currency),
        ),
      ),
    ),
  );
}

function reportRow(row, columnCount, category, actions) {
  const toggle = el(
    "button",
    { type: "button", class: "report-party", "aria-expanded": "false" },
    reportIdentity(row),
    row.name,
  );
  let details;
  function expand() {
    toggle.focus({ preventScroll: true });
    if (details) {
      details.remove();
      details = null;
      toggle.removeAttribute("aria-controls");
    } else {
      const id = "report-invoices-" + ++groupNumber;
      details = el(
        "tr",
        { id },
        el(
          "td",
          { colspan: columnCount },
          reportInvoices(row, category, actions),
        ),
      );
      toggle.setAttribute("aria-controls", id);
      group.after(details);
    }
    toggle.setAttribute("aria-expanded", String(Boolean(details)));
  }
  const group = el(
    "tr",
    { class: "report-group", onclick: expand },
    el("td", {}, toggle),
    el(
      "td",
      {},
      el("span", { class: "report-label" }, t("Belege"), " "),
      row.invoice_count,
    ),
    el(
      "td",
      {},
      el("span", { class: "report-label" }, t("Letzte Rechnung"), " "),
      dateLabel(row.last_invoice_date),
    ),
    el(
      "td",
      {},
      el(
        "span",
        { class: "report-share" },
        row.share === null
          ? null
          : el("progress", {
              class: "oj-progress",
              "aria-hidden": "true",
              value: Math.max(0, Math.min(1, row.share)),
            }),
        el("span", {}, percent(row.share)),
      ),
    ),
    el(
      "td",
      {},
      money(row.total_amount_minor, row.currency),
      icon("chevron-right"),
    ),
  );
  return group;
}

function reportTable(data, params, actions) {
  const payable = data.category === "payable";
  const mixed = data.currency === "mixed";
  const title = payable ? t("Lieferanten") : t("Kunden");
  const searchLabel = payable ? t("Lieferant suchen") : t("Kunde suchen");
  const columns = [
    { label: payable ? t("Lieferant") : t("Kunde"), key: "name" },
    { label: t("Belege"), key: "invoice_count" },
    { label: t("Letzte Rechnung"), key: "last_invoice_date" },
    { label: mixed ? t("Anteil je Währung") : t("Anteil"), key: "share" },
    { label: payable ? t("Ausgaben") : t("Umsatz"), key: "total_amount_minor" },
  ];
  const selected = columns.find(({ key }) => key === params.get("sort"));
  const sorting = {
    sort: selected?.key ?? "total_amount_minor",
    order: selected && params.get("order") === "asc" ? "asc" : "desc",
    groupBy: mixed ? (row) => row.currency : null,
    onChange(sort, order) {
      routeFilter(
        "/finance-customers",
        params,
        { sort, order },
        { replace: true },
      );
    },
  };
  const count = el("span", {
    class: "oj-badge",
    role: "status",
    "aria-label": title,
  });
  const results = el("div", { class: "report-table" });
  const groups = (data.by_currency ?? [data]).flatMap(({ currency, items }) =>
    items.map((row) => ({
      ...row,
      currency,
      name: row.name || t("Nicht zugeordnet"),
    })),
  );
  function search(value) {
    const term = value.normalize("NFC").trim().toLocaleLowerCase(getLocale());
    const matches = groups.filter((row) =>
      row.name.normalize("NFC").toLocaleLowerCase(getLocale()).includes(term),
    );
    const parties = new Set(matches.map((row) => row.party_key));
    count.textContent = parties.size.toLocaleString(getLocale());
    results.replaceChildren(
      sortableTable(
        title,
        columns,
        matches,
        (row) => reportRow(row, columns.length, data.category, actions),
        sorting,
      ),
    );
  }
  search(params.get("search") || "");
  return el(
    "section",
    { class: "oj-stack report-results" },
    el(
      "div",
      { class: "oj-section-header" },
      el(
        "div",
        { class: "oj-inline" },
        el("h2", { class: "oj-heading-2" }, title),
        count,
      ),
      el(
        "div",
        { class: "report-search" },
        icon("magnifying-glass"),
        el("input", {
          type: "search",
          class: "oj-input",
          name: "search",
          "aria-label": searchLabel,
          placeholder: searchLabel,
          value: params.get("search") || "",
          oninput: (event) => {
            const value = event.target.value;
            routeFilter(
              "/finance-customers",
              params,
              { search: value },
              { replace: true },
            );
            search(value);
          },
        }),
      ),
    ),
    results,
  );
}

function reportMetric(data, status, label, filter) {
  const key = status === "all" ? "total" : status;
  const reports = data.by_currency ?? [data];
  const count = reports.reduce((n, report) => n + report[key].invoice_count, 0);
  const amounts = reports.map((report) =>
    el(
      "span",
      { class: "report-amount" },
      money(
        report[key].total_amount_minor,
        report.currency,
        data.currency === "mixed" ? "code" : "symbol",
      ),
    ),
  );
  return metric(
    label,
    amounts.length ? amounts : "–",
    t("invoice.count", { count }),
    {
      "aria-pressed": String(status === data.status),
      onclick: () => filter({ status }),
    },
  );
}

export async function financeCustomers(
  actions,
  params = new URLSearchParams(),
) {
  params = restoreParams("finance-customers", params);
  const data = await api(financePath + "/revenue-overview", {
    query: {
      category: params.get("category"),
      year: params.get("year"),
      currency: params.get("currency"),
      status: params.get("status"),
    },
  });
  const filter = (values) => routeFilter("/finance-customers", params, values);
  const year = selectField(t("Jahr"), "year", {
    options: [
      ["all", t("Alle Jahre")],
      ...data.years.map((value) => [value, value]),
    ],
    value: data.year,
    onchange: (event) => filter({ year: event.target.value }),
  });
  year.querySelector(".oj-label").classList.add("oj-sr-only");
  year.append(icon("calendar-days"));
  const currency = selectField(t("Währung"), "currency", {
    options: [
      ...data.currencies.map((value) => [value, value]),
      ["mixed", t("Mixed")],
    ],
    value: data.currency,
    onchange: (event) => filter({ currency: event.target.value }),
  });
  currency.querySelector(".oj-label").classList.add("oj-sr-only");
  return disposable(
    [
      el(
        "div",
        { class: "oj-stack finance-report" },
        heading(t("Auswertung")),
        el(
          "div",
          { class: "oj-section-header report-filters" },
          invoiceCategoryControl(data.category, (category) =>
            filter({ category }),
          ),
          el("div", { class: "oj-inline" }, year, currency),
        ),
        el(
          "div",
          {
            class: "report-metrics",
            role: "group",
            "aria-label": t("Kennzahlen"),
          },
          reportMetric(
            data,
            "all",
            data.category === "payable"
              ? t("Ausgaben gesamt")
              : t("Umsatz gesamt"),
            filter,
          ),
          reportMetric(data, "open", t("Noch offen"), filter),
          reportMetric(data, "overdue", t("Davon überfällig"), filter),
        ),
        reportTable(data, params, actions),
      ),
    ],
    actions,
  );
}

export function withFinanceRefresh(nodes, actions) {
  return disposable(nodes, actions);
}

export function customerFinanceSections(row, actions) {
  const figure = (label, value) =>
    el(
      "div",
      { class: "oj-metric" },
      el("dt", { class: "oj-metric-label" }, label),
      el("dd", { class: "oj-metric-value" }, value),
    );
  return [
    panel(t("Rechnungen"), invoiceTable(row.invoices || [], actions)),
    panel(
      t("Kennzahlen"),
      el(
        "dl",
        { class: "finance-customer-metrics" },
        figure(t("Rechnungen"), row.invoice_count || 0),
        figure(t("Seit letzter Rechnung"), customerDays(row)),
        figure(
          t("Kundenbeziehung"),
          row.invoice_count
            ? t("duration.months", { count: row.active_months })
            : "–",
        ),
      ),
      currencyMetrics(row).map((stat) =>
        el(
          "section",
          { class: "finance-customer-currency oj-stack" },
          el(
            "h3",
            { class: "oj-heading-4" },
            t("Umsatz · {currency}", { currency: stat.currency }),
          ),
          el(
            "dl",
            { class: "finance-customer-metrics" },
            figure(
              t("Umsatz gesamt"),
              money(currencyTotal(stat), stat.currency),
            ),
            figure(
              t("Pro aktivem Monat"),
              money(currencyAverage(stat), stat.currency),
            ),
            figure(
              t("Noch offen"),
              money(stat.open_amount_minor, stat.currency),
            ),
          ),
        ),
      ),
    ),
  ];
}

export async function financeSettings(actions, params = new URLSearchParams()) {
  const row = await api(financePath + "/settings");
  const creationSettings = await invoiceCreationSettings();
  const models = row.models || [{ id: "gpt-4o-mini", label: "GPT-4o Mini" }];
  const error = el("p", {
    class: "oj-alert oj-alert-danger",
    role: "alert",
    hidden: true,
    tabindex: -1,
  });
  const save = el(
    "button",
    { type: "submit", class: "oj-button oj-button-primary" },
    t("Einstellungen speichern"),
  );
  const keyField = field(t("Neuer OpenAI-Schlüssel"), "openai_api_key", {
    type: "password",
    autocomplete: "off",
    placeholder: row.openai_api_key_present
      ? t("Gespeicherten Schlüssel ersetzen")
      : "sk-…",
    helper: t(
      "Der Schlüssel bleibt auf deinem Rechner und wird nicht an den Browser zurückgegeben.",
    ),
  });
  const keyStatus = el("div", { class: "finance-key-status" });
  const keyRemove = () => {
    const control = button(
      t("Schlüssel entfernen"),
      () => actions.financeKeyRemove(),
      { danger: true, iconName: "trash" },
    );
    control.dataset.financeKeyRemove = "";
    return control;
  };
  function updateKeyStatus() {
    keyStatus.replaceChildren(
      ...[
        el(
          "p",
          { class: "oj-small" },
          t("OpenAI: "),
          el(
            "span",
            {
              class:
                "oj-badge oj-badge-" +
                (row.openai_api_key_error
                  ? "warning"
                  : row.openai_api_key_present
                    ? "success"
                    : "neutral"),
            },
            row.openai_api_key_error
              ? t("Erneut einrichten")
              : row.openai_api_key_present
                ? t("Gespeichert · •••• {last4}", {
                    last4: row.openai_api_key_last4 || "",
                  })
                : t("Nicht konfiguriert"),
          ),
        ),
        row.openai_api_key_error
          ? el(
              "p",
              { class: "oj-alert oj-alert-warning", role: "status" },
              t(
                "Der gespeicherte Schlüssel ist auf dieser Datenbank nicht lesbar. Bitte erneut eingeben.",
              ),
            )
          : null,
      ].filter(Boolean),
    );
  }
  updateKeyStatus();
  const provider = el(
    "div",
    {
      class: "oj-segmented finance-provider",
      role: "radiogroup",
      "aria-label": t("Erkennungsdienst"),
    },
    [
      ["api", "OpenAI API"],
      ["codex_cli", "Codex CLI"],
    ].map(([value, label]) =>
      el(
        "label",
        {},
        el("input", {
          type: "radio",
          name: "recognition_provider",
          value,
          checked: value === (row.recognition_provider ?? "api"),
        }),
        el("span", {}, label),
      ),
    ),
  );
  const apiFields = el(
    "fieldset",
    { class: "finance-provider-fields oj-stack", "aria-label": "OpenAI API" },
    keyStatus,
    keyField,
    field(t("Erkennungsmodell"), "model", {
      value: row.model || "gpt-4o-mini",
      options: models.map(({ id, label }) => [id, label]),
      helper: t(
        "Wird ausschließlich für die automatische Erkennung von Ausgabenrechnungen verwendet.",
      ),
    }),
    el(
      "div",
      { class: "finance-actions finance-key-actions" },
      button(
        t("Schlüssel prüfen"),
        async (event) => {
          const control = event.currentTarget;
          control.disabled = true;
          try {
            await actions.financeKeyTest(
              form.elements.namedItem("openai_api_key").value.trim(),
              form.elements.namedItem("model").value,
            );
          } finally {
            control.disabled = false;
          }
        },
        {
          iconName: "check",
          disabled:
            !row.openai_api_key_present &&
            !keyField.querySelector("input").value,
        },
      ),
      row.openai_api_key_present ? keyRemove() : null,
    ),
  );
  const cliStatus = el("p", {
    class: "oj-small",
    role: "status",
    hidden: true,
  });
  const cliTest = button(
    t("Codex CLI prüfen"),
    async () => {
      cliTest.disabled = true;
      cliStatus.hidden = false;
      cliStatus.textContent = t("Installation und Anmeldung werden geprüft …");
      try {
        await api(financePath + "/settings/test-cli", {
          method: "POST",
          body: {},
        });
        cliStatus.textContent = t("Codex CLI ist installiert und angemeldet.");
      } catch (err) {
        cliStatus.textContent = err.message;
      } finally {
        cliTest.disabled = false;
      }
    },
    { iconName: "check" },
  );
  const cliFields = el(
    "div",
    { class: "finance-provider-fields oj-stack" },
    el(
      "p",
      { class: "oj-small" },
      t(
        "Codex CLI nutzt deine Anmeldung und das Standardmodell der CLI. Melde dich im Terminal mit „codex login“ an. Ein API-Schlüssel in Pitchary ist dafür nicht nötig.",
      ),
    ),
    el("div", { class: "finance-actions" }, cliTest, cliStatus),
  );
  const scan = button(t("Ordner jetzt einlesen"), () => actions.financeScan(), {
    iconName: "folder-open",
  });
  const scanHint = el(
    "p",
    { class: "oj-helper", hidden: true },
    t("Speichere die Änderungen vor dem Scan."),
  );
  function updateProvider() {
    const cli =
      form.elements.namedItem("recognition_provider").value === "codex_cli";
    apiFields.hidden = cli;
    apiFields.disabled = cli;
    cliFields.hidden = !cli;
    const pending =
      cli !== (row.recognition_provider === "codex_cli") ||
      form.elements.namedItem("payable_folder").value !==
        (row.payable_folder || "") ||
      (!cli &&
        (form.elements.namedItem("model").value !== row.model ||
          Boolean(keyField.querySelector("input").value.trim())));
    scan.disabled = pending;
    scanHint.hidden = !pending;
  }
  const watchStatus = el("div", { class: "oj-stack" });
  function updateWatchStatus() {
    const { watcher = {}, tools = {} } = row;
    watchStatus.replaceChildren(
      facts([
        [t("Status"), watcher.running ? t("Aktiv") : t("Kein Ordner aktiv")],
        [
          t("Letzter Scan"),
          watcher.last_scan ? datetime(watcher.last_scan) : t("Noch kein Scan"),
        ],
        [t("PDF-Text"), tools.text ? t("Verfügbar") : t("Nicht verfügbar")],
        [t("OCR"), tools.ocr ? t("Verfügbar") : t("Nicht verfügbar")],
      ]),
    );
    if (watcher.error)
      watchStatus.append(
        el(
          "p",
          { class: "oj-alert oj-alert-warning", role: "status" },
          watcher.error,
        ),
      );
  }
  updateWatchStatus();
  const form = el(
    "form",
    {
      class: "finance-settings-form oj-stack",
      onsubmit: async (event) => {
        event.preventDefault();
        if (save.disabled) return;
        error.hidden = true;
        save.disabled = true;
        save.setAttribute("aria-busy", "true");
        try {
          const body = Object.fromEntries(new FormData(form));
          if (!body.openai_api_key) delete body.openai_api_key;
          const result = await api(financePath + "/settings", {
            method: "PATCH",
            body,
          });
          Object.assign(row, result);
          keyField.querySelector("input").value = "";
          keyField.querySelector("input").placeholder =
            row.openai_api_key_present
              ? t("Gespeicherten Schlüssel ersetzen")
              : "sk-…";
          updateKeyStatus();
          const keyActions = form.querySelector(".finance-key-actions");
          if (
            row.openai_api_key_present &&
            !keyActions.querySelector("[data-finance-key-remove]")
          )
            keyActions.append(keyRemove());
          keyActions.querySelector("button").disabled =
            !row.openai_api_key_present;
          updateWatchStatus();
          form.elements.namedItem("payable_folder").value =
            row.payable_folder || "";
          updateProvider();
          notice(t("Finanz-Einstellungen gespeichert."));
        } catch (err) {
          error.textContent = err.message;
          error.hidden = false;
          error.focus();
        } finally {
          save.disabled = false;
          save.removeAttribute("aria-busy");
        }
      },
    },
    panel(
      t("Ordnerüberwachung"),
      el(
        "p",
        { class: "oj-small oj-muted" },
        t(
          "Gib den absoluten Pfad zum Ausgaben-Ordner an. Pitchary liest PDFs beim Start und bei Änderungen bis zu zwei Unterordner tief ein.",
        ),
      ),
      el(
        "div",
        { class: "finance-form-grid" },
        field(t("Ausgaben-Ordner"), "payable_folder", {
          value: row.payable_folder || "",
          placeholder: t("/Users/…/Rechnungen/Ausgaben"),
          wide: true,
        }),
      ),
      watchStatus,
      el("div", { class: "finance-actions" }, scan, scanHint),
    ),
    panel(
      t("Automatische Erkennung"),
      provider,
      apiFields,
      cliFields,
      el(
        "p",
        { class: "oj-small oj-muted" },
        t(
          "Beide Verfahren senden den ausgelesenen Text von Ausgabenrechnungen an OpenAI. Die PDF bleibt auf deinem Rechner.",
        ),
      ),
    ),
    error,
    el("div", { class: "finance-actions" }, save),
  );
  form.addEventListener("input", updateProvider);
  form.addEventListener("change", updateProvider);
  updateProvider();
  keyField.querySelector("input").addEventListener("input", () => {
    apiFields.querySelector(".finance-key-actions button").disabled =
      !row.openai_api_key_present &&
      !keyField.querySelector("input").value.trim();
  });
  const general = appSettings(row.app_version);
  const sections = [
    {
      id: "general",
      label: t("Allgemein"),
      content: general.content,
    },
    {
      id: "company",
      label: t("Firma"),
      content: [creationSettings.companyNode],
    },
    {
      id: "creation",
      label: t("Rechnungserstellung"),
      content: [creationSettings.node],
    },
    { id: "outgoing", label: t("Ausgangsrechnung"), content: [form] },
  ];
  const requested = params.get("tab");
  const active = ["recognition", "watcher"].includes(requested)
    ? "outgoing"
    : sections.some(({ id }) => id === requested)
      ? requested
      : "general";
  const tabs = el(
    "div",
    { class: "oj-tabs finance-settings-tabs", "data-oj-tabs": true },
    el(
      "div",
      {
        class: "oj-tab-list finance-settings-tab-list",
        role: "tablist",
        "aria-label": t("Einstellungen"),
      },
      sections.map((section) =>
        el(
          "button",
          {
            type: "button",
            class: "oj-tab",
            role: "tab",
            id: "settings-tab-" + section.id,
            "aria-controls": "settings-panel-" + section.id,
            "aria-selected": String(section.id === active),
            "data-settings-tab": section.id,
          },
          section.label,
        ),
      ),
    ),
  );
  for (const section of sections) {
    const content = el(
      "section",
      {
        class: "oj-tab-panel oj-stack",
        role: "tabpanel",
        id: "settings-panel-" + section.id,
        "aria-labelledby": "settings-tab-" + section.id,
      },
      section.id !== "general" &&
        el("h1", { class: "oj-sr-only" }, t("Einstellungen")),
      section.content,
    );
    tabs.append(content);
  }
  tabs.addEventListener("oj:change", (event) => {
    const id = event.detail?.tab?.dataset.settingsTab;
    if (!sections.some((section) => section.id === id)) return;
    const next = new URLSearchParams(params);
    if (id === "general") next.delete("tab");
    else next.set("tab", id);
    history.replaceState(
      null,
      "",
      "#/finance-settings" + (next.size ? "?" + next : ""),
    );
  });
  const result = [tabs];
  result.dispose = () => {
    general.dispose();
    creationSettings.dispose();
  };
  return result;
}
