import { el, icon, link, button, panel } from "./dom.js";
import { t } from "./i18n.js";

export function queuedOffer(service, entry) {
  return {
    service,
    customer: { id: entry.customer_id, name: entry.customer_name },
  };
}

function queueButton(label, symbol, disabled, action) {
  return el(
    "button",
    {
      type: "button",
      class: "oj-icon-button",
      title: label,
      "aria-label": label,
      disabled,
      onclick: action,
    },
    icon(symbol),
  );
}

function queueRow(service, { queue, next }, actions, item, index) {
  const name = item.customer_name;
  const move = (offset) => {
    const ids = queue.map((entry) => entry.customer_id);
    ids.splice(index, 1);
    ids.splice(index + offset, 0, item.customer_id);
    return actions.reorderReservations(service, ids, item.customer_id);
  };
  return el(
    "li",
    {
      class: "outreach-row",
      "data-reservation": item.customer_id,
      tabindex: -1,
    },
    el(
      "div",
      {},
      el("span", { class: "oj-muted" }, String(index + 1) + ". "),
      link(name, "#/customers/" + item.customer_id),
      item.employee_name
        ? el(
            "p",
            { class: "oj-small" },
            link(item.employee_name, "#/employees/" + item.primary_employee_id),
          )
        : null,
      next?.customer_id === item.customer_id
        ? el("p", { class: "oj-small oj-muted" }, t("Nächster Kunde"))
        : null,
    ),
    el(
      "div",
      { class: "section-actions" },
      !service.exclusive || next?.customer_id === item.customer_id
        ? button(
            t("Angebot vorbereiten"),
            () => actions.offer(queuedOffer(service, item)),
            { primary: service.exclusive, compact: true },
          )
        : null,
      queueButton(
        t("{name} nach oben verschieben", { name }),
        "arrow-up",
        index === 0,
        () => move(-1),
      ),
      queueButton(
        t("{name} nach unten verschieben", { name }),
        "arrow-down",
        index === queue.length - 1,
        () => move(1),
      ),
      queueButton(
        t("{name} von der Vormerkliste entfernen", { name }),
        "xmark",
        false,
        () => actions.removeReservation(service, item.customer_id),
      ),
    ),
  );
}

export function outreachPanel(service, outreach, actions) {
  const { queue, suggestions, blocker, offer_id } = outreach;
  const name =
    service.relationships.find((row) => row.id === offer_id)?.customer_name ??
    offer_id;
  const explanation = {
    active: t("Für diese Dienstleistung läuft bereits ein exklusives Angebot."),
    ghosted: t(
      "Das Angebot für {name} ist als Ghosted markiert und wartet auf deine Freigabe.",
      { name },
    ),
    sold: t(
      "Exklusiv verkauft. Es werden keine weiteren Kunden vorgeschlagen.",
    ),
  }[blocker];
  return panel(
    t("Vormerkliste"),
    explanation
      ? el(
          "div",
          { class: "outreach-row" },
          el(
            "div",
            {},
            explanation,
            " ",
            link(t("Angebot öffnen"), "#/relationships/" + offer_id),
          ),
          blocker === "ghosted"
            ? button(
                t("Manuell freigeben"),
                () => actions.releaseGhost(service, offer_id, name),
                { compact: true },
              )
            : null,
        )
      : null,
    el(
      "div",
      { class: "outreach-row" },
      el(
        "p",
        { class: "oj-small oj-muted" },
        t("In Pipeline und Statistik zählen erst angelegte Angebote."),
      ),
      blocker !== "sold"
        ? button(t("Kunde vormerken"), () => actions.reserve(service, queue), {
            iconName: "plus",
            compact: true,
          })
        : null,
    ),
    queue.length
      ? el(
          "ol",
          {
            class: "small-list",
            role: "list",
            "aria-label": t("Vormerkliste"),
          },
          queue.map((entry, index) =>
            queueRow(service, outreach, actions, entry, index),
          ),
        )
      : null,
    suggestions.length
      ? el(
          "div",
          {},
          el("h3", { class: "oj-heading-4" }, t("Kunden mit gemeinsamen Tags")),
          el(
            "ul",
            { class: "small-list", role: "list" },
            suggestions.map((item) =>
              el(
                "li",
                { class: "outreach-row" },
                el(
                  "div",
                  {},
                  link(item.customer_name, "#/customers/" + item.customer_id),
                  el(
                    "p",
                    { class: "oj-small oj-muted" },
                    item.shared_tags.join(" · "),
                  ),
                ),
                button(
                  t("Vormerken"),
                  () => actions.addReservation(service, item.customer_id),
                  { compact: true, iconName: "plus" },
                ),
              ),
            ),
          ),
        )
      : null,
  );
}
