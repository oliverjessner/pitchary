import {
  initOJ,
  openDialog,
  closeDialog,
  confirmDialog,
  toast,
} from "../vendor/oli-designsystem/index.js";
import { api } from "./api.js";
import { t } from "./i18n.js";
import { el, field, options, labels, minor, decimal } from "./dom.js";
import { logoEditor, invoiceContactFields } from "./customer-branding.js";
import { createOfferForm } from "./offer-form.js";
import { queuedOffer } from "./service-outreach.js";
import { tagPicker } from "./service-tags.js";
let modalNumber = 0;
export function showForm(
  title,
  fields,
  submit,
  {
    submitLabel = t("Speichern"),
    onSaved = () => {},
    onMount,
    description,
    successMessage = t("Gespeichert."),
    fieldsClass = "form-grid",
    dialogClass = "",
    footerContent,
    pinnedFooter = false,
  } = {},
) {
  const trigger = document.activeElement;
  const id = "modal-" + ++modalNumber;
  const error = el("p", {
    class: "oj-inline-message",
    role: "alert",
    "data-oj-kind": "error",
    hidden: true,
  });
  const save = el(
    "button",
    { class: "oj-button oj-button-primary", type: "submit" },
    submitLabel,
  );
  const actions = el(
    "div",
    { class: "form-actions" },
    el(
      "button",
      {
        type: "button",
        class: "oj-button oj-button-secondary",
        "data-oj-dialog-close": "",
      },
      t("Abbrechen"),
    ),
    save,
  );
  const contents = [
    description ? el("p", { class: "oj-muted" }, description) : null,
    el("div", { class: fieldsClass }, fields),
    error,
  ];
  const form = pinnedFooter
    ? el(
        "form",
        { class: "offer-dialog-form" },
        el(
          "div",
          { class: "oj-dialog-body offer-dialog-scroll oj-stack" },
          contents,
        ),
        el(
          "footer",
          { class: "oj-dialog-footer offer-dialog-footer" },
          footerContent,
          actions,
        ),
      )
    : el("form", { class: "oj-stack" }, contents, actions);
  const dialog = el(
    "dialog",
    {
      id,
      class: "oj-dialog" + (dialogClass ? " " + dialogClass : ""),
      "data-oj-dialog": "",
      "aria-labelledby": id + "-title",
    },
    el(
      "header",
      { class: "oj-dialog-header" },
      el("h2", { class: "oj-dialog-title", id: id + "-title" }, title),
    ),
    pinnedFooter ? form : el("div", { class: "oj-dialog-body" }, form),
  );
  document.querySelector("#dialogs").append(dialog);
  const cleanup = initOJ(dialog);
  dialog.addEventListener(
    "close",
    () => {
      cleanup();
      dialog.remove();
    },
    { once: true },
  );
  let refreshForm;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    save.setAttribute("aria-busy", "true");
    error.hidden = true;
    try {
      const result = await submit(Object.fromEntries(new FormData(form)), form);
      closeDialog(dialog, "saved");
      if (successMessage)
        toast(successMessage, {
          type: "success",
          dismissLabel: t("Schließen"),
        });
      await onSaved(result);
    } catch (err) {
      if (dialog.isConnected) {
        error.textContent = err.message;
        error.hidden = false;
        for (const input of form.querySelectorAll("[aria-invalid]"))
          input.removeAttribute("aria-invalid");
        for (const key of Object.keys(err.fields ?? {})) {
          const input = form.elements.namedItem(key);
          if (input?.setAttribute) {
            input.setAttribute("aria-invalid", "true");
            input.setAttribute("aria-describedby", id + "-error");
          }
        }
        error.id = id + "-error";
        error.tabIndex = -1;
        error.focus();
      } else
        toast(err.message, { type: "error", dismissLabel: t("Schließen") });
    } finally {
      save.disabled = false;
      save.removeAttribute("aria-busy");
      refreshForm?.();
    }
  });
  refreshForm = onMount?.(form, { save });
  openDialog(dialog, { trigger });
  return dialog;
}
export function createActions(refresh, navigate) {
  async function deleteRelationship(row) {
    if (
      !(await confirmDialog({
        title: t("Angebot endgültig löschen?"),
        message: t(
          "Das Angebot „{service}“ für „{customer}“ wird mit seiner gesamten Statushistorie und allen Aktivitäten endgültig gelöscht. Das lässt sich nicht rückgängig machen.",
          {
            service: row.service_name,
            customer: row.customer_name,
          },
        ),
        confirmLabel: t("Endgültig löschen"),
        cancelLabel: t("Abbrechen"),
        variant: "danger",
      }))
    )
      return;
    try {
      await api(`/customer-services/${row.id}/permanent`, { method: "DELETE" });
      toast(t("Angebot gelöscht."), {
        type: "success",
        dismissLabel: t("Schließen"),
      });
      navigate("/pipeline");
    } catch (err) {
      toast(err.message, { type: "error", dismissLabel: t("Schließen") });
    }
  }
  async function archivePhase(status, offer_ids, trigger) {
    const body = { status, offer_ids };
    const preview = await api("/customer-services/archive-preview", {
      method: "POST",
      body,
    });
    if (!trigger.isConnected) return;
    const reasons = {
      open_follow_up: t("Offenes Follow-up vorhanden"),
      invoice_draft: t("Rechnungsentwurf vorhanden"),
      billing_missing: t("Abrechnungsnachweis fehlt"),
      billing_unclear: t("Abrechnung ist nicht eindeutig"),
    };
    const skipped = offer_ids.length - preview.eligible_count;
    const details = preview.exclusions.map((code) => reasons[code]);
    if (preview.total !== offer_ids.length)
      details.push(t("Seit der Vorschau geändert"));
    if (!preview.eligible_count) {
      toast(
        t("Keine Angebote können archiviert werden. {reasons}", {
          reasons: details.join(" · "),
        }),
        { type: "info", dismissLabel: t("Schließen") },
      );
      return;
    }
    const message = t(
      "Sichtbare Angebote in „{phase}“ archivieren ({eligible} von {total})?",
      {
        phase: labels.status[status],
        eligible: preview.eligible_count,
        total: offer_ids.length,
      },
    );
    if (
      !(await confirmDialog({
        title: t("Alles archivieren?"),
        message: skipped
          ? message +
            " " +
            t("Übersprungen: {reasons}.", { reasons: details.join(" · ") })
          : message,
        confirmLabel: t("Archivieren"),
        cancelLabel: t("Abbrechen"),
      }))
    )
      return;
    const { results } = await api("/customer-services/archive-all", {
      method: "POST",
      body: { ...body, expected_revision: preview.archive_revision },
    });
    const summary = t("mcp.archived", { count: preview.eligible_count });
    toast(skipped ? t("mcp.withSkipped", { summary, skipped }) : summary, {
      type: "success",
      dismissLabel: t("Schließen"),
    });
    return results;
  }
  async function archive(type, row, restore = false) {
    if (
      !restore &&
      !(await confirmDialog({
        title: t("Archivieren?"),
        message: t(
          "„{name}“ bleibt mit allen historischen Beziehungen erhalten.",
          { name: row.name ?? row.service_name },
        ),
        confirmLabel: t("Archivieren"),
        cancelLabel: t("Abbrechen"),
      }))
    )
      return;
    try {
      await api(`/${type}/${row.id}${restore ? "/restore" : ""}`, {
        method: restore ? "POST" : "DELETE",
      });
      toast(restore ? t("Wiederhergestellt.") : t("Archiviert."), {
        type: "success",
        dismissLabel: t("Schließen"),
      });
      await refresh();
    } catch (err) {
      toast(err.message, { type: "error", dismissLabel: t("Schließen") });
    }
  }
  async function entity(type, row, afterEdit = refresh) {
    const employee = type === "employees";
    const customer = type === "customers";
    const branding = customer ? logoEditor(row) : null;
    const tags =
      type === "services" || customer
        ? tagPicker(
            await api("/service-tags"),
            (row?.tags ?? []).map((tag) => tag.id),
          )
        : null;
    const fields = [
      field(t("Name"), "name", {
        value: row?.name ?? "",
        required: true,
        maxlength: 200,
        autofocus: true,
      }),
      ...(customer
        ? [
            field(t("Haupt-E-Mail"), "general_email", {
              type: "email",
              value: row?.general_email ?? "",
              maxlength: 500,
            }),
            field(t("Website"), "website", {
              type: "url",
              value: row?.website ?? "",
              maxlength: 2048,
              placeholder: "https://example.com",
            }),
            field(t("Kundennummer"), "customer_number", {
              value: row?.customer_number ?? "",
              maxlength: 100,
              helper: t(
                "Wird automatisch vergeben und kann im Kundeneintrag geändert werden.",
              ),
            }),
            field(t("Zusätzliche Namenszeile"), "additional_name", {
              value: row?.additional_name ?? "",
              maxlength: 500,
            }),
            ...[
              ["street", t("Straße und Hausnummer")],
              ["postal_code", t("Postleitzahl")],
              ["city", t("Ort")],
              ["country_code", t("Ländercode")],
            ].map(([name, label]) =>
              field(label, name, {
                value: row?.[name] ?? "",
                maxlength: name === "country_code" ? 2 : 500,
              }),
            ),
            ...invoiceContactFields().map(([name, label]) =>
              field(label, name, {
                value: row?.[name] ?? "",
                type: name === "invoice_email" ? "email" : "text",
                maxlength: 500,
              }),
            ),
            branding.node,
          ]
        : []),
      ...(type === "services"
        ? [
            field(t("URL (optional)"), "url", {
              type: "url",
              value: row?.url ?? "",
              maxlength: 2048,
              placeholder: "https://example.com",
            }),
            el(
              "label",
              { class: "oj-switch wide" },
              el("input", {
                type: "checkbox",
                name: "exclusive",
                role: "switch",
                checked: row?.exclusive,
              }),
              el("span", { class: "oj-switch-track", "aria-hidden": "true" }),
              t("Exklusiv anbieten"),
            ),
          ]
        : []),
      ...(employee
        ? [
            field(t("E-Mail"), "email", {
              value: row?.email ?? "",
              type: "email",
              maxlength: 500,
            }),
            field(t("Position"), "position", {
              value: row?.position ?? "",
              maxlength: 500,
            }),
            field(t("Telefon"), "phone", {
              value: row?.phone ?? "",
              type: "tel",
              maxlength: 100,
            }),
            field(t("LinkedIn"), "linkedin", {
              value: row?.linkedin ?? "",
              type: "url",
              maxlength: 500,
            }),
          ]
        : [
            field(t("Notiz"), "note", {
              type: "textarea",
              value: row?.note ?? "",
              wide: true,
              maxlength: 10000,
            }),
          ]),
    ];
    if (tags) fields.push(tags.node);
    const dialog = showForm(
      row?.id
        ? t("Bearbeiten")
        : employee
          ? t("Mitarbeiter anlegen")
          : type === "customers"
            ? t("Kunde anlegen")
            : t("Dienstleistung anlegen"),
      fields,
      async (data) => {
        if (tags) data.tag_ids = tags.value();
        if (type === "services") {
          const exclusive = data.exclusive === "on";
          if (row?.exclusive === exclusive) delete data.exclusive;
          else data.exclusive = exclusive;
        }
        if (customer) {
          const value = await branding.value();
          delete data.logo;
          if (value !== undefined) data.logo = value;
        }
        return api(`/${type}${row?.id ? "/" + row.id : ""}`, {
          method: row?.id ? "PATCH" : "POST",
          body:
            employee && !row?.id
              ? { ...data, customer_id: row.customer_id }
              : data,
        });
      },
      {
        pinnedFooter: customer,
        dialogClass: customer ? "customer-dialog" : "",
        onSaved: async (result) => {
          if (!row?.id && !employee) navigate(`/${type}/${result.id}`);
          else await afterEdit(result);
        },
      },
    );
    if (branding)
      dialog.addEventListener("close", branding.cleanup, { once: true });
    return dialog;
  }
  function tag(row) {
    return showForm(
      row ? t("Tag bearbeiten") : t("Tag anlegen"),
      [
        field(t("Name"), "name", {
          value: row?.name ?? "",
          required: true,
          maxlength: 80,
          autofocus: true,
        }),
        field(t("Farbe"), "color", {
          type: "color",
          value: row?.color ?? "#4d8dff",
          required: true,
        }),
        field(t("Notiz"), "note", {
          type: "textarea",
          value: row?.note ?? "",
          maxlength: 2000,
          wide: true,
        }),
      ],
      (data) =>
        api(`/service-tags${row ? "/" + row.id : ""}`, {
          method: row ? "PATCH" : "POST",
          body: data,
        }),
      { onSaved: refresh },
    );
  }
  async function assignTags(row) {
    const picker = tagPicker(
      await api("/service-tags"),
      (row.tags ?? []).map((tag) => tag.id),
    );
    return showForm(
      t("Tags zuweisen"),
      [picker.node],
      () =>
        api("/services/" + row.id, {
          method: "PATCH",
          body: { tag_ids: picker.value() },
        }),
      { onSaved: refresh, description: row.name },
    );
  }
  async function deleteTag(row) {
    if (
      !(await confirmDialog({
        title: t("Tag löschen?"),
        message: t("tag.delete", {
          name: row.name,
          services: t("service.count", { count: row.service_count }),
          companies: t("company.count", { count: row.customer_count ?? 0 }),
        }),
        confirmLabel: t("Löschen"),
        cancelLabel: t("Abbrechen"),
        variant: "danger",
      }))
    )
      return;
    await api("/service-tags/" + row.id, { method: "DELETE" });
    toast(t("Tag gelöscht."), {
      type: "success",
      dismissLabel: t("Schließen"),
    });
    await refresh();
  }
  function contactLoader(form) {
    const select = form.elements.namedItem("primary_employee_id");
    let generation = 0;
    let manuallySelected = false;
    select.addEventListener("change", () => {
      manuallySelected = true;
    });
    const load = async (ids, serviceChanged = false) => {
      if (serviceChanged && manuallySelected) return;
      manuallySelected = false;
      const token = ++generation;
      select.disabled = true;
      select.replaceChildren(
        el(
          "option",
          { value: "" },
          ids.length > 1
            ? t("Nur bei einem Kunden")
            : ids.length === 0
              ? t("Zuerst Kunde auswählen")
              : t("Kein Ansprechpartner"),
        ),
      );
      if (ids.length !== 1) return;
      try {
        const serviceId = form.elements.namedItem("service_id")?.value;
        const [items, outreach] = await Promise.all([
          api("/employees", { query: { customer_id: ids[0] } }),
          serviceId ? api(`/services/${serviceId}/outreach`) : null,
        ]);
        if (token !== generation || !form.isConnected) return;
        select.append(
          ...items.map((e) => el("option", { value: e.id }, e.name)),
        );
        const reserved = outreach?.queue.find(
          (entry) => entry.customer_id === ids[0],
        );
        if (items.some((e) => e.id === reserved?.primary_employee_id))
          select.value = reserved.primary_employee_id;
        select.disabled = false;
      } catch (err) {
        if (token !== generation || !form.isConnected) return;
        toast(err.message, {
          type: "error",
          dismissLabel: t("Schließen"),
        });
      }
    };
    return load;
  }
  async function reserve(service, queue) {
    const excluded = new Set(
      [...service.relationships, ...queue].map((r) => r.customer_id),
    );
    const customers = (await api("/customers")).filter(
      (c) => !excluded.has(c.id),
    );
    if (!customers.length) {
      toast(t("Alle Kunden wurden bereits kontaktiert oder vorgemerkt."), {
        dismissLabel: t("Schließen"),
      });
      return;
    }
    showForm(
      t("Kunde vormerken"),
      [
        field(t("Kunde"), "customer_id", {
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
      ],
      (data) =>
        api(`/services/${service.id}/reservations`, {
          method: "POST",
          body: {
            customer_id: data.customer_id,
            primary_employee_id: data.primary_employee_id || null,
          },
        }),
      {
        submitLabel: t("Vormerken"),
        onSaved: refresh,
        onMount: (form) => {
          const select = form.elements.namedItem("customer_id");
          const load = contactLoader(form);
          select.addEventListener("change", () =>
            load([select.value].filter(Boolean)),
          );
        },
      },
    );
  }
  async function addReservation(service, customer_id) {
    await api(`/services/${service.id}/reservations`, {
      method: "POST",
      body: { customer_id },
    });
    await refresh();
  }
  async function removeReservation(service, customerId) {
    await api(`/services/${service.id}/reservations/${customerId}`, {
      method: "DELETE",
    });
    await refresh();
  }
  async function reorderReservations(service, customer_ids, focusId) {
    await api(`/services/${service.id}/reservations`, {
      method: "PUT",
      body: { customer_ids },
    });
    await refresh();
    document
      .querySelector(`[data-reservation="${CSS.escape(focusId)}"]`)
      ?.focus();
  }
  async function releaseGhost(service, offer_id, name) {
    if (
      !(await confirmDialog({
        title: t("Exklusivität freigeben?"),
        message: t(
          "Das Angebot für {name} bleibt als Ghosted markiert und blockiert die Dienstleistung nicht mehr.",
          { name },
        ),
        confirmLabel: t("Freigeben"),
        cancelLabel: t("Abbrechen"),
      }))
    )
      return;
    await api(`/services/${service.id}/release-ghost`, {
      method: "POST",
      body: { offer_id },
    });
    await refresh();
  }
  async function offer({ customer, service } = {}) {
    const [customers, services] = await Promise.all([
      api("/customers"),
      api("/services"),
    ]);
    if (!customers.length || !services.length) {
      toast(
        t(
          "Bitte zuerst mindestens einen Kunden und eine Dienstleistung anlegen.",
        ),
        { type: "warning", dismissLabel: t("Schließen") },
      );
      return;
    }
    const ui = createOfferForm({
      customers,
      services,
      customer,
      service,
    });
    showForm(
      t("Neues Angebot"),
      ui.fields,
      (data, form) => {
        const body = {
          service_id: data.service_id,
          current_offered_price_minor: minor(data.price),
          currency: data.currency,
          billing_type: data.billing_type,
          pitch_channel: data.pitch_channel,
          offer_date: data.offer_date,
        };
        const ids = ui.customerIds(form);
        const batch = ids.length > 1;
        if (batch) body.customer_ids = ids;
        else {
          body.customer_id = ids[0];
          if (data.primary_employee_id !== undefined)
            body.primary_employee_id = data.primary_employee_id || null;
        }
        return api("/customer-services" + (batch ? "/batch" : ""), {
          method: "POST",
          body,
        });
      },
      {
        submitLabel: t("Angebot anlegen"),
        fieldsClass: "offer-fields",
        dialogClass: "offer-dialog",
        pinnedFooter: true,
        footerContent: ui.summary,
        onSaved: async (r) => {
          if (Array.isArray(r)) await refresh();
          else navigate("/relationships/" + r.id);
        },
        onMount: (form, controls) => {
          const load = contactLoader(form);
          return ui.setup(form, controls, load);
        },
      },
    );
  }
  function status(row, to) {
    const rejected = to === "rejected",
      resuming =
        to === "pitched" && ["rejected", "ghosted"].includes(row.status);
    const fields = [
      field(t("Zeitpunkt"), "occurred_at", {
        type: "datetime-local",
        step: "any",
        value: localTime(
          new Date(Math.max(Date.now(), Date.parse(row.status_since))),
        ),
        min: localTime(new Date(row.status_since)),
        required: true,
        wide: true,
        helper: t(
          "Beginn dieser Statusphase. Der Zeitpunkt darf nicht vor der aktuellen Phase liegen und kann in der Zukunft liegen.",
        ),
      }),
    ];
    if (to === "accepted")
      fields.push(
        field(
          t("Vereinbarter Preis ({currency})", { currency: row.currency }),
          "price",
          {
            value: decimal(row.current_offered_price_minor),
            required: true,
            inputmode: "decimal",
          },
        ),
      );
    if (rejected)
      fields.push(
        field(t("Absagegrund"), "code", {
          value: "budget",
          options: options(labels.reason),
          required: true,
        }),
      );
    fields.push(
      field(
        resuming ? t("Grund für die Wiederaufnahme") : t("Ergänzende Notiz"),
        "note",
        { type: "textarea", required: resuming, wide: true, maxlength: 2000 },
      ),
    );
    showForm(
      resuming ? t("Angebot wieder aufnehmen") : labels.status[to],
      fields,
      (data) =>
        api(`/customer-services/${row.id}/status`, {
          method: "POST",
          body: {
            status: to,
            expected_status: row.status,
            occurred_at: new Date(data.occurred_at).toISOString(),
            ...(to === "accepted"
              ? { accepted_price_minor: minor(data.price) }
              : {}),
            ...(rejected
              ? { reason: { code: data.code, note: data.note } }
              : data.note
                ? { reason: data.note }
                : {}),
          },
        }),
      {
        onSaved: async (result) => {
          await refresh();
          if (!rejected || !result.service_exclusive) return;
          const { next } = await api(`/services/${row.service_id}/outreach`);
          if (
            next &&
            (await confirmDialog({
              title: t("Nächster Kunde"),
              message: t(
                "Möchtest du „{service}“ als Nächstes {name} anbieten?",
                { service: row.service_name, name: next.customer_name },
              ),
              confirmLabel: t("Angebot vorbereiten"),
              cancelLabel: t("Später"),
            }))
          ) {
            await offer(
              queuedOffer(
                { id: row.service_id, name: row.service_name, exclusive: true },
                next,
              ),
            );
          }
        },
      },
    );
  }
  function prices(row) {
    const fieldName = ["accepted", "done"].includes(row.status)
      ? "accepted_price_minor"
      : "current_offered_price_minor";
    showForm(
      t("Preis ändern"),
      [
        field(t("Preisfeld"), "field", {
          value: fieldName,
          options: [
            [
              fieldName,
              fieldName === "accepted_price_minor"
                ? t("Vereinbarter Preis")
                : t("Aktueller Angebotspreis"),
            ],
          ],
        }),
        field(
          t("Neuer Preis ({currency})", { currency: row.currency }),
          "price",
          {
            value: decimal(row[fieldName]),
            required: true,
            inputmode: "decimal",
          },
        ),
        field(t("Begründung"), "note", {
          type: "textarea",
          wide: true,
          maxlength: 2000,
        }),
      ],
      (data) =>
        api(`/customer-services/${row.id}/prices`, {
          method: "POST",
          body: {
            field: data.field,
            price_minor: minor(data.price),
            note: data.note,
          },
        }),
      {
        description: t(
          "Der ursprüngliche Pitch-Preis bleibt erhalten. Jede Änderung wird in der Timeline protokolliert.",
        ),
        onSaved: refresh,
      },
    );
  }
  async function activity(row, { employeeId = row.primary_employee_id } = {}) {
    const employees = await api("/employees", {
      query: { customer_id: row.customer_id },
    });
    showForm(
      t("Aktivität hinzufügen"),
      [
        field(t("Aktivität"), "type", {
          value: "follow_up",
          options: options(
            Object.fromEntries(
              Object.entries(labels.activity).filter(
                ([k]) =>
                  k !== "price_change" &&
                  (k !== "pitch" || row.status !== "open"),
              ),
            ),
          ),
        }),
        field(t("Kanal"), "channel", {
          value: "email",
          options: options(labels.channel, t("Kein Kanal")),
        }),
        field(t("Mitarbeiter"), "employee_id", {
          value: employeeId ?? "",
          options: [
            ["", t("Kein Ansprechpartner")],
            ...employees.map((e) => [e.id, e.name]),
          ],
        }),
        field(t("Zeitpunkt"), "occurred_at", {
          type: "datetime-local",
          step: "any",
          value: localTime(
            new Date(Math.max(Date.now(), Date.parse(row.created_at))),
          ),
          min: localTime(new Date(row.created_at)),
          required: true,
          helper: t(
            "Aktivitäten können auch für einen zukünftigen Zeitpunkt erfasst werden.",
          ),
        }),
        field(t("Notiz"), "note", {
          type: "textarea",
          wide: true,
          required: true,
          maxlength: 10000,
        }),
      ],
      (data) =>
        api(`/customer-services/${row.id}/activities`, {
          method: "POST",
          body: {
            ...data,
            employee_id: data.employee_id || null,
            channel: data.channel || null,
            occurred_at: new Date(data.occurred_at).toISOString(),
          },
        }),
      {
        description: t(
          "Eine Kontaktaktivität ändert den Angebotsstatus nicht.",
        ),
        onSaved: refresh,
      },
    );
  }
  async function relationship(row) {
    const employees = await api("/employees", {
      query: { customer_id: row.customer_id },
    });
    if (
      row.primary_employee_id &&
      !employees.some((e) => e.id === row.primary_employee_id)
    )
      employees.push({
        id: row.primary_employee_id,
        name: t("{name} (archiviert)", { name: row.employee_name }),
      });
    const fields = [
      field(t("Angebotsdatum"), "offer_date", {
        type: "date",
        value: row.offer_date,
        required: true,
      }),
      field(t("Ansprechpartner"), "primary_employee_id", {
        value: row.primary_employee_id ?? "",
        options: [
          ["", t("Kein Ansprechpartner")],
          ...employees.map((e) => [e.id, e.name]),
        ],
      }),
      field(t("Ursprünglicher Pitch-Kanal"), "pitch_channel", {
        value: row.pitch_channel,
        options: options(labels.channel),
        required: true,
      }),
    ];
    if (row.first_pitched_price_minor === null)
      fields.push(
        field(t("Währung"), "currency", {
          value: row.currency,
          options: [
            ["EUR", "EUR"],
            ["USD", "USD"],
            ["GBP", "GBP"],
          ],
        }),
        field(t("Abrechnung"), "billing_type", {
          value: row.billing_type,
          options: options(labels.billing),
        }),
      );
    showForm(
      t("Angebot bearbeiten"),
      fields,
      (data) =>
        api("/customer-services/" + row.id, {
          method: "PATCH",
          body: {
            ...data,
            primary_employee_id: data.primary_employee_id || null,
          },
        }),
      {
        onSaved: refresh,
      },
    );
  }
  return {
    tag,
    assignTags,
    deleteTag,
    manageTags: (type = "services") => navigate("/" + type + "/tags"),
    archive,
    archivePhase,
    entity,
    reserve,
    addReservation,
    removeReservation,
    reorderReservations,
    releaseGhost,
    offer,
    status,
    prices,
    activity,
    relationship,
    deleteRelationship,
  };
}
function localTime(date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 23);
}
