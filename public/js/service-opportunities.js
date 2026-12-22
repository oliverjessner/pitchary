import { api } from "./api.js";
import { customerLogo } from "./customer-branding.js";
import { button, el, empty, field, heading, link, viewSwitch } from "./dom.js";
import { selectedTags } from "./filter-state.js";
import { getLocale, t } from "./i18n.js";
import { tagFilter, tagList } from "./service-tags.js";

export function serviceDirectoryHeader(actions, opportunities = false) {
  return el(
    "div",
    { class: "oj-stack service-directory-header" },
    heading(t("Dienstleistungen")),
    el(
      "div",
      { class: "oj-section-header" },
      viewSwitch(
        "service-directory",
        t("Dienstleistungsansicht"),
        opportunities ? "opportunities" : "list",
        [
          ["list", t("Liste"), "list"],
          ["opportunities", t("Verkaufschancen"), "bullseye"],
        ],
        (value) => {
          location.hash =
            value === "list" ? "#/services" : "#/services/opportunities";
        },
      ),
      el(
        "div",
        { class: "section-actions" },
        button(t("Tags verwalten"), () => actions.manageTags("services"), {
          iconName: "tags",
        }),
        button(t("Dienstleistung anlegen"), () => actions.entity("services"), {
          primary: true,
          iconName: "plus",
        }),
      ),
    ),
  );
}

function matches(row, term) {
  return (
    !term ||
    [
      row.name,
      row.note,
      row.website,
      row.url,
      ...row.tags.map((tag) => tag.name),
    ].some((value) => value?.toLocaleLowerCase(getLocale()).includes(term))
  );
}

function ideaButton(service, remaining, onSelect) {
  const tried = service.offered_customer_ids.length;
  return el(
    "button",
    { type: "button", class: "opportunity-idea", onclick: onSelect },
    el("strong", {}, service.name),
    el(
      "span",
      { class: "oj-small oj-muted" },
      tried
        ? t("opportunity.offered", { count: tried })
        : t("Noch nie angeboten"),
    ),
    el(
      "span",
      { class: "oj-cluster" },
      el(
        "span",
        {
          class:
            "oj-badge " + (remaining ? "oj-badge-accent" : "oj-badge-neutral"),
        },
        t("opportunity.remaining", { count: remaining }),
      ),
      service.sales_status === "in_negotiation"
        ? el("span", { class: "oj-badge oj-badge-info" }, t("In Verhandlung"))
        : null,
      service.exclusive
        ? el("span", { class: "oj-badge" }, t("Exklusiv"))
        : null,
    ),
  );
}

function companyList(service, customers, outreach, actions) {
  const { queue, next, blocker, exclusive } = outreach;
  const reservations = new Map(
    queue.map((item, index) => [item.customer_id, { ...item, index }]),
  );
  const tags = new Set(service.tags.map((tag) => tag.id));
  const ranked = customers
    .map((customer) => ({
      customer,
      reservation: reservations.get(customer.id),
      shared: customer.tags.filter((tag) => tags.has(tag.id)),
    }))
    .sort(
      (a, b) =>
        (a.reservation?.index ?? queue.length) -
          (b.reservation?.index ?? queue.length) ||
        b.shared.length - a.shared.length,
    );
  function row({ customer, reservation, shared }) {
    const isNext = next?.customer_id === customer.id;
    const canOffer = !blocker && (!exclusive || !queue.length || isNext);
    const options = { compact: true, iconName: "plus" };
    const action = canOffer
      ? button(
          t("Angebot vorbereiten"),
          () => actions.offer({ service, customer }),
          options,
        )
      : !reservation
        ? button(
            t("Vormerken"),
            () => actions.addReservation(service, customer.id),
            options,
          )
        : null;
    const name = link(customer.name, "#/customers/" + customer.id);
    name.id = "opportunity-company-" + customer.id;
    action?.setAttribute("aria-describedby", name.id);
    return el(
      "li",
      { class: "outreach-row" },
      el(
        "div",
        { class: "customer-identity" },
        customerLogo(customer),
        el(
          "div",
          { class: "oj-stack" },
          name,
          reservation
            ? el(
                "p",
                { class: "oj-small oj-muted" },
                isNext ? t("Nächster Kunde") : t("Vorgemerkt"),
                reservation.employee_name
                  ? " · " + reservation.employee_name
                  : "",
              )
            : null,
          tagList(shared),
        ),
      ),
      action,
    );
  }
  const list = el("ul", {
    class: "small-list opportunity-companies",
    role: "list",
    "aria-label": t("Noch nicht angeboten"),
  });
  const more = button(t("Weitere Unternehmen anzeigen"), appendPage, {
    compact: true,
  });
  let offset = 0;
  function appendPage() {
    const page = ranked.slice(offset, offset + 30);
    const additions = page.map(row);
    list.append(...additions);
    if (offset) additions[0]?.querySelector("a")?.focus();
    offset += page.length;
    more.hidden = offset === ranked.length;
  }
  appendPage();
  return el(
    "div",
    { class: "oj-stack" },
    blocker || next
      ? el(
          "p",
          { class: "oj-callout oj-small" },
          blocker === "ghosted"
            ? t(
                "Gib das Angebot mit dem Status „Ghosted“ zuerst in der Vormerkliste frei.",
              )
            : blocker
              ? t(
                  "Für diese Dienstleistung läuft bereits ein exklusives Angebot.",
                )
              : t("Als Nächstes ist {name} an der Reihe.", {
                  name: next.customer_name,
                }),
          " ",
          link(t("Vormerkliste"), "#/services/" + service.id),
          blocker
            ? [
                " · ",
                link(
                  t("Angebot öffnen"),
                  "#/relationships/" + outreach.offer_id,
                ),
              ]
            : null,
        )
      : null,
    list,
    more,
  );
}

