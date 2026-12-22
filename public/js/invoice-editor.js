import { api } from "./api.js";
import { t, getLanguage, localizedMessage } from "./i18n.js";
import {
  el,
  field,
  button,
  heading,
  panel,
  link,
  money,
  facts,
  table,
} from "./dom.js";
import { logoEditor, billingAddress } from "./customer-branding.js";
import { showForm } from "./dialogs.js";
import { formatIBAN } from "./iban.js";
import { invoiceLines } from "./invoice-lines.js";
import { defaultInvoiceSubject } from "./invoice-subject.js";
import { confirmDialog, toast } from "../vendor/oli-designsystem/index.js";

const base = "/finance/creation";
const tell = (message) => toast(message, { dismissLabel: t("Schließen") });
const taxes = () => [
  ["S", t("Besteuerung mit Steuersatz")],
  ["AE", t("Reverse Charge")],
  ["E", t("Steuerbefreiung / Kleinunternehmen")],
];
const today = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Vienna",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
};
const addDays = (date, days) => {
  const value = new Date(date + "T12:00:00Z");
  value.setUTCDate(value.getUTCDate() + Number(days || 0));
  return Number.isFinite(value.getTime())
    ? value.toISOString().slice(0, 10)
    : "";
};
const decimal = (minor) => (Number(minor || 0) / 100).toFixed(2);
const clone = (value) => JSON.parse(JSON.stringify(value));
const actionLink = (label, href, download = false) =>
  el(
    "a",
    {
      class: "oj-button oj-button-secondary",
      href,
      target: "_blank",
      rel: "noopener",
      ...(download ? { download: "" } : {}),
    },
    label,
  );

function alertBox() {
  const node = el("p", {
    class: "oj-alert oj-alert-danger",
    role: "alert",
    tabindex: -1,
    hidden: true,
  });
  return {
    node,
    clear() {
      node.hidden = true;
    },
    show(error, root) {
      node.textContent = error.message;
      node.hidden = false;
      const name = Object.keys(error.fields || {})[0];
      const input = name
        ? [...root.querySelectorAll("[name]")].find(
            (control) => control.name === name,
          )
        : null;
      if (input) {
        input.setAttribute("aria-invalid", "true");
        input.focus();
      } else node.focus();
    },
  };
}

