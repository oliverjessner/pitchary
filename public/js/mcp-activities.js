import { api } from "./api.js";
import { el, heading, button, field, table, facts } from "./dom.js";
import { t, getLocale } from "./i18n.js";

const actionLabels = () => ({
  create_customer: t("Kunde angelegt"),
  create_person: t("Person angelegt"),
  create_service: t("Dienstleistung angelegt"),
  update_person: t("Person bearbeitet"),
  list_customers: t("Kunden gelesen"),
  list_persons: t("Personen gelesen"),
  list_services: t("Dienstleistungen gelesen"),
  list_tags: t("Tags gelesen"),
  list_offers: t("Angebote gelesen"),
  get_offer: t("Angebot gelesen"),
  add_offer_note: t("Notiz zu Angebot hinzugefügt"),
  plan_follow_up: t("Follow-up geplant"),
  complete_follow_up: t("Follow-up erledigt"),
  preview_offer_archive: t("Archivierung geprüft"),
  archive_offers: t("Angebote archiviert"),
  restore_offers: t("Angebote wiederhergestellt"),
});
const fieldLabels = () => ({
  name: t("Name"),
  email: t("E-Mail"),
  phone: t("Telefon"),
  position: t("Position"),
  linkedin: t("LinkedIn"),
});
const statusLabels = () => ({
  success: t("Erfolgreich"),
  partial: t("Teilweise"),
  error: t("Fehlgeschlagen"),
  noop: t("Ohne Änderung"),
});
const operationLabels = () => ({
  read: t("Lesezugriff"),
  write: t("Änderung"),
  unknown: t("Unbekannte Aufrufart"),
});
const entityLabels = () => ({
  customer: t("Kunde"),
  person: t("Person"),
  service: t("Dienstleistung"),
  tag: t("Tag"),
  offer: t("Angebot"),
  note: t("Notiz"),
  follow_up: t("Follow-up"),
  record: t("Datensatz"),
});
const errorLabels = () => ({
  validation_error: t("ungültige Eingabe"),
  invalid_params: t("ungültige Eingabe"),
  not_found: t("Datensatz nicht gefunden"),
  archived: t("Datensatz ist archiviert"),
  unknown_tool: t("unbekanntes Tool"),
  database_error: t("Datenbankfehler"),
  internal_error: t("interner Fehler"),
  tool_error: t("Tool-Fehler"),
  batch_skipped: t("Keine ausgewählten Datensätze konnten geändert werden."),
});
const errorMessages = () => ({
  "Invalid input.": t("Ungültige Eingabe."),
  "Database access failed.": t("Datenbankzugriff fehlgeschlagen."),
  "Record not found.": t("Datensatz nicht gefunden."),
  "Archived records cannot be changed.": t(
    "Archivierte Datensätze können nicht verändert werden.",
  ),
  "Unknown tool.": t("Unbekanntes Tool."),
  "Invalid tool-call parameters.": t(
    "Ungültige Parameter für den Tool-Aufruf.",
  ),
  "Internal tool error.": t("Interner Tool-Fehler."),
  "Tool execution failed.": t("Tool-Ausführung fehlgeschlagen."),
  "No selected records could be changed.": t(
    "Keine ausgewählten Datensätze konnten geändert werden.",
  ),
});
const reasonLabels = () => ({
  not_found: t("Angebot nicht gefunden."),
  already_archived: t("Angebot bereits archiviert"),
  status_not_terminal: t("Angebotsstatus erlaubt keine Archivierung"),
  open_follow_up: t("Offenes Follow-up vorhanden"),
  invoice_draft: t("Rechnungsentwurf vorhanden"),
  billing_missing: t("Abrechnungsnachweis fehlt"),
  billing_unclear: t("Abrechnung ist nicht eindeutig"),
  changed_since_preview: t("Seit der Vorschau geändert"),
  unchanged_fields: t("Kontaktfelder unverändert"),
  already_completed: t("Follow-up bereits erledigt"),
});
const outcomeLabels = () => ({
  archived: t("Archiviert"),
  restored: t("Wiederhergestellt"),
  skipped: t("Übersprungen"),
  already_archived: t("Bereits archiviert"),
  already_active: t("Bereits aktiv"),
});
const label = (labels, value) =>
  Object.hasOwn(labels, value) ? labels[value] : value;
