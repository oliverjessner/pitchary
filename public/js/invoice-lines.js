import { el, field, icon, link } from "./dom.js";
import { t, getLocale } from "./i18n.js";
import { initDropdowns } from "../vendor/oj-designsystem/index.js";
import { priceForTotal } from "./invoice-price.js";

const units = () => [
  ["C62", t("Stück")],
  ["HUR", t("Stunde")],
  ["DAY", t("Tag")],
  ["MON", t("Monat")],
  ["ANN", t("Jahr")],
  ["KGM", t("Kilogramm")],
  ["MTR", t("Meter")],
  ["LTR", t("Liter")],
  ["LS", t("Pauschale")],
];
const numberText = (value) =>
  getLocale().startsWith("de")
    ? String(value).replace(".", ",")
    : String(value).replace(",", ".");
function priceText(value) {
  if (!/^\d+(?:[.,]\d{1,4})?$/.test(value)) return value;
  const [whole, fraction = ""] = String(value).split(/[.,]/);
  return numberText(whole + "." + fraction.padEnd(2, "0"));
}
const iconButton = (label, glyph, attrs) =>
  el(
    "button",
    {
      type: "button",
      class: "oj-icon-button",
      "aria-label": label,
      title: label,
      ...attrs,
    },
    icon(glyph),
  );

