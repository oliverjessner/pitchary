import {
  el,
  field,
  options,
  labels,
  minor,
  money,
  decimal,
  icon,
} from "./dom.js";
import { createMultiselect } from "../vendor/oli-designsystem/index.js";
import { today } from "./calendar.js";
import { t } from "./i18n.js";
function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}
function section(title, ...content) {
  return el(
    "fieldset",
    { class: "offer-section" },
    el("legend", { class: "oj-heading-4" }, title),
    el("div", { class: "oj-stack" }, content),
  );
}
function customerPicker(customers) {
  const picker = createMultiselect({
    label: t("Kunden"),
    name: "customer_ids",
    options: customers.map(({ id, name, website }) => ({
      value: id,
      label: website ? name + "\n" + new URL(website).host : name,
    })),
    labels: {
      placeholder: t("Kunden auswählen"),
      search: t("Kunden suchen"),
      searchPlaceholder: t("Name oder Website"),
      reset: t("Auswahl aufheben"),
      empty: t("Keine passenden Kunden."),
      noResults: t("Keine passenden Kunden."),
    },
    formatSelection: (selected) =>
      selected.length === 0
        ? t("Kunden auswählen")
        : selected.length === 1
          ? selected[0].label
          : t("{selected} von {total} ausgewählt", {
              selected: selected.length,
              total: customers.length,
            }),
  });
  const { node } = picker;
  node.querySelector(".oj-multiselect-trigger").autofocus = true;
  if (customers.length > 1) {
    // Use the matches already filtered by OJ, retaining selections outside the search.
    const search = node.querySelector('input[type="search"]');
    const matches = () =>
      node.querySelectorAll(
        'label:not([hidden]) input[name="customer_ids"]:not(:checked)',
      );
    const all = el("button", {
      type: "button",
      class: "oj-button oj-button-secondary oj-button-compact",
      onclick: () => {
        search.focus();
        picker.setValue(
          [...picker.value(), ...Array.from(matches(), (input) => input.value)],
          { emit: true },
        );
      },
    });
    function updateMatches() {
      setText(
        all,
        search.value.trim() ? t("Treffer auswählen") : t("Alle auswählen"),
      );
      all.disabled = matches().length === 0;
    }
    node.querySelector(".oj-multiselect-options").before(all);
    search.addEventListener("input", updateMatches);
    node.addEventListener("oj:change", updateMatches);
    updateMatches();
  }
  return picker;
}
export function createOfferForm({ customers, services, customer, service }) {
  const fields = [];
  if (service)
    fields.push(
      el(
        "div",
        { class: "offer-context" },
        icon("briefcase"),
        el(
          "div",
          {},
          el("p", { class: "oj-small oj-muted" }, t("Dienstleistung")),
          el("strong", {}, service.name),
        ),
        el("input", { type: "hidden", name: "service_id", value: service.id }),
      ),
    );
  else
    fields.push(
      field(t("Dienstleistung"), "service_id", {
        value: "",
        options: [
          ["", t("Dienstleistung auswählen")],
          ...services.map((s) => [s.id, s.name]),
        ],
        required: true,
        wide: true,
      }),
    );
  const picker = customer ? null : customerPicker(customers);
  fields.push(
    section(
      t("Kunde & Ansprechpartner"),
      el(
        "div",
        { class: "form-grid" },
        picker?.node ??
          field(t("Kunde"), "customer_id", {
            value: customer?.id ?? "",
            options: [
              ["", t("Kunde auswählen")],
              ...customers.map((c) => [c.id, c.name]),
            ],
            required: true,
            autofocus: true,
          }),
        field(t("Ansprechpartner"), "primary_employee_id", {
          options: [["", t("Zuerst Kunde auswählen")]],
          disabled: true,
        }),
      ),
    ),
  );
  const priceField = field(t("Angebotspreis"), "price", {
    value: "",
    required: true,
    inputmode: "decimal",
    placeholder: t("z. B. 400,00"),
    maxlength: 14,
  });
  const priceError = el("p", {
    class: "oj-helper oj-helper-error",
    hidden: true,
  });
  const priceHint = el(
    "p",
    { class: "oj-helper" },
    picker
      ? t(
          "Dieser Preis gilt pro Kunde. Ohne Tausendertrennzeichen, z. B. 400,00.",
        )
      : t("Ohne Tausendertrennzeichen, z. B. 400,00."),
  );
  fields.push(
    section(
      t("Angebotsdetails"),
      field(t("Angebotsdatum"), "offer_date", {
        type: "date",
        value: today(),
        required: true,
      }),
      el(
        "div",
        { class: "offer-money-row" },
        priceField,
        field(t("Währung"), "currency", {
          value: "EUR",
          options: [
            ["EUR", "EUR"],
            ["USD", "USD"],
            ["GBP", "GBP"],
          ],
        }),
      ),
      priceHint,
      priceError,
      el(
        "div",
        { class: "offer-terms-row" },
        field(t("Abrechnung"), "billing_type", {
          value: "one_time",
          options: options(labels.billing),
        }),
        field(t("Pitch-Kanal"), "pitch_channel", {
          value: "email",
          options: options(labels.channel),
        }),
      ),
    ),
  );
  const summaryTitle = el("strong", {}),
    summaryDetail = el("span", { class: "oj-small oj-muted" });
  const summary = el(
    "div",
    {
      class: "offer-summary",
      role: "status",
      "aria-live": "polite",
      "aria-atomic": "true",
    },
    summaryTitle,
    summaryDetail,
  );
  function customerIds(form) {
    return (
      picker?.value() ??
      [form.elements.namedItem("customer_id").value].filter(Boolean)
    );
  }
  function setup(form, { save }, loadContacts) {
    const price = form.elements.namedItem("price");
    let touched = false;
    priceHint.id = price.id + "-help";
    priceError.id = price.id + "-error";
    price.setAttribute("aria-describedby", priceHint.id + " " + priceError.id);
    function update(event) {
      // The picker reports selection through oj:change, including resets and bulk actions.
      if (event && picker?.node.contains(event.target)) return;
      const selected = customerIds(form).length;
      const selectedService =
        service ??
        services.find(
          (s) => s.id === form.elements.namedItem("service_id").value,
        );
      const exclusiveConflict = selectedService?.exclusive && selected > 1;
      let amount = null,
        priceMessage = "";
      try {
        if (price.value.trim()) amount = minor(price.value);
      } catch (error) {
        priceMessage = error.message;
      }
      price.setCustomValidity(priceMessage);
      setText(priceError, priceMessage);
      priceError.hidden = !touched || !priceMessage;
      if (touched && priceMessage) price.setAttribute("aria-invalid", "true");
      else price.removeAttribute("aria-invalid");
      const currency = form.elements.namedItem("currency").value,
        billing = form.elements.namedItem("billing_type").value;
      setText(
        summaryTitle,
        exclusiveConflict
          ? t("Exklusive Dienstleistung")
          : selected === 0
            ? picker
              ? t("Kunden auswählen")
              : t("Kunde auswählen")
            : t("offer.separate", { count: selected }),
      );
      setText(
        summaryDetail,
        exclusiveConflict
          ? t(
              "Eine exklusive Dienstleistung kann nur einem Kunden gleichzeitig angeboten werden.",
            )
          : selected > 100
            ? t("Maximal 100 Kunden pro Durchgang.")
            : amount === null
              ? t("Angebotspreis eintragen.")
              : picker
                ? t("{amount} pro Kunde · {billing}", {
                    amount: money(amount, currency),
                    billing: labels.billing[billing],
                  })
                : t("{amount} · {billing}", {
                    amount: money(amount, currency),
                    billing: labels.billing[billing],
                  }),
      );
      if (!save.hasAttribute("aria-busy"))
        save.disabled =
          !selected ||
          exclusiveConflict ||
          selected > 100 ||
          amount === null ||
          !form.checkValidity();
      setText(
        save,
        picker
          ? selected
            ? t("offer.create", { count: selected })
            : t("Angebote anlegen")
          : t("Angebot anlegen"),
      );
    }
    form.addEventListener("input", update);
    form.addEventListener("change", update);
    price.addEventListener("blur", () => {
      touched = true;
      try {
        if (price.value.trim()) {
          const formatted = decimal(minor(price.value));
          if (formatted !== price.value) price.value = formatted;
        }
      } catch {}
      update();
    });
    const customerControl =
      picker?.node ?? form.elements.namedItem("customer_id");
    function selectionChanged() {
      loadContacts(customerIds(form));
      update();
    }
    customerControl.addEventListener(
      picker ? "oj:change" : "change",
      selectionChanged,
    );
    form.elements
      .namedItem("service_id")
      .addEventListener("change", () => loadContacts(customerIds(form), true));
    if (picker)
      form
        .closest("dialog")
        .addEventListener("close", picker.dispose, { once: true });
    selectionChanged();
    return update;
  }
  return { fields, summary, setup, customerIds };
}