const number = (value) => new Intl.NumberFormat(getLocale()).format(value);
const actionKey = (log) =>
  log.details?.action ?? log.tool_name.replace(/^pitchary_/, "");

function summary(log) {
  const details = log.details ?? {};
  const action = actionKey(log);
  if (
    ["archive_offers", "restore_offers"].includes(action) &&
    details.results
  ) {
    const counts = details.counts ?? {};
    if (log.status === "noop" && counts.total === 1)
      return action === "archive_offers"
        ? t("Keine Änderung: Angebot bereits archiviert")
        : t("Keine Änderung: Angebot bereits aktiv");
    const changed = number(counts.changed ?? 0);
    const skipped = number(counts.skipped ?? 0);
    const unchanged = number(counts.unchanged ?? 0);
    if (counts.changed === 1) {
      if (counts.unchanged)
        return action === "archive_offers"
          ? t(
              "1 Angebot archiviert, {skipped} übersprungen, {unchanged} unverändert",
              { skipped, unchanged },
            )
          : t(
              "1 Angebot wiederhergestellt, {skipped} übersprungen, {unchanged} unverändert",
              { skipped, unchanged },
            );
      if (counts.skipped)
        return action === "archive_offers"
          ? t("1 Angebot archiviert, {skipped} übersprungen", { skipped })
          : t("1 Angebot wiederhergestellt, {skipped} übersprungen", {
              skipped,
            });
      return action === "archive_offers"
        ? t("1 Angebot archiviert")
        : t("1 Angebot wiederhergestellt");
    }
    if (counts.unchanged)
      return action === "archive_offers"
        ? t(
            "{changed} Angebote archiviert, {skipped} übersprungen, {unchanged} unverändert",
            { changed, skipped, unchanged },
          )
        : t(
            "{changed} Angebote wiederhergestellt, {skipped} übersprungen, {unchanged} unverändert",
            { changed, skipped, unchanged },
          );
    if (counts.skipped)
      return action === "archive_offers"
        ? t("{changed} Angebote archiviert, {skipped} übersprungen", {
            changed,
            skipped,
          })
        : t("{changed} Angebote wiederhergestellt, {skipped} übersprungen", {
            changed,
            skipped,
          });
    return action === "archive_offers"
      ? t("{count} Angebote archiviert", { count: changed })
      : t("{count} Angebote wiederhergestellt", { count: changed });
  }
  if (log.status === "error")
    return t("Aktion fehlgeschlagen: {reason}", {
      reason: label(errorLabels(), log.error_code) ?? t("Tool-Fehler"),
    });
  if (log.status === "noop")
    return details.reason
      ? t("Keine Änderung: {reason}", {
          reason: label(reasonLabels(), details.reason),
        })
      : t("Ohne Änderung");
  if (action === "update_person" && details.fields?.length)
    return t("Person bearbeitet: {fields}", {
      fields: details.fields
        .map((name) => label(fieldLabels(), name))
        .join(", "),
    });
  return label(actionLabels(), action) === action
    ? t("MCP-Aktion ausgeführt")
    : label(actionLabels(), action);
}

function affected(log) {
  const entities = log.entities ?? [];
  if (
    entities.length > 1 ||
    (log.details?.counts?.total && log.details?.results)
  ) {
    const count = log.details?.results
      ? log.details.counts.total
      : entities.length;
    return count === 1
      ? t("1 Datensatz")
      : t("{count} Datensätze", { count: number(count) });
  }
  if (!entities.length) return "–";
  const entity = entities[0];
  return el(
    "span",
    {
      class: "mcp-record",
      title: entity.name ? `${entity.name} · ${entity.id}` : entity.id,
    },
    el("span", { class: "mcp-clamp" }, entity.name || entity.id),
    entity.name
      ? el("span", { class: "oj-small oj-muted mcp-clamp" }, entity.id)
      : null,
  );
}