const addressFields = () => [
  ["street", t("Straße und Hausnummer")],
  ["postal_code", t("Postleitzahl")],
  ["city", t("Ort")],
  ["country_code", t("Ländercode")],
];
export async function invoiceCreationSettings({ onSaved } = {}) {
  const settings = await api(`${base}/settings`);
  const error = alertBox();
  const form = el("form", { class: "oj-stack invoice-creation-settings" });
  const companyError = alertBox();
  const companyForm = el("form", {
    class: "oj-stack finance-company-settings",
  });
  const issuerLogo = logoEditor(
    {
      id: "invoice-issuer",
      logo_url: settings.logo_url,
      has_logo: settings.has_logo,
    },
    {
      label: t("Eigenes Rechnungslogo hochladen"),
      previewAlt: t("Vorschau des eigenen Rechnungslogos"),
    },
  );
  issuerLogo.node.classList.add("invoice-issuer-logo");
  issuerLogo.node.querySelector("label").textContent = t(
    "Eigenes Rechnungslogo hochladen",
  );
  const preview = issuerLogo.node.querySelector("img");
  if (preview) preview.alt = t("Vorschau des eigenen Rechnungslogos");
  const makeFields = (entries) =>
    el(
      "div",
      { class: "finance-form-grid" },
      entries.map(([name, label, options = {}]) =>
        field(label, name, {
          value: settings[name] ?? "",
          maxlength: 500,
          ...options,
        }),
      ),
    );
  const numberPreview = el(
    "p",
    { class: "oj-helper", role: "status" },
    settings.number_error
      ? localizedMessage(settings.number_error)
      : t("Nächste Rechnungsnummer: {number}", {
          number: settings.next_invoice_number || "–",
        }),
  );
  const company = makeFields([
    ["company_name", t("Firmenname")],
    ["owner_name", t("Inhaber / zusätzliche Namenszeile")],
    ...addressFields(),
    ["company_email", t("Firmen-E-Mail"), { type: "email" }],
    ["phone", t("Telefon")],
    ["website", t("Website"), { type: "url" }],
    ["vat_id", t("UID / USt-IdNr.")],
  ]);
  const companySave = el(
    "button",
    { type: "submit", class: "oj-button oj-button-primary" },
    t("Einstellungen speichern"),
  );
  companyForm.append(
    panel(
      t("Eigene Rechnungsdaten"),
      company,
      issuerLogo.node,
      el(
        "p",
        { class: "oj-small oj-muted" },
        t(
          "Firmenname, Firmen-E-Mail und Firmenadresse werden vor der KI-Erkennung von Ausgabenrechnungen aus dem Rechnungstext entfernt.",
        ),
      ),
    ),
    companyError.node,
    companySave,
  );
  companyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    companyError.clear();
    companySave.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(companyForm));
      delete data.logo;
      const logo = await issuerLogo.value();
      if (logo !== undefined) data.logo = logo;
      const result = await api(`${base}/settings`, {
        method: "PATCH",
        body: data,
      });
      onSaved?.(result);
      tell(t("Finanz-Einstellungen gespeichert."));
    } catch (err) {
      companyError.show(err, companyForm);
    } finally {
      companySave.disabled = false;
    }
  });
  const banking = makeFields([
    ["bank_name", t("Bankname")],
    ["account_holder", t("Kontoinhaber")],
    [
      "iban",
      t("IBAN"),
      {
        value: formatIBAN(settings.iban),
        onblur: ({ target }) => {
          target.value = formatIBAN(target.value);
        },
      },
    ],
    ["bic", t("BIC")],
  ]);
  const defaults = makeFields([
    [
      "payment_days",
      t("Standardzahlungsziel (Tage)"),
      { type: "number", min: 0, max: 365, step: 1 },
    ],
    [
      "payment_text",
      t("Standardzahlungstext"),
      { type: "textarea", maxlength: 4000, wide: true },
    ],
    ["tax_category", t("Standard-Steuerbehandlung"), { options: taxes() }],
    ["tax_rate", t("Standard-Steuersatz (%)"), { inputmode: "decimal" }],
    [
      "tax_reason",
      t("Standard-Steuergrund"),
      { type: "textarea", maxlength: 2000, wide: true },
    ],
  ]);
  const categoryInput = defaults.querySelector('[name="tax_category"]');
  const rateInput = defaults.querySelector('[name="tax_rate"]');
  const changeDefaultTax = () => {
    if (categoryInput.value !== "S") rateInput.value = "0";
    else if (!Number(rateInput.value)) rateInput.value = "20";
    rateInput.disabled = categoryInput.value !== "S";
  };
  categoryInput.addEventListener("change", changeDefaultTax);
  changeDefaultTax();
  const numbering = makeFields([
    ["number_prefix", t("Nummernpräfix")],
    [
      "number_digits",
      t("Anzahl Ziffern"),
      { type: "number", min: 1, max: 12, step: 1 },
    ],
    [
      "next_number",
      t("Nächster Zählerwert"),
      { type: "number", min: 1, step: 1 },
    ],
  ]);
  const updateNumber = () => {
    const prefix = form.elements.namedItem("number_prefix").value;
    const digits = Math.min(
      12,
      Math.max(1, Number(form.elements.namedItem("number_digits").value) || 1),
    );
    const next = form.elements.namedItem("next_number").value;
    numberPreview.textContent = t("Nächste Rechnungsnummer: {number}", {
      number: prefix + next.padStart(digits, "0"),
    });
  };
  numbering.addEventListener("input", updateNumber);
  const save = el(
    "button",
    { type: "submit", class: "oj-button oj-button-primary" },
    t("Rechnungseinstellungen speichern"),
  );
  const folder = el("output", {
    class: "invoice-pdf-path",
    name: "pdf_folder",
    tabindex: -1,
  });
  const chooseLabel = t("Speicherort auswählen");
  const choose = button(chooseLabel, chooseFolder, { iconName: "folder-open" });
  const clear = button(
    t("Auswahl entfernen"),
    () => {
      setFolder("");
      choose.focus();
    },
    { iconName: "xmark" },
  );
  function setFolder(path) {
    folder.value = path;
    clear.hidden = folder.hidden = !path;
  }
  function setBusy(busy) {
    save.disabled = choose.disabled = clear.disabled = busy;
  }
  async function chooseFolder() {
    error.clear();
    const pick = window.pitcharyDesktop?.pickPdfFolder;
    if (!pick) {
      // Browsers do not expose a directory's absolute path to the local backend.
      showForm(
        chooseLabel,
        [
          field(t("Ordnerpfad"), "path", {
            value: folder.value,
            placeholder: "~/Documents/Rechnungen",
            required: true,
            maxlength: 4000,
            autofocus: true,
            wide: true,
          }),
        ],
        ({ path }) => setFolder(path.trim()),
        {
          submitLabel: t("Übernehmen"),
          successMessage: "",
        },
      );
      return;
    }
    setBusy(true);
    try {
      const selected = await pick(folder.value, chooseLabel);
      if (selected) setFolder(selected);
    } catch {
      error.show(
        new Error(t("Der Ordnerdialog konnte nicht geöffnet werden.")),
        form,
      );
    } finally {
      setBusy(false);
    }
  }
  setFolder(settings.pdf_folder);
  form.append(
    panel(
      t("PDF-Ablage"),
      el("div", { class: "oj-cluster" }, choose, clear),
      folder,
      el(
        "p",
        { class: "oj-helper" },
        t(
          "Optionaler Ordner für Kopien ausgestellter Rechnungen. Leer lassen, um PDFs nur in Pitchary zu speichern.",
        ),
      ),
    ),
    panel(t("Bankverbindung"), banking),
    panel(t("Zahlung und Steuer"), defaults),
    panel(t("Rechnungsnummern"), numbering, numberPreview),
    error.node,
    save,
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    error.clear();
    setBusy(true);
    try {
      const data = Object.fromEntries(new FormData(form));
      data.pdf_folder = folder.value;
      if (data.tax_category !== "S") data.tax_rate = "0";
      else data.tax_rate = String(data.tax_rate).replace(",", ".");
      for (const key of ["payment_days", "number_digits", "next_number"])
        data[key] = Number(data[key]);
      const result = await api(`${base}/settings`, {
        method: "PATCH",
        body: data,
      });
      setFolder(result.pdf_folder);
      numberPreview.textContent = t("Nächste Rechnungsnummer: {number}", {
        number: result.next_invoice_number || "–",
      });
      if (result.number_error)
        numberPreview.textContent = localizedMessage(result.number_error);
      onSaved?.(result);
      tell(t("Rechnungseinstellungen gespeichert."));
    } catch (err) {
      error.show(err, form);
    } finally {
      setBusy(false);
    }
  });
  return {
    node: form,
    companyNode: companyForm,
    dispose: () => issuerLogo.cleanup(),
  };
}