export async function serviceOpportunities(actions, params) {
  const [services, companies, tags] = await Promise.all([
    api("/service-opportunities"),
    api("/customers"),
    api("/service-tags"),
  ]);
  const header = serviceDirectoryHeader(actions, true);
  if (!services.length)
    return [
      header,
      empty(
        t("Keine unverkauften Ideen"),
        t("Lege eine Dienstleistung an, um sie Unternehmen anzubieten."),
      ),
    ];
  const saved = history.state?.opportunities ?? {};
  let selectedId = saved.id ?? params.get("service");
  const ideaSearch = field(t("Idee suchen"), "idea", {
    type: "search",
    value: saved.idea ?? "",
    placeholder: t("Dienstleistung, URL, Notiz oder Tag"),
  });
  const tagSelection = tagFilter(
    tags,
    updateFilters,
    selectedTags(tags, saved),
    {
      description:
        "Zeigt Dienstleistungen mit mindestens einem ausgewählten Tag.",
    },
  );
  const companySearch = field(t("Unternehmen suchen"), "company", {
    type: "search",
    value: saved.company ?? "",
    placeholder: t("Name, Website, Notiz oder Tag"),
  });
  const idea = ideaSearch.querySelector("input");
  const company = companySearch.querySelector("input");
  const count = el("span", { class: "oj-badge", role: "status" });
  const list = el("div", { class: "opportunity-list" });
  const detail = el("section", {
    class: "oj-panel oj-stack opportunity-detail",
    "aria-label": t("Verkaufschancen"),
  });
  const ideas = services.map((service) => ({
    service,
    offered: new Set(service.offered_customer_ids),
  }));
  function remember() {
    history.replaceState(
      {
        opportunities: {
          id: selectedId,
          idea: idea.value,
          tagIds: tagSelection.value(),
          company: company.value,
        },
      },
      "",
    );
  }

  // Reuse the selected service's queue while the user types.
  let pending;
  async function show({ service, offered }, filtered) {
    selectedId = service.id;
    detail.scrollTop = 0;
    const remaining = filtered.filter((c) => !offered.has(c.id));
    const results = el(
      "div",
      {},
      el(
        "p",
        { class: "oj-muted", role: "status" },
        t("Unternehmen werden geladen …"),
      ),
    );
    detail.replaceChildren(
      el(
        "div",
        { class: "outreach-row" },
        el("h2", { class: "oj-heading-3" }, service.name),
        link(t("Kundenbeziehungen"), "#/services/" + service.id),
      ),
      ...[
        tagList(service.tags),
        service.note
          ? el(
              "details",
              { class: "oj-small" },
              el("summary", {}, t("Beschreibung")),
              el("p", { class: "note-text" }, service.note),
            )
          : null,
      ].filter(Boolean),
      el(
        "h3",
        { class: "oj-heading-4" },
        t("Noch nicht angeboten"),
        " ",
        el("span", { class: "oj-badge" }, remaining.length),
      ),
      results,
    );
    if (!remaining.length) {
      results.replaceChildren(
        el(
          "p",
          { class: "oj-muted" },
          companies.length
            ? t("Für alle aktiven Unternehmen gibt es bereits ein Angebot.")
            : t("Lege zuerst ein Unternehmen an."),
        ),
        button(t("Kunde anlegen"), () => actions.entity("customers"), {
          iconName: "plus",
          compact: true,
        }),
      );
      return;
    }
    try {
      if (pending?.id !== service.id)
        pending = {
          id: service.id,
          data: api("/services/" + service.id + "/outreach"),
        };
      const outreach = await pending.data;
      if (!detail.contains(results)) return;
      if (outreach.blocker === "sold" || outreach.blocker === "archived") {
        results.replaceChildren(
          el(
            "p",
            { class: "oj-muted" },
            outreach.blocker === "sold" ? t("Verkauft") : t("Archiviert"),
            " · ",
            link(t("Dienstleistung"), "#/services/" + service.id),
          ),
        );
        return;
      }
      results.replaceChildren(
        companyList(service, remaining, outreach, actions),
      );
    } catch (error) {
      if (!detail.contains(results)) return;
      pending = null;
      results.replaceChildren(
        el(
          "p",
          { class: "oj-alert oj-alert-danger", role: "alert" },
          error.message,
        ),
        button(t("Erneut laden"), render),
      );
    }
  }

  function render() {
    const term = idea.value.trim().toLocaleLowerCase(getLocale());
    const tagIds = new Set(tagSelection.value());
    const customerTerm = company.value.trim().toLocaleLowerCase(getLocale());
    const filtered = companies.filter((c) => matches(c, customerTerm));
    const active = new Set(filtered.map((c) => c.id));
    const rows = [];
    // Count overlaps without building a company list for every idea.
    for (const item of ideas) {
      if (!matches(item.service, term)) continue;
      if (tagIds.size && !item.service.tags.some((tag) => tagIds.has(tag.id)))
        continue;
      const remaining = active.size - item.offered.intersection(active).size;
      if (customerTerm && !remaining) continue;
      rows.push({ ...item, remaining });
    }
    rows.sort(
      (a, b) =>
        Number(!a.remaining) - Number(!b.remaining) ||
        Number(a.service.sales_status === "in_negotiation") -
          Number(b.service.sales_status === "in_negotiation"),
    );
    count.textContent = String(rows.length);
    list.replaceChildren();
    if (!rows.length) {
      detail.replaceChildren(
        el(
          "p",
          { class: "oj-muted" },
          customerTerm && !filtered.length
            ? t("Keine passenden Kunden.")
            : t("Keine unverkaufte Idee passt zu deiner Suche."),
        ),
        button(t("Suche zurücksetzen"), () => {
          idea.value = company.value = "";
          tagSelection.reset();
          updateFilters();
          idea.focus();
        }),
      );
      return;
    }
    const selected =
      rows.find((row) => row.service.id === selectedId) ?? rows[0];
    for (const row of rows) {
      const control = ideaButton(row.service, row.remaining, () => {
        list
          .querySelector('[aria-pressed="true"]')
          ?.setAttribute("aria-pressed", "false");
        control.setAttribute("aria-pressed", "true");
        show(row, filtered);
        remember();
      });
      control.setAttribute("aria-pressed", String(row === selected));
      list.append(control);
    }
    show(selected, filtered);
    // Keep a deep link or restored selection in view without scrolling the page.
    requestAnimationFrame(() => {
      const current = list.querySelector('[aria-pressed="true"]');
      if (!current || !list.isConnected) return;
      const top =
        current.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (top < 0 || top + current.offsetHeight > list.clientHeight)
        list.scrollTop += top;
    });
  }
  function updateFilters() {
    render();
    remember();
  }
  for (const input of [idea, company])
    input.addEventListener("input", updateFilters);
  render();
  const content = [
    header,
    el(
      "div",
      { class: "opportunity-grid" },
      el(
        "div",
        { class: "opportunity-idea-filters" },
        ideaSearch,
        tagSelection.node,
      ),
      companySearch,
      el(
        "section",
        { class: "oj-panel oj-stack opportunity-ideas" },
        el("h2", { class: "oj-heading-3" }, t("Unverkaufte Ideen"), " ", count),
        list,
      ),
      detail,
    ),
  ];
  content.dispose = tagSelection.dispose;
  return content;
}