function logDetails(log) {
  const details = log.details ?? {};
  const counts = details.counts ?? {};
  return el(
    "details",
    { class: "mcp-details" },
    el(
      "summary",
      {
        class: "oj-button oj-button-secondary oj-button-compact",
        "aria-label": t("Details zu {tool}", { tool: log.tool_name }),
      },
      t("Details"),
    ),
    el(
      "div",
      { class: "mcp-detail-content oj-stack" },
      facts([
        [t("Tool"), el("code", {}, log.tool_name)],
        [t("Art des Aufrufs"), label(operationLabels(), log.operation)],
        [t("Log-ID"), log.id],
        ...(details.record_id ? [[t("Datensatz-ID"), details.record_id]] : []),
        ...(details.fields?.length
          ? [
              [
                t("Geänderte Felder"),
                details.fields
                  .map((name) => label(fieldLabels(), name))
                  .join(", "),
              ],
            ]
          : []),
        ...(counts.returned !== undefined
          ? [[t("Gelesene Datensätze"), number(counts.returned)]]
          : []),
        ...(counts.total !== undefined
          ? [[t("Datensätze gesamt"), number(counts.total)]]
          : []),
        ...(counts.changed !== undefined
          ? [[t("Geändert"), number(counts.changed)]]
          : []),
        ...(counts.skipped !== undefined
          ? [[t("Übersprungen"), number(counts.skipped)]]
          : []),
        ...(counts.unchanged !== undefined
          ? [[t("Unverändert"), number(counts.unchanged)]]
          : []),
        ...(details.reason
          ? [[t("Grund"), label(reasonLabels(), details.reason)]]
          : []),
        ...(log.error_code
          ? [
              [t("Fehlercode"), log.error_code],
              [
                t("Fehlermeldung"),
                log.error_message
                  ? label(errorMessages(), log.error_message)
                  : label(errorLabels(), log.error_code),
              ],
            ]
          : []),
      ]),
      log.entities?.length
        ? el(
            "section",
            {},
            el("h2", { class: "oj-heading-3" }, t("Betroffene Datensätze")),
            el(
              "ul",
              {},
              log.entities.map((entity) =>
                el(
                  "li",
                  {},
                  label(entityLabels(), entity.type),
                  ": ",
                  entity.name ? `${entity.name} · ` : "",
                  el("code", {}, entity.id),
                ),
              ),
            ),
          )
        : null,
      details.results?.length
        ? el(
            "section",
            {},
            el("h2", { class: "oj-heading-3" }, t("Einzelergebnisse")),
            el(
              "ol",
              {},
              details.results.map((result) =>
                el(
                  "li",
                  {},
                  el("code", {}, result.offer_id),
                  " · ",
                  label(outcomeLabels(), result.outcome),
                  result.reasons?.length
                    ? el(
                        "ul",
                        {},
                        result.reasons.map((reason) =>
                          el("li", {}, label(reasonLabels(), reason)),
                        ),
                      )
                    : null,
                ),
              ),
            ),
          )
        : null,
    ),
  );
}

function activityTable(items) {
  const result = table(
    t("MCP-Aktivitäten"),
    [
      t("Zeitpunkt"),
      t("Aktion"),
      t("Betroffener Datensatz"),
      t("Ergebnis"),
      t("Dauer"),
      t("Details"),
    ],
    items.map((log) => [
      el(
        "time",
        { datetime: log.created_at },
        new Intl.DateTimeFormat(getLocale(), {
          dateStyle: "medium",
          timeStyle: "medium",
          timeZone: "Europe/Vienna",
        }).format(new Date(log.created_at)),
      ),
      el("span", { class: "mcp-clamp", title: summary(log) }, summary(log)),
      affected(log),
      el(
        "span",
        {
          class:
            "oj-badge oj-badge-" +
            ({
              success: "success",
              partial: "warning",
              error: "danger",
              noop: "neutral",
            }[log.status] ?? "neutral"),
        },
        label(statusLabels(), log.status),
      ),
      t("{count} ms", { count: number(log.duration_ms) }),
      logDetails(log),
    ]),
  );
  result.classList.add("mcp-activities-table");
  result.addEventListener("keydown", (event) => {
    if (
      event.target !== result ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !["ArrowLeft", "ArrowRight"].includes(event.key)
    )
      return;
    event.preventDefault();
    result.scrollBy({
      left: event.key === "ArrowRight" ? 160 : -160,
      behavior: "instant",
    });
  });
  return result;
}