export async function invoiceDrafts(params = new URLSearchParams()) {
  const response = await api(`${base}/drafts`, {
    query: {
      customer_id: params.get("customer_id"),
      customer_service_id: params.get("customer_service_id"),
    },
  });
  const drafts = Array.isArray(response) ? response : response.items || [];
  if (!drafts.length) return null;
  const list = table(
    t("Rechnungsentwürfe"),
    [t("Entwurf"), t("Kunde"), t("Datum"), t("Betrag")],
    drafts.map((draft) => [
      link(
        draft.subject || t("Entwurf ohne Betreff"),
        `#/invoice-editor/${draft.id}`,
      ),
      draft.recipient?.name || "–",
      draft.invoice_date || "–",
      money(draft.totals?.total_amount_minor || 0, draft.currency || "EUR"),
    ]),
  );
  list.classList.add("invoice-drafts");
  list.prepend(
    el("h2", { class: "oj-heading-3" }, t("Rechnungsentwürfe")),
    el(
      "p",
      { class: "oj-helper" },
      t(
        "Entwürfe sind noch keine Rechnungen und werden in Finanzkennzahlen nicht mitgezählt.",
      ),
    ),
  );
  return list;
}

export async function invoiceEditor(id, params, actions) {
  let saved = id ? await api(`${base}/drafts/${id}`) : null;
  if (saved?.state === "issued" && saved.invoice_id) {
    location.hash = "#/invoices/" + saved.invoice_id;
    return [];
  }
  let options = await api(`${base}/options`, {
    query: {
      customer_id: saved?.customer_id || params.get("customer_id"),
      customer_service_id: !saved
        ? params.get("customer_service_id")
        : undefined,
    },
  });
  const defaults = options.defaults || {};
  const state = {
    customer_id: "",
    employee_id: null,
    recipient: {},
    subject: "",
    invoice_date: today(),
    service_date: "",
    service_period_start: "",
    service_period_end: "",
    payment_days: 14,
    due_date: "",
    currency: "EUR",
    note: "",
    payment_text: "",
    tax_text: "",
    buyer_reference: "",
    e_invoice: false,
    items: [],
    ...clone(defaults),
    ...(saved ? clone(saved) : {}),
    language: saved?.language || getLanguage(),
  };
  state.recipient = clone(defaults.recipient || {});
  state.buyer_reference =
    defaults.buyer_reference || state.recipient.buyer_reference || "";
  if (
    state.service_date &&
    !state.service_period_start &&
    !state.service_period_end
  ) {
    state.service_period_start = state.service_date;
    state.service_period_end = state.service_date;
  }
  if (!state.due_date)
    state.due_date = addDays(state.invoice_date, state.payment_days);
  let suggestedSubject = defaultInvoiceSubject(
    state.invoice_date,
    state.language,
  );
  if (!saved || !state.subject.trim()) state.subject = suggestedSubject;
  if (!state.recipient) state.recipient = {};
  if (!state.items?.length) state.items = [newLine()];
  const editedItems = new WeakSet();
  let placeholderLine =
    !saved && !params.get("customer_service_id") ? state.items[0] : null;
  let disposed = false,
    calculationToken = 0,
    calculationTimer,
    saving = false,
    dirty = false;
  const error = alertBox();
  const form = el("form", { class: "invoice-editor" });
  const status = el("p", {
    class: "oj-helper",
    role: "status",
    "aria-live": "polite",
  });
  const totals = el("div", {
    class: "invoice-totals oj-stack",
    "aria-live": "polite",
  });
  // All exempt lines share one reason in the invoice's tax breakdown.
  const exemption = field(t("Grund für die Steuerbefreiung"), "tax_reason", {
    type: "textarea",
    rows: 2,
    value:
      state.items.find((item) => item.tax_category === "E")?.tax_reason ??
      taxDefaults("E").tax_reason,
    maxlength: 1000,
    required: true,
    oninput: () => changed(true),
  });
  const exemptionInput = exemption.querySelector("textarea");
  const lines = invoiceLines({
    state,
    control,
    newLine,
    taxDefaults,
    changed,
    scheduleCalculation,
    onTaxChange: () => {
      exemption.hidden = exemptionInput.disabled = !state.items.some(
        (item) => item.tax_category === "E",
      );
      renderRecipient();
    },
  });
  let customerSelect, contactSelect, offerSelect;

  function taxDefaults(category = options.settings?.tax_category || "S") {
    const settings =
      category === options.settings?.tax_category ? options.settings : {};
    return {
      tax_category: category,
      tax_rate: category === "S" ? settings.tax_rate || "20" : "0",
      tax_reason: settings.tax_reason || "",
    };
  }
  function newLine(offer) {
    return {
      name: offer?.service_name || "",
      description: "",
      quantity: "1",
      unit: "C62",
      unit_price: offer
        ? decimal(
            offer.accepted_price_minor ?? offer.current_offered_price_minor,
          )
        : "0.00",
      ...taxDefaults(),
      customer_service_id: offer?.id || null,
      ...(offer
        ? {
            price_source:
              offer.accepted_price_minor !== null &&
              offer.accepted_price_minor !== undefined
                ? "accepted"
                : "offered",
          }
        : {}),
    };
  }
  function payload() {
    return Object.fromEntries(
      [
        "customer_id",
        "employee_id",
        "subject",
        "invoice_date",
        "due_date",
        "payment_days",
        "service_period_start",
        "service_period_end",
        "currency",
        "language",
        "note",
        "payment_text",
        "tax_text",
        "e_invoice",
        "items",
      ].map((key) => [
        key,
        key === "items"
          ? state.items.map((item) => ({
              ...item,
              tax_reason:
                item.tax_category === "E"
                  ? exemptionInput.value
                  : item.tax_reason,
              ...Object.fromEntries(
                ["quantity", "unit_price", "tax_rate"].map((name) => [
                  name,
                  String(item[name] ?? "").replace(",", "."),
                ]),
              ),
            }))
          : state[key],
      ]),
    );
  }
  function changed(recalculate = false) {
    dirty = true;
    status.textContent = t("Ungespeicherte Änderungen");
    if (recalculate) scheduleCalculation();
  }
  function control(label, name, config = {}, owner = state, onChange) {
    return field(label, name, {
      value: owner[name] ?? "",
      maxlength: 2000,
      ...config,
      oninput: (event) => {
        if (state.items.includes(owner)) editedItems.add(owner);
        owner[name] =
          config.type === "number"
            ? Number(event.target.value)
            : event.target.value;
        event.target.removeAttribute("aria-invalid");
        changed(
          (owner !== state && owner !== state.recipient) || name === "currency",
        );
        if (name === "currency") lines.updateCurrency();
        onChange?.(event.target.value);
      },
    });
  }
  async function calculate() {
    const token = ++calculationToken;
    try {
      const invalid = lines.invalidTotal();
      if (invalid) throw new Error(invalid.validationMessage);
      const result = await api(`${base}/calculate`, {
        method: "POST",
        body: payload(),
      });
      if (disposed || token !== calculationToken) return;
      const summary = result.totals;
      state.totals = summary;
      lines.updateAmounts(result.items);
      totals.replaceChildren(
        facts([
          [t("Nettosumme"), money(summary.net_amount_minor, state.currency)],
          ...(summary.tax_breakdown || []).map((tax) => [
            tax.tax_category === "S"
              ? t("Umsatzsteuer {rate} %", { rate: tax.tax_rate })
              : tax.tax_category === "AE"
                ? t("Reverse Charge")
                : t("Steuerbefreiung / Kleinunternehmen"),
            money(tax.tax_amount_minor, state.currency),
          ]),
          [
            t("Gesamtbetrag"),
            el("strong", {}, money(summary.total_amount_minor, state.currency)),
          ],
        ]),
      );
    } catch (err) {
      if (!disposed && token === calculationToken) {
        lines.updateAmounts(null);
        totals.replaceChildren(
          el(
            "p",
            { class: "oj-helper oj-helper-error", role: "status" },
            err.message,
          ),
        );
      }
    }
  }
  function scheduleCalculation() {
    calculationToken++;
    clearTimeout(calculationTimer);
    calculationTimer = setTimeout(calculate, 120);
  }
  function renderRecipient() {
    const customer = state.recipient;
    const selected = Boolean(state.customer_id);
    editCustomer.hidden = recipientSummary.hidden = details.hidden = !selected;
    contactField.hidden = !options.employees?.length;
    if (!selected) {
      warning.hidden = true;
      return;
    }
    const address = billingAddress({ ...customer, additional_name: "" })
      .split(/\r?\n/)
      .filter(Boolean)
      .join(", ");
    const meta = [
      customer.additional_name,
      customer.customer_number,
      customer.vat_id,
    ]
      .filter(Boolean)
      .join(" · ");
    recipientSummary.replaceChildren(
      address && el("div", {}, address),
      el(
        "div",
        { class: "invoice-recipient-meta" },
        contactField,
        meta && el("span", {}, meta),
      ),
    );
    const extra = [
      [t("E-Mail für Rechnungen"), customer.email],
      [t("Weitere Steuerkennung"), customer.tax_id],
      [t("Käuferreferenz (BT-10)"), state.buyer_reference],
      [t("Elektronische Adresse"), customer.endpoint_id],
      [t("Adressschema"), customer.endpoint_scheme],
    ].filter(([, value]) => value);
    detailBody.replaceChildren(
      extra.length
        ? facts(extra)
        : t("Keine weiteren Empfängerdaten hinterlegt."),
    );
    const required = [
      [customer.street, t("Straße und Hausnummer")],
      [customer.postal_code, t("Postleitzahl")],
      [customer.city, t("Ort")],
      [customer.country_code, t("Ländercode")],
    ];
    if (state.e_invoice) {
      if (state.items.some((item) => item.tax_category === "AE"))
        required.push([customer.vat_id, t("UID / USt-IdNr.")]);
      required.push(
        [state.buyer_reference, t("Käuferreferenz (BT-10)")],
        [customer.endpoint_id, t("Elektronische Adresse")],
        [customer.endpoint_scheme, t("Adressschema")],
      );
    }
    const missing = required
      .filter(([value]) => !value)
      .map(([, label]) => label);
    warning.hidden = !missing.length;
    warning.textContent = missing.length
      ? t("Bitte beim Kunden ergänzen: {fields}.", {
          fields: missing.join(", "),
        })
      : "";
  }
  async function editRecipient() {
    const customerId = state.customer_id;
    try {
      const row = await api("/customers/" + customerId);
      if (disposed || customerId !== state.customer_id) return;
      await actions.entity("customers", row, async () => {
        try {
          const updated = await api(`${base}/options`, {
            query: { customer_id: customerId },
          });
          if (disposed || customerId !== state.customer_id) return;
          options = updated;
          state.recipient = clone(updated.defaults.recipient);
          state.buyer_reference = updated.defaults.buyer_reference || "";
          customerSelect.selectedOptions[0].textContent = state.recipient.name;
          renderRecipient();
          renderOffers();
        } catch (err) {
          error.show(err, form);
        }
      });
    } catch (err) {
      error.show(err, form);
    }
  }
  function renderOffers() {
    offerSelect.replaceChildren(
      el("option", { value: "" }, t("Angebot auswählen")),
      ...(options.offers || []).map((offer) =>
        el(
          "option",
          { value: offer.id },
          `${offer.service_name} · ${money(offer.accepted_price_minor ?? offer.current_offered_price_minor, offer.currency)}`,
        ),
      ),
    );
    offerSelect.disabled = !state.customer_id || !options.offers?.length;
    offerPicker.hidden = offerSelect.disabled;
    contactSelect.replaceChildren(
      el("option", { value: "" }, t("Kein Ansprechpartner")),
      ...(options.employees || []).map((person) =>
        el("option", { value: person.id }, person.name),
      ),
    );
    contactSelect.value = state.employee_id || "";
  }
  async function changeCustomer(customerId) {
    const oldId = state.customer_id;
    if (
      oldId &&
      oldId !== customerId &&
      !(await confirmDialog({
        title: t("Rechnungskunde wechseln?"),
        message: t(
          "Empfängerangaben und Angebotspositionen werden für den neuen Kunden übernommen. Freie Positionen bleiben erhalten.",
        ),
        confirmLabel: t("Kunde wechseln"),
        cancelLabel: t("Abbrechen"),
      }))
    ) {
      customerSelect.value = oldId;
      return;
    }
    try {
      options = await api(`${base}/options`, {
        query: { customer_id: customerId },
      });
      state.customer_id = customerId;
      state.employee_id = null;
      state.recipient = clone(options.defaults?.recipient || {});
      state.buyer_reference =
        options.defaults?.buyer_reference ||
        state.recipient.buyer_reference ||
        "";
      state.items = state.items.filter((item) => !item.customer_service_id);
      if (!state.items.length) {
        state.items.push(newLine());
        placeholderLine = state.items[0];
      }
      renderOffers();
      lines.render();
      changed(true);
    } catch (err) {
      customerSelect.value = oldId;
      error.show(err, form);
    }
  }
  const customerField = field(t("Rechnungskunde"), "customer_id", {
    options: [
      ["", t("Kunde auswählen")],
      ...(options.customers || []).map((customer) => [
        customer.id,
        customer.name,
      ]),
    ],
    value: state.customer_id,
    required: true,
    onchange: (event) => changeCustomer(event.target.value),
  });
  customerSelect = customerField.querySelector("select");
  const contactField = field(t("Ansprechpartner"), "employee_id", {
    options: [],
    onchange: (event) => {
      state.employee_id = event.target.value || null;
      changed();
    },
  });
  contactSelect = contactField.querySelector("select");
  const offerField = field(t("Weiteres Angebot übernehmen"), "offer_id", {
    options: [],
  });
  offerSelect = offerField.querySelector("select");
  for (const wrapper of [customerField, contactField])
    wrapper.querySelector("label").classList.add("oj-sr-only");
  const editCustomer = button(t("Bearbeiten"), editRecipient, {
    compact: true,
    iconName: "arrow-up-right-from-square",
  });
  const recipientSummary = el("div", { class: "invoice-recipient-summary" });
  const warning = el("p", {
    class: "oj-alert oj-alert-warning",
    role: "status",
    hidden: true,
  });
  const detailBody = el("div", { class: "invoice-recipient-body" });
  const details = el(
    "details",
    {},
    el("summary", {}, t("Weitere Empfängerdaten")),
    detailBody,
  );
  const recipientSection = el(
    "section",
    {
      class: "invoice-recipient",
      "aria-label": t("Kunde und Empfänger"),
    },
    el(
      "div",
      { class: "invoice-recipient-title" },
      customerField,
      editCustomer,
    ),
    recipientSummary,
    warning,
    details,
  );
  const check = el("input", {
    type: "checkbox",
    class: "oj-checkbox",
    checked: state.e_invoice,
    onchange: (event) => {
      state.e_invoice = event.target.checked;
      renderRecipient();
      changed();
    },
  });
  const subjectField = control(t("Betreff"), "subject", {
    required: true,
    maxlength: 500,
  });
  function updateSubject() {
    const automatic =
      !state.subject.trim() || state.subject === suggestedSubject;
    suggestedSubject = defaultInvoiceSubject(
      state.invoice_date,
      state.language,
    );
    if (automatic) {
      state.subject = suggestedSubject;
      subjectField.querySelector("input").value = state.subject;
    }
  }
  const due = control(t("Fälligkeitsdatum"), "due_date", {
    type: "date",
    required: true,
  });
  const setDue = () => {
    state.due_date = addDays(state.invoice_date, state.payment_days);
    due.querySelector("input").value = state.due_date;
    updateSubject();
  };
  const saveButton = button(t("Entwurf speichern"), () => saveDraft(), {
    iconName: "floppy-disk",
  });
  const previewButton = button(
    t("Vorschau ansehen"),
    async () => {
      if (saving) return;
      // WebKit requires a same-origin URL and a synchronous user gesture.
      const viewer = window.open("/invoice-preview.html", "_blank");
      try {
        if (!viewer)
          throw new Error(t("Bitte Pop-ups für die PDF-Vorschau erlauben."));
        await persist();
        if (!viewer.closed)
          viewer.location.replace(`/api${base}/drafts/${saved.id}/preview`);
      } catch (err) {
        viewer?.close();
        error.show(err, form);
      }
    },
    { iconName: "eye" },
  );
  const finalizeButton = button(
    t("Rechnung verbindlich erstellen"),
    async () => {
      if (!form.reportValidity() || saving) return;
      if (
        !(await confirmDialog({
          title: t("Rechnung verbindlich erstellen?"),
          message: t(
            "Beim Erstellen wird die endgültige Rechnungsnummer vergeben. Rechnungsinhalt, PDF und gegebenenfalls XML bleiben danach unveränderlich.",
          ),
          confirmLabel: t("Verbindlich erstellen"),
          cancelLabel: t("Abbrechen"),
        }))
      )
        return;
      try {
        await persist();
        setBusy(true);
        const issued = await api(`${base}/drafts/${saved.id}/finalize`, {
          method: "POST",
          body: { expected_version: saved.version },
        });
        tell(t("Rechnung erstellt."));
        location.hash = "#/invoices/" + (issued.invoice_id || issued.id);
      } catch (err) {
        error.show(err, form);
      } finally {
        setBusy(false);
      }
    },
    { primary: true, iconName: "file-invoice" },
  );
  const removeButton = button(
    t("Entwurf löschen"),
    async () => {
      if (!saved || saving) return;
      if (
        !(await confirmDialog({
          title: t("Entwurf löschen?"),
          message: t(
            "Dieser Entwurf wird gelöscht. Es wird keine Rechnungsnummer verbraucht.",
          ),
          confirmLabel: t("Löschen"),
          cancelLabel: t("Abbrechen"),
          variant: "danger",
        }))
      )
        return;
      try {
        await api(`${base}/drafts/${saved.id}`, { method: "DELETE" });
        dirty = false;
        location.hash = "#/invoices";
      } catch (err) {
        error.show(err, form);
      }
    },
    { danger: true, disabled: !saved, iconName: "trash" },
  );
  function setBusy(value) {
    saving = value;
    saveButton.disabled = value;
    previewButton.disabled = value;
    finalizeButton.disabled = value;
    removeButton.disabled = value || !saved;
    form.setAttribute("aria-busy", String(value));
  }
  async function persist() {
    const invalid = lines.invalidTotal();
    if (invalid) {
      invalid.reportValidity();
      throw new Error(invalid.validationMessage);
    }
    if (saving)
      throw new Error(
        t("Bitte warte, bis der aktuelle Vorgang abgeschlossen ist."),
      );
    error.clear();
    setBusy(true);
    try {
      saved = await api(`${base}/drafts${saved ? "/" + saved.id : ""}`, {
        method: saved ? "PATCH" : "POST",
        body: {
          ...payload(),
          ...(saved ? { expected_version: saved.version } : {}),
        },
      });
      dirty = false;
      state.invoice_number = saved.invoice_number;
      state.subject = saved.subject;
      subjectField.querySelector("input").value = state.subject;
      state.recipient = clone(saved.recipient || {});
      state.buyer_reference =
        saved.buyer_reference || state.recipient.buyer_reference || "";
      renderRecipient();
      history.replaceState(null, "", "#/invoice-editor/" + saved.id);
      status.textContent = t("Entwurf gespeichert. Nummernvorschau: {number}", {
        number: saved.invoice_number || t("noch nicht vergeben"),
      });
      return saved;
    } finally {
      setBusy(false);
    }
  }
  async function saveDraft() {
    try {
      await persist();
      tell(t("Entwurf gespeichert."));
    } catch (err) {
      error.show(err, form);
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    saveDraft();
  });
  const offerPicker = el(
    "div",
    { class: "invoice-offer-picker oj-cluster" },
    offerField,
    button(
      t("Angebot übernehmen"),
      () => {
        const offer = options.offers?.find(
          (item) => item.id === offerSelect.value,
        );
        if (!offer) return;
        const replacesPlaceholder =
          state.items.length === 1 &&
          state.items[0] === placeholderLine &&
          !editedItems.has(placeholderLine);
        if (
          !replacesPlaceholder &&
          ((state.items.some((item) => item.customer_service_id) &&
            state.currency !== offer.currency) ||
            (state.items.some(
              (item) => item.name || item.unit_price !== "0.00",
            ) &&
              state.currency !== offer.currency))
        ) {
          error.show(
            new Error(
              t(
                "Alle übernommenen Angebote müssen dieselbe Währung wie die Rechnung haben.",
              ),
            ),
            form,
          );
          return;
        }
        if (
          replacesPlaceholder ||
          (state.items.length === 1 &&
            !state.items[0].name &&
            state.items[0].unit_price === "0.00" &&
            !editedItems.has(state.items[0]))
        )
          state.items = [];
        state.currency = offer.currency;
        form.elements.namedItem("currency").value = state.currency;
        state.items.push(newLine(offer));
        changed(true);
        lines.render();
      },
      { iconName: "plus" },
    ),
  );
  const section = (title, ...children) =>
    el(
      "section",
      { class: "invoice-section" },
      el("h2", {}, title),
      ...children,
    );
  const sheet = el(
    "div",
    { class: "invoice-sheet oj-panel" },
    recipientSection,
    section(
      t("Rechnungsdaten"),
      el(
        "div",
        { class: "finance-form-grid invoice-form-grid-three" },
        subjectField,
        control(
          t("Dokumentsprache"),
          "language",
          {
            options: [
              ["de", t("Deutsch")],
              ["en", t("Englisch")],
            ],
          },
          state,
          updateSubject,
        ),
        control(
          t("Zahlungsziel (Tage)"),
          "payment_days",
          { type: "number", min: 0, max: 365, step: 1 },
          state,
          setDue,
        ),
        control(
          t("Rechnungsdatum"),
          "invoice_date",
          { type: "date", required: true },
          state,
          setDue,
        ),
        due,
        control(t("Währung"), "currency", {
          options: [
            ["EUR", "EUR"],
            ["USD", "USD"],
            ["GBP", "GBP"],
          ],
        }),
      ),
      el(
        "div",
        { class: "finance-form-grid" },
        control(t("Leistungsdatum von"), "service_period_start", {
          type: "date",
          required: true,
        }),
        control(t("Leistungsdatum bis"), "service_period_end", {
          type: "date",
          required: true,
        }),
      ),
    ),
    section(
      t("Rechnungspositionen"),
      offerPicker,
      lines.node,
      button(t("Freie Position hinzufügen"), () => lines.insert(), {
        iconName: "plus",
      }),
    ),
    section(
      t("Hinweise"),
      el(
        "div",
        { class: "finance-form-grid invoice-form-grid-three" },
        control(t("Bemerkungen"), "note", {
          type: "textarea",
          maxlength: 10000,
        }),
        control(t("Zahlungstext"), "payment_text", {
          type: "textarea",
          maxlength: 4000,
        }),
        control(t("Steuerhinweis"), "tax_text", {
          type: "textarea",
          maxlength: 4000,
        }),
      ),
      exemption,
    ),
  );
  const sidebar = el(
    "aside",
    { class: "invoice-sidebar oj-panel", "aria-label": t("Zusammenfassung") },
    el("h2", {}, t("Zusammenfassung")),
    totals,
    el(
      "div",
      { class: "invoice-electronic" },
      el(
        "label",
        { class: "oj-check" },
        check,
        el("span", {}, t("E-Rechnung zusätzlich erstellen")),
      ),
      el(
        "p",
        { class: "oj-helper" },
        t(
          "XRechnung als UBL-XML zusätzlich zum PDF. Die Ausstellung erfolgt erst nach erfolgreicher lokaler Prüfung.",
        ),
      ),
    ),
    error.node,
    el(
      "div",
      { class: "invoice-editor-actions" },
      status,
      saveButton,
      previewButton,
      finalizeButton,
      removeButton,
    ),
  );
  form.append(sheet, sidebar);
  const beforeUnload = (event) => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = "";
    }
  };
  window.addEventListener("beforeunload", beforeUnload);
  renderOffers();
  lines.render();
  status.textContent = saved
    ? t("Entwurf gespeichert. Nummernvorschau: {number}", {
        number: saved.invoice_number || t("noch nicht vergeben"),
      })
    : t("Die Rechnungsnummer wird erst beim verbindlichen Erstellen vergeben.");
  const result = [
    heading(
      saved ? t("Rechnungsentwurf bearbeiten") : t("Neue Rechnung"),
      null,
      [
        link(t("← Alle Rechnungen"), "#/invoices"),
        actionLink(
          t("Rechnungseinstellungen"),
          "#/finance-settings?tab=creation",
        ),
      ],
    ),
    form,
  ];
  result.dispose = () => {
    disposed = true;
    lines.dispose();
    clearTimeout(calculationTimer);
    calculationToken++;
    window.removeEventListener("beforeunload", beforeUnload);
  };
  return result;
}