export function invoiceLines({
  state,
  control,
  newLine,
  changed,
  scheduleCalculation,
  defaultRate,
  onTaxChange,
}) {
  const expanded = new WeakSet();
  const invalidTotals = new WeakMap();
  const amounts = new Map();
  let dragged, cleanup;
  const header = el(
    "thead",
    {},
    el(
      "tr",
      {},
      [
        t("Position"),
        t("Bezeichnung"),
        t("Menge"),
        t("Einheit"),
        t("Einzelpreis"),
        t("Steuer"),
        t("Gesamt"),
        t("Aktionen"),
      ].map((label, i) =>
        el(
          "th",
          { scope: "col" },
          i === 0 || i === 7
            ? el("span", { class: "oj-sr-only" }, label)
            : label,
        ),
      ),
    ),
  );
  const table = el("table", {
    class: "invoice-items",
    "aria-label": t("Rechnungspositionen"),
  });
  const node = el("div", { class: "invoice-lines" }, table);

  function refresh(index) {
    changed();
    render();
    onTaxChange();
    table.tBodies[Math.min(index, state.items.length - 1)]
      .querySelector('[name="name"]')
      .focus();
  }
  function insert(index = state.items.length, item = newLine()) {
    state.items.splice(index, 0, item);
    refresh(index);
  }
  function move(from, to) {
    if (from === to) return;
    state.items.splice(to, 0, ...state.items.splice(from, 1));
    refresh(to);
  }
  function actions(item, index) {
    const entry = (label, glyph, onclick, disabled = false, danger = false) =>
      el(
        "button",
        {
          type: "button",
          role: "menuitem",
          class: "oj-menu-item" + (danger ? " oj-menu-item-danger" : ""),
          onclick,
          disabled,
        },
        icon(glyph),
        label,
      );
    return el(
      "div",
      { class: "oj-dropdown", "data-oj-dropdown": true },
      iconButton(t("Positionsmenü"), "ellipsis", {
        "data-oj-dropdown-trigger": true,
      }),
      el(
        "div",
        { class: "oj-menu", "data-oj-dropdown-menu": true, hidden: true },
        entry(t("Position duplizieren"), "copy", () =>
          insert(index + 1, { ...item }),
        ),
        entry(
          t("Position nach oben"),
          "arrow-up",
          () => move(index, index - 1),
          index === 0,
        ),
        entry(
          t("Position nach unten"),
          "arrow-down",
          () => move(index, index + 1),
          index === state.items.length - 1,
        ),
        entry(
          t("Position entfernen"),
          "trash",
          () => {
            state.items.splice(index, 1);
            refresh(index);
          },
          state.items.length === 1,
          true,
        ),
      ),
    );
  }
  function dragHandle(index) {
    return el(
      "span",
      {
        class: "invoice-grip",
        draggable: "true",
        title: t("Zum Sortieren ziehen"),
        ondragstart(event) {
          dragged = index;
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", String(index + 1));
        },
        ondragend() {
          dragged = undefined;
          clearTarget();
        },
      },
      icon("grip-vertical"),
    );
  }
  function clearTarget() {
    table.querySelector("[data-drop]")?.removeAttribute("data-drop");
  }
  function row(item, index) {
    const numeric = { inputmode: "decimal", required: true, maxlength: 20 };
    const amountField = field(t("Gesamt"), "line_total", {
      inputmode: "decimal",
      maxlength: 16,
      value: invalidTotals.get(item) ?? "",
    });
    const amount = amountField.querySelector("input");
    const resetTotal = () => {
      invalidTotals.delete(item);
      amount.setCustomValidity("");
      amount.removeAttribute("aria-invalid");
      amount.value = "";
    };
    const quantity = control(
      t("Menge"),
      "quantity",
      { ...numeric, value: numberText(item.quantity) },
      item,
      resetTotal,
    );
    const priceField = control(
      t("Netto-Einzelpreis"),
      "unit_price",
      { ...numeric, value: priceText(item.unit_price) },
      item,
      resetTotal,
    );
    const price = priceField.querySelector("input");
    price.addEventListener("blur", () => {
      price.value = priceText(price.value);
    });
    const invalidMessage = t(
      "Bitte Menge und Gesamtbetrag prüfen. Der Einzelpreis darf höchstens vier Nachkommastellen haben.",
    );
    if (invalidTotals.has(item)) {
      amount.setCustomValidity(invalidMessage);
      amount.setAttribute("aria-invalid", "true");
    }
    amount.addEventListener("input", () => {
      const next = priceForTotal(amount.value, item.quantity);
      if (next === null) {
        invalidTotals.set(item, amount.value);
        amount.setCustomValidity(invalidMessage);
        amount.setAttribute("aria-invalid", "true");
        changed(true);
        return;
      }
      const entered = amount.value;
      price.value = numberText(next);
      price.dispatchEvent(new Event("input", { bubbles: true }));
      amount.value = entered;
    });
    amount.addEventListener("blur", () => {
      scheduleCalculation();
    });
    amounts.set(item, amount);

    const reason = control(
      t("Steuergrund"),
      "tax_reason",
      { maxlength: 1000, required: item.tax_category === "E" },
      item,
    );
    const reasonInput = reason.querySelector("input");
    const details = el(
      "tr",
      {
        class: "invoice-line-details",
        id: "line-details-" + index,
        hidden: !expanded.has(item),
      },
      el(
        "td",
        { colspan: 8 },
        el(
          "div",
          { class: "finance-form-grid" },
          control(
            t("Beschreibung"),
            "description",
            { type: "textarea", maxlength: 10000 },
            item,
          ),
          reason,
        ),
        item.customer_service_id
          ? el(
              "p",
              { class: "oj-helper" },
              t(
                "Preisvorschlag als Netto-Einzelpreis: {source}. Menge und Leistung bitte prüfen.",
                {
                  source:
                    item.price_source === "accepted"
                      ? t("vereinbarter Preis")
                      : t("Angebotspreis"),
                },
              ),
              " ",
              link(
                t("Angebot öffnen"),
                "#/relationships/" + item.customer_service_id,
              ),
            )
          : null,
      ),
    );
    const toggle = iconButton(t("Positionsdetails"), "chevron-right", {
      "aria-controls": details.id,
      "aria-expanded": String(!details.hidden),
      onclick: () => showDetails(details.hidden),
    });
    function showDetails(open) {
      if (open) expanded.add(item);
      else expanded.delete(item);
      details.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
    }
    reasonInput.addEventListener("invalid", () => showDetails(true));
    const rate = control(
      t("Steuersatz (%)"),
      "tax_rate",
      { ...numeric, value: numberText(item.tax_rate) },
      item,
    );
    const rateInput = rate.querySelector("input");
    rate.hidden = rateInput.disabled = item.tax_category !== "S";
    const category = control(
      t("Steuerbehandlung"),
      "tax_category",
      {
        options: [
          ["S", "%"],
          ["AE", "RC"],
          ["E", t("Frei")],
        ],
      },
      item,
      (value) => {
        rate.hidden = rateInput.disabled = value !== "S";
        item.tax_rate = value === "S" ? defaultRate() : "0";
        rateInput.value = numberText(item.tax_rate);
        if (item.tax_reason === "Reverse Charge" && value !== "AE")
          item.tax_reason = reasonInput.value = "";
        reasonInput.required = value === "E";
        if (reasonInput.required && !item.tax_reason) showDetails(true);
        onTaxChange();
      },
    );
    const categorySelect = category.querySelector("select");
    for (const [i, label] of [
      t("Besteuerung mit Steuersatz"),
      t("Reverse Charge"),
      t("Steuerbefreiung / Kleinunternehmen"),
    ].entries())
      categorySelect.options[i].title = label;
    const menu = actions(item, index);
    const cell = (...children) => el("td", {}, children);
    const moneyField = (input) =>
      el(
        "div",
        { class: "invoice-amount" },
        input,
        el("span", { "aria-hidden": "true" }),
      );
    return el(
      "tbody",
      {
        class: "invoice-line",
        "aria-label": t("Position {position}", { position: index + 1 }),
        onkeydown(event) {
          if (
            event.key === "Enter" &&
            !event.isComposing &&
            event.target.matches("input")
          ) {
            event.preventDefault();
            if (!event.repeat && amount.validity.customError === false)
              insert(index + 1);
          }
        },
        oncontextmenu(event) {
          if (event.target.closest("input,textarea,select")) return;
          event.preventDefault();
          menu.querySelector("button").click();
        },
        ondragover(event) {
          if (dragged === undefined) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          clearTarget();
          if (dragged !== index)
            event.currentTarget.dataset.drop =
              dragged < index ? "after" : "before";
        },
        ondrop(event) {
          if (dragged === undefined) return;
          event.preventDefault();
          const from = dragged;
          dragged = undefined;
          clearTarget();
          move(from, index);
        },
      },
      el(
        "tr",
        { class: "invoice-line-main" },
        cell(
          el(
            "div",
            { class: "invoice-line-controls" },
            dragHandle(index),
            toggle,
          ),
        ),
        cell(
          control(
            t("Bezeichnung"),
            "name",
            { required: true, maxlength: 500 },
            item,
          ),
        ),
        cell(quantity),
        cell(control(t("Einheit"), "unit", { options: units() }, item)),
        cell(moneyField(priceField)),
        cell(el("div", { class: "invoice-line-tax" }, category, rate)),
        cell(moneyField(amountField)),
        cell(menu),
      ),
      details,
    );
  }
  function updateCurrency() {
    const symbol = new Intl.NumberFormat(getLocale(), {
      style: "currency",
      currency: state.currency,
    })
      .formatToParts(0)
      .find((part) => part.type === "currency").value;
    for (const node of table.querySelectorAll(".invoice-amount > span"))
      node.textContent = symbol;
  }
  function render() {
    cleanup?.();
    amounts.clear();
    table.replaceChildren(header, ...state.items.map(row));
    cleanup = initDropdowns(table);
    updateCurrency();
    scheduleCalculation();
  }
  function updateAmounts(items) {
    state.items.forEach((item, index) => {
      const input = amounts.get(item);
      if (input && input !== document.activeElement && !invalidTotals.has(item))
        input.value = items
          ? numberText((items[index].net_amount_minor / 100).toFixed(2))
          : "";
    });
  }
  return {
    node,
    render,
    insert,
    updateAmounts,
    updateCurrency,
    invalidTotal: () =>
      amounts.get(state.items.find((item) => invalidTotals.has(item))),
    dispose: () => cleanup?.(),
  };
}