export function mcpActivities() {
  let offset = 0,
    generation = 0,
    disposed = false;
  let nextOffset = null;
  const limit = 50;
  const content = el("section", {
    class: "oj-stack",
    "aria-live": "polite",
    "aria-busy": "true",
  });
  const statusField = field(t("Ergebnis"), "status", {
    options: [["", t("Alle")], ...Object.entries(statusLabels())],
    onchange: () => {
      offset = 0;
      load();
    },
  });
  const operationField = field(t("Art des Aufrufs"), "operation", {
    options: [
      ["", t("Alle")],
      ["write", t("Änderungen")],
      ["read", t("Lesezugriffe")],
    ],
    onchange: () => {
      offset = 0;
      load();
    },
  });
  const refresh = button(t("Aktualisieren"), () => load(), {
    iconName: "rotate-right",
    compact: true,
  });
  const filters = el(
    "div",
    { class: "mcp-activity-filters" },
    statusField,
    operationField,
    refresh,
  );
  const status = statusField.querySelector("select");
  const operation = operationField.querySelector("select");
  const previous = button(
    t("Vorherige Seite"),
    () => {
      offset = Math.max(0, offset - limit);
      load();
    },
    { disabled: true, compact: true },
  );
  const next = button(
    t("Nächste Seite"),
    () => {
      offset = nextOffset;
      load();
    },
    { disabled: true, compact: true },
  );
  const pageRange = el("span", { class: "oj-small oj-muted", role: "status" });
  const pagination = el(
    "nav",
    {
      class: "oj-pagination",
      "aria-label": t("MCP-Aktivitäten: Seiten"),
      hidden: true,
    },
    previous,
    pageRange,
    next,
  );
  const view = [heading(t("MCP-Aktivitäten")), filters, content, pagination];
  view.dispose = () => {
    disposed = true;
    generation++;
  };

  async function load() {
    const token = ++generation;
    const focusedPage = [previous, next].find(
      (node) => node === document.activeElement,
    );
    refresh.disabled = true;
    previous.disabled = true;
    next.disabled = true;
    content.setAttribute("aria-busy", "true");
    content.replaceChildren(
      el(
        "p",
        { class: "oj-muted", role: "status" },
        t("MCP-Aktivitäten werden geladen …"),
      ),
    );
    try {
      const data = await api("/mcp-actions", {
        query: {
          status: status.value,
          operation: operation.value,
          limit,
          offset,
        },
      });
      if (disposed || token !== generation) return;
      if (!data.items.length && data.total > 0 && offset > 0) {
        offset = Math.floor((data.total - 1) / limit) * limit;
        load();
        return;
      }
      nextOffset = data.next_offset;
      previous.disabled = offset === 0;
      next.disabled = nextOffset === null;
      pagination.hidden = false;
      pageRange.textContent = t("Einträge {from}–{to} von {total}", {
        from: number(data.items.length ? offset + 1 : 0),
        to: number(offset + data.items.length),
        total: number(data.total),
      });
      content.replaceChildren(
        data.items.length
          ? activityTable(data.items)
          : el(
              "p",
              { class: "oj-panel oj-muted", role: "status" },
              status.value || operation.value
                ? t("Keine MCP-Aktivitäten für diese Filter gefunden.")
                : t("Noch keine MCP-Aktivitäten vorhanden."),
            ),
      );
      if (
        focusedPage &&
        (document.activeElement === document.body ||
          document.activeElement === focusedPage)
      )
        (focusedPage.disabled
          ? content.querySelector('[role="region"]')
          : focusedPage
        )?.focus({ preventScroll: true });
    } catch {
      if (disposed || token !== generation) return;
      pagination.hidden = true;
      content.replaceChildren(
        el(
          "p",
          { class: "oj-alert oj-alert-danger", role: "alert" },
          t("MCP-Aktivitäten konnten nicht geladen werden."),
        ),
        button(t("Erneut laden"), () => load(), { compact: true }),
      );
      if (focusedPage && document.activeElement === document.body)
        content.querySelector("button")?.focus({ preventScroll: true });
    } finally {
      if (!disposed && token === generation) {
        refresh.disabled = false;
        content.setAttribute("aria-busy", "false");
      }
    }
  }
  load();
  return view;
}
