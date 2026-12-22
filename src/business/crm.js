import { randomUUID } from "node:crypto";
import { purgeUrl } from "linkary";
import { transaction } from "../database/database.js";
import { createRepository } from "../database/repository.js";
import {
  website,
  logo,
  customerRecord,
  relationshipRecord,
} from "./customer-branding.js";
import { createServiceTags } from "./service-tags.js";
import { createServiceOutreach } from "./service-outreach.js";
import { createOfferManagement } from "./offer-management.js";
import {
  customerBillingFields,
  customerBillingPatch,
} from "./customer-billing.js";
import {
  AppError,
  invalid,
  text,
  choice,
  money,
  uuid,
  calendarDate,
  dateTime,
  filterInput,
  allowedKeys,
  billingTypes,
  currencies,
  statuses,
  salesStatusFilters,
  rejectionCodes,
} from "./validation.js";
export const transitions = {
  open: ["pitched"],
  pitched: ["accepted", "ghosted", "rejected"],
  ghosted: ["pitched", "accepted", "rejected"],
  accepted: ["done"],
  done: [],
  rejected: ["pitched"],
};
export function createCRM(
  db,
  {
    clock = () => new Date().toISOString(),
    idFactory = randomUUID,
    repository = createRepository(db),
  } = {},
) {
  const repo = repository;
  const channels = repo.pitchChannels().map(({ id }) => id);
  const now = () => clock();
  function offerDate(value, at) {
    if (value !== undefined) return calendarDate(value, "offer_date");
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Vienna",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(at));
    const values = Object.fromEntries(
      parts.map(({ type, value }) => [type, value]),
    );
    return `${values.year}-${values.month}-${values.day}`;
  }
  const serviceTags = createServiceTags(db, repo, { now, idFactory });
  const requireRecord = (table, id, active = false) => {
    uuid(id, "id");
    const row = repo.get(table, id);
    if (!row) throw new AppError(404, "not_found", "Datensatz nicht gefunden.");
    if (active && row.archived_at)
      throw new AppError(
        409,
        "archived",
        "Archivierte Datensätze können nicht verändert werden.",
      );
    return row;
  };
  function contact(id, customerId) {
    if (!id) return null;
    const row = requireRecord("employees", id, true);
    if (row.customer_id !== customerId)
      invalid(
        "Der Ansprechpartner gehört zu einem anderen Kunden.",
        "primary_employee_id",
      );
    return id;
  }
  const outreach = createServiceOutreach(db, repo, { requireRecord, contact });
  function entityData(table, data, creating = false) {
    const keys =
      table === "employees"
        ? ["name", "email", "phone", "position", "linkedin"]
        : [
            "name",
            "note",
            ...(table === "customers"
              ? ["website", ...customerBillingFields]
              : []),
            ...(table === "services" ? ["url"] : []),
          ];
    allowedKeys(data, [
      ...keys,
      ...(table === "customers" ? ["logo"] : []),
      ...(table === "services" ? ["exclusive"] : []),
      ...(table === "services" || table === "customers" ? ["tag_ids"] : []),
      ...(table === "employees" && creating ? ["customer_id"] : []),
    ]);
    const out = {};
    for (const key of keys)
      if (creating || data[key] !== undefined)
        out[key] = text(data[key] ?? "", key, {
          required: key === "name",
          max:
            key === "note" || key === "billing_address"
              ? 10000
              : key === "name"
                ? 200
                : key === "phone"
                  ? 100
                  : key === "website" || key === "url"
                    ? 2048
                    : 500,
        });
    if (table === "customers") {
      Object.assign(out, customerBillingPatch(data, { creating }));
      if ("website" in out) {
        const url = website(out.website);
        out.website = url ? purgeUrl(url).cleanUrl : "";
      }
      if (
        out.general_email &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.general_email)
      )
        invalid("Ungültige E-Mail-Adresse.", "general_email");
      if ("logo" in data) Object.assign(out, logo(data.logo));
    }
    if (table === "services") {
      if ("url" in out) out.url = website(out.url, "url");
      if ("exclusive" in data) {
        if (typeof data.exclusive !== "boolean")
          invalid("Bitte einen Wahrheitswert angeben.", "exclusive");
        out.exclusive = Number(data.exclusive);
      }
    }
    if (table === "employees") {
      if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email))
        invalid("Ungültige E-Mail-Adresse.", "email");
      if (out.linkedin) {
        let url;
        try {
          url = new URL(purgeUrl(out.linkedin).cleanUrl);
        } catch {
          invalid("Ungültiger LinkedIn-Link.", "linkedin");
        }
        if (
          url.protocol !== "https:" ||
          !/(^|\.)linkedin\.com$/.test(url.hostname)
        )
          invalid("Bitte einen HTTPS-Link zu LinkedIn verwenden.", "linkedin");
        out.linkedin = url.href;
      }
      if (creating) {
        requireRecord("customers", data.customer_id, true);
        out.customer_id = data.customer_id;
      }
    }
    return out;
  }
  function prepareEntityCreation(table, data) {
    return {
      values: entityData(table, data, true),
      tagIds:
        table === "services" || table === "customers"
          ? serviceTags.validateTagIds(data.tag_ids ?? [])
          : null,
    };
  }
  function separateBilling(table, prepared) {
    const values = { ...prepared },
      billing = {};
    if (table === "customers")
      for (const field of customerBillingFields) {
        if (Object.hasOwn(values, field)) {
          billing[field] = values[field];
          delete values[field];
        }
      }
    return { values, billing };
  }
  function event(id, from, to, reason, occurred, recorded) {
    repo.insert("customer_service_status_history", {
      id: idFactory(),
      customer_service_id: id,
      from_status: from,
      to_status: to,
      reason,
      occurred_at: occurred,
      recorded_at: recorded,
    });
  }
  function priceEvent(row, field, value, note, at) {
    repo.insert("activities", {
      id: idFactory(),
      customer_service_id: row.id,
      employee_id: null,
      type: "price_change",
      channel: null,
      note,
      occurred_at: at,
      created_at: at,
      price_field: field,
      previous_price_minor: row[field],
      new_price_minor: value,
    });
  }
  function tagsByService() {
    const tags = new Map();
    for (const { service_id, ...tag } of repo.serviceTags()) {
      if (!tags.has(service_id)) tags.set(service_id, []);
      tags.get(service_id).push(tag);
    }
    return tags;
  }
  function tagsByCustomer() {
    const tags = new Map();
    for (const { customer_id, ...tag } of repo.customerTags()) {
      if (!tags.has(customer_id)) tags.set(customer_id, []);
      tags.get(customer_id).push(tag);
    }
    return tags;
  }
  function customerWithTags(row) {
    return {
      ...customerRecord(row),
      tags: repo.customerTags(row.id).map(({ customer_id, ...tag }) => tag),
    };
  }
  function replaceTags(table, id, ids) {
    if (table === "customers") repo.replaceCustomerTags(id, ids);
    else repo.replaceServiceTags(id, ids);
  }
  function relationshipRecords(rows) {
    const tags = tagsByService();
    return rows.map((row) => ({
      ...relationshipRecord(row),
      service_tags: tags.get(row.service_id) ?? [],
    }));
  }
  const crm = {
    repo,
    prepareEntityCreation,
    ...serviceTags,
    ...outreach.methods,
    serviceOpportunities() {
      const opportunities = new Map();
      for (const service of crm.listEntities("services")) {
        // A single rejection has a null sales status and is still an opportunity.
        if (service.sales_status === "sold") continue;
        opportunities.set(service.id, { ...service, offered_customer_ids: [] });
      }
      for (const { service_id, customer_id } of repo.offeredCustomerPairs())
        opportunities.get(service_id)?.offered_customer_ids.push(customer_id);
      return [...opportunities.values()];
    },
    listEntities(table, filters = {}) {
      const salesStatus =
        table === "services"
          ? choice(
              filters.sales_status ?? "all",
              salesStatusFilters,
              "sales_status",
            )
          : "all";
      const tagIds = serviceTags.validateTagIds(
        filters.tag_ids === undefined || filters.tag_ids === ""
          ? []
          : typeof filters.tag_ids === "string"
            ? filters.tag_ids.split(",")
            : filters.tag_ids,
      );
      const rows = repo.list(table, {
        archived: filters.archived === true || filters.archived === "true",
        search: text(filters.search ?? "", "search", { max: 200 }),
        customer_id: filters.customer_id
          ? uuid(filters.customer_id, "customer_id")
          : undefined,
      });
      const tags = table === "services" ? tagsByService() : tagsByCustomer();
      return rows
        .filter(
          (row) => salesStatus === "all" || row.sales_status === salesStatus,
        )
        .map((row) => ({
          ...(table === "customers" ? customerRecord(row) : row),
          [table === "employees" ? "customer_tags" : "tags"]:
            tags.get(table === "employees" ? row.customer_id : row.id) ?? [],
        }))
        .filter(
          (row) =>
            !tagIds.length ||
            (row.customer_tags ?? row.tags).some((tag) =>
              tagIds.includes(tag.id),
            ),
        );
    },
    entity(table, id) {
      const row = requireRecord(table, id);
      if (table === "employees")
        return {
          ...row,
          customer_tags: repo
            .customerTags(row.customer_id)
            .map(({ customer_id, ...tag }) => tag),
          customer: customerWithTags(
            requireRecord("customers", row.customer_id),
          ),
          relationships: relationshipRecords(
            repo.relationships({
              customer_id: row.customer_id,
              employee_id: id,
            }),
          ),
          activities: repo.activities(undefined, { employee_id: id }),
        };
      if (table === "customers")
        return {
          ...customerWithTags(row),
          employees: repo.list("employees", { customer_id: id }),
          archived_employees: repo.list("employees", {
            customer_id: id,
            archived: true,
          }),
          relationships: relationshipRecords(
            repo.relationships({ customer_id: id }),
          ).map((row) => ({
            ...row,
            history: repo.history(row.id),
            activities: repo.activities(row.id),
          })),
        };
      if (table === "services")
        return {
          ...row,
          tags: repo.serviceTags(id).map(({ service_id, ...tag }) => tag),
          relationships: relationshipRecords(
            repo.relationships({ service_id: id }),
          ),
        };
      return row;
    },
    createEntity(table, data) {
      const save = () => {
        const { values: prepared, tagIds } = prepareEntityCreation(table, data);
        const { values, billing } = separateBilling(table, prepared),
          at = now();
        const id = idFactory();
        repo.insert(table, {
          id,
          ...values,
          created_at: at,
          updated_at: at,
          archived_at: null,
        });
        if (table === "customers")
          repo.saveCustomerBilling(id, billing, at, { creating: true });
        if (tagIds) replaceTags(table, id, tagIds);
        const result = repo.get(table, id);
        if (table === "services")
          return {
            ...result,
            tags: repo.serviceTags(id).map(({ service_id, ...tag }) => tag),
          };
        return table === "customers" ? customerWithTags(result) : result;
      };
      return table === "services" || table === "customers"
        ? transaction(db, save)
        : save();
    },
    updateEntity(table, id, data) {
      const save = () => {
        const current = requireRecord(table, id, true);
        const tagIds =
          (table === "services" || table === "customers") &&
          data.tag_ids !== undefined
            ? serviceTags.validateTagIds(data.tag_ids)
            : null;
        const { values, billing } = separateBilling(
          table,
          entityData(table, data),
        );
        if (table === "services" && values.exclusive && !current.exclusive)
          outreach.assertCanEnable(id);
        const at = now();
        repo.update(table, id, {
          ...values,
          updated_at: at,
        });
        if (table === "customers") repo.saveCustomerBilling(id, billing, at);
        const result = repo.get(table, id);
        if (tagIds) replaceTags(table, id, tagIds);
        if (table === "services")
          return {
            ...result,
            tags: repo.serviceTags(id).map(({ service_id, ...tag }) => tag),
          };
        return table === "customers" ? customerWithTags(result) : result;
      };
      return table === "services" || table === "customers"
        ? transaction(db, save)
        : save();
    },
    archive(table, id, archived = true) {
      requireRecord(table, id);
      const result = repo.update(table, id, {
        archived_at: archived ? now() : null,
        updated_at: now(),
      });
      return table === "customers" ? customerWithTags(result) : result;
    },
    customerLogo(id) {
      requireRecord("customers", id);
      const image = repo.customerLogo(id);
      if (!image.logo_data)
        throw new AppError(
          404,
          "not_found",
          "Für diesen Kunden ist kein Logo gespeichert.",
        );
      return { data: Buffer.from(image.logo_data), mime: image.logo_mime };
    },
    relationships(filters = {}) {
      return relationshipRecords(
        repo.relationships({
          ...filterInput(filters, channels),
          title: text(filters.title ?? "", "title", { max: 200 }),
          customer: text(filters.customer ?? "", "customer", { max: 200 }),
          archived: filters.archived === true || filters.archived === "true",
        }),
      );
    },
    deleteRelationship(id) {
      return transaction(db, () => {
        requireRecord("customer_services", id);
        repo.deleteRelationship(id);
        return { id, deleted: true };
      });
    },
    relationship(id) {
      requireRecord("customer_services", id);
      const row = repo.relationship(id),
        history = repo.history(id),
        at = now();
      return {
        ...relationshipRecord(row),
        service_tags: repo
          .serviceTags(row.service_id)
          .map(({ service_id, ...tag }) => tag),
        history,
        activities: repo.activities(id),
        planned_follow_ups: repo.plannedFollowUps(id),
        phases: history.map((h, i) => ({
          status: h.to_status,
          started_at: h.occurred_at,
          ended_at: history[i + 1]?.occurred_at ?? null,
          duration_ms: Math.max(
            0,
            Date.parse(history[i + 1]?.occurred_at ?? at) -
              Date.parse(h.occurred_at),
          ),
        })),
        first_pitch_at:
          history.find((h) => h.to_status === "pitched")?.occurred_at ?? null,
        first_acceptance_at:
          history.find((h) => h.to_status === "accepted")?.occurred_at ?? null,
      };
    },
    createRelationship(data) {
      allowedKeys(data, [
        "customer_id",
        "service_id",
        "primary_employee_id",
        "current_offered_price_minor",
        "currency",
        "billing_type",
        "pitch_channel",
        "offer_date",
      ]);
      const at = now();
      const row = {
        id: idFactory(),
        customer_id: data.customer_id,
        service_id: data.service_id,
        status: "open",
        offer_date: offerDate(data.offer_date, at),
        first_pitched_price_minor: null,
        current_offered_price_minor: money(
          data.current_offered_price_minor,
          "current_offered_price_minor",
        ),
        accepted_price_minor: null,
        currency: choice(data.currency ?? "EUR", currencies, "currency"),
        billing_type: choice(
          data.billing_type ?? "one_time",
          billingTypes,
          "billing_type",
        ),
        pitch_channel: choice(
          data.pitch_channel ?? "email",
          channels,
          "pitch_channel",
        ),
        status_since: at,
        rejection_reason: null,
        created_at: at,
        updated_at: at,
        archived_at: null,
      };
      transaction(db, () => {
        outreach.assertCanOffer(row.service_id, 1);
        row.primary_employee_id = outreach.consumeReservation(
          row.service_id,
          row.customer_id,
          data.primary_employee_id,
        );
        repo.insert("customer_services", row);
        event(row.id, null, "open", null, at, at);
      });
      return crm.relationship(row.id);
    },
    createRelationships(data) {
      allowedKeys(data, [
        "customer_ids",
        "service_id",
        "current_offered_price_minor",
        "currency",
        "billing_type",
        "pitch_channel",
        "offer_date",
      ]);
      if (
        !Array.isArray(data.customer_ids) ||
        !data.customer_ids.length ||
        data.customer_ids.length > 100
      )
        invalid("Bitte 1 bis 100 Kunden auswählen.", "customer_ids");
      money(data.current_offered_price_minor, "current_offered_price_minor");
      choice(data.currency ?? "EUR", currencies, "currency");
      choice(data.billing_type ?? "one_time", billingTypes, "billing_type");
      choice(data.pitch_channel ?? "email", channels, "pitch_channel");
      const at = now(),
        date = offerDate(data.offer_date, at),
        ids = [];
      transaction(db, () => {
        outreach.assertCanOffer(data.service_id, data.customer_ids.length);
        for (const customer_id of data.customer_ids) {
          const row = {
            id: idFactory(),
            customer_id,
            service_id: data.service_id,
            primary_employee_id: outreach.consumeReservation(
              data.service_id,
              customer_id,
            ),
            status: "open",
            offer_date: date,
            first_pitched_price_minor: null,
            current_offered_price_minor: data.current_offered_price_minor,
            accepted_price_minor: null,
            currency: data.currency ?? "EUR",
            billing_type: data.billing_type ?? "one_time",
            pitch_channel: data.pitch_channel ?? "email",
            status_since: at,
            rejection_reason: null,
            created_at: at,
            updated_at: at,
            archived_at: null,
          };
          repo.insert("customer_services", row);
          event(row.id, null, "open", null, at, at);
          ids.push(row.id);
        }
      });
      return ids.map((id) => crm.relationship(id));
    },
    updateRelationship(id, data) {
      allowedKeys(data, [
        "primary_employee_id",
        "pitch_channel",
        "billing_type",
        "currency",
        "offer_date",
      ]);
      const row = requireRecord("customer_services", id, true);
      const out = { updated_at: now() };
      if ("offer_date" in data)
        out.offer_date = calendarDate(data.offer_date, "offer_date");
      if ("primary_employee_id" in data)
        out.primary_employee_id =
          data.primary_employee_id === row.primary_employee_id
            ? row.primary_employee_id
            : contact(data.primary_employee_id, row.customer_id);
      if (
        ["billing_type", "currency"].some((k) => k in data) &&
        row.first_pitched_price_minor !== null
      )
        throw new AppError(
          409,
          "immutable_pitch",
          "Währung und Abrechnungsmodell bleiben nach dem ersten Pitch unverändert. Für einen neuen Auftrag ein neues Angebot anlegen.",
        );
      if (data.pitch_channel !== undefined)
        out.pitch_channel = choice(
          data.pitch_channel,
          channels,
          "pitch_channel",
        );
      if (data.billing_type !== undefined)
        out.billing_type = choice(
          data.billing_type,
          billingTypes,
          "billing_type",
        );
      if (data.currency !== undefined)
        out.currency = choice(data.currency, currencies, "currency");
      repo.update("customer_services", id, out);
      return crm.relationship(id);
    },
    changeStatus(id, data) {
      allowedKeys(data, [
        "status",
        "expected_status",
        "reason",
        "accepted_price_minor",
        "occurred_at",
      ]);
      return transaction(db, () => {
        const row = requireRecord("customer_services", id, true),
          to = choice(data.status, statuses, "status");
        if (data.expected_status && data.expected_status !== row.status)
          throw new AppError(
            409,
            "status_conflict",
            "Der Status wurde inzwischen geändert. Bitte neu laden.",
          );
        if (!transitions[row.status].includes(to))
          throw new AppError(
            409,
            "invalid_transition",
            `Statuswechsel ${row.status} → ${to} ist nicht erlaubt.`,
          );
        if (["rejected", "ghosted"].includes(row.status) && to !== "rejected")
          outreach.assertCanOffer(row.service_id, 1, id);
        if (row.status === "ghosted") repo.resetServiceGhost(id);
        const at = now(),
          occurred = dateTime(data.occurred_at ?? at, row.status_since),
          out = {
            status: to,
            status_since: occurred,
            updated_at: at,
            rejection_reason: null,
          };
        let reason = null;
        if (to === "rejected") {
          if (!data.reason || typeof data.reason !== "object")
            invalid("Bitte einen Absagegrund angeben.", "reason");
          allowedKeys(data.reason, ["code", "note"]);
          reason = JSON.stringify({
            code: choice(data.reason.code, rejectionCodes, "reason.code"),
            note: text(data.reason.note ?? "", "reason.note", { max: 2000 }),
          });
          out.rejection_reason = reason;
        } else if (data.reason !== undefined)
          reason = text(data.reason, "reason", { max: 2000 }) || null;
        if (
          to === "pitched" &&
          ["rejected", "ghosted"].includes(row.status) &&
          !reason
        )
          invalid("Bitte den Grund für die Wiederaufnahme angeben.", "reason");
        if (to === "pitched" && row.first_pitched_price_minor === null)
          out.first_pitched_price_minor = row.current_offered_price_minor;
        if (to === "accepted") {
          out.accepted_price_minor = money(
            data.accepted_price_minor ?? row.current_offered_price_minor,
            "accepted_price_minor",
          );
          if (row.accepted_price_minor !== out.accepted_price_minor)
            priceEvent(
              row,
              "accepted_price_minor",
              out.accepted_price_minor,
              "Preis bei Zusage",
              at,
            );
        } else if (data.accepted_price_minor !== undefined)
          invalid(
            "Vereinbarten Preis bei der Zusage oder über eine Preisänderung erfassen.",
            "accepted_price_minor",
          );
        repo.update("customer_services", id, out);
        event(id, row.status, to, reason, occurred, at);
        return crm.relationship(id);
      });
    },
    changePrice(id, data) {
      allowedKeys(data, ["field", "price_minor", "note"]);
      return transaction(db, () => {
        const row = requireRecord("customer_services", id, true);
        const field = choice(
            data.field,
            ["current_offered_price_minor", "accepted_price_minor"],
            "field",
          ),
          value = money(data.price_minor, "price_minor"),
          note = text(data.note ?? "", "note", { max: 2000 });
        if (
          field === "accepted_price_minor" &&
          !["accepted", "done"].includes(row.status)
        )
          invalid("Ein vereinbarter Preis benötigt eine Zusage.", "field");
        if (
          field === "current_offered_price_minor" &&
          ["accepted", "done"].includes(row.status)
        )
          invalid(
            "Bei zugesagten Aufträgen den vereinbarten Preis ändern.",
            "field",
          );
        if (value === row[field])
          throw new AppError(
            409,
            "unchanged_price",
            "Der Preis ist bereits gespeichert.",
          );
        const at = now();
        priceEvent(row, field, value, note, at);
        repo.update("customer_services", id, {
          [field]: value,
          updated_at: at,
        });
        return crm.relationship(id);
      });
    },
    addActivity(id, data) {
      allowedKeys(data, [
        "employee_id",
        "type",
        "channel",
        "note",
        "occurred_at",
      ]);
      const row = requireRecord("customer_services", id, true),
        at = now();
      const type = choice(
        data.type,
        ["pitch", "follow_up", "call", "meeting", "note"],
        "type",
      );
      if (type === "pitch" && row.status === "open")
        invalid(
          "Bitte das Angebot zuerst über die Statusaktion pitchen.",
          "type",
        );
      return repo.insert("activities", {
        id: idFactory(),
        customer_service_id: id,
        employee_id: contact(data.employee_id, row.customer_id),
        type,
        channel: data.channel
          ? choice(data.channel, channels, "channel")
          : null,
        note: text(data.note ?? "", "note", { required: true, max: 10000 }),
        occurred_at: dateTime(data.occurred_at ?? at, row.created_at),
        created_at: at,
        price_field: null,
        previous_price_minor: null,
        new_price_minor: null,
      });
    },
    activities(filters = {}) {
      const f = filterInput(filters, channels);
      const ids = new Set(
        repo
          .relationships(
            Object.fromEntries(
              Object.entries(f).filter(
                ([k]) => !["from", "to", "archived"].includes(k),
              ),
            ),
          )
          .map((r) => r.id),
      );
      return repo
        .activities()
        .filter(
          (a) =>
            ids.has(a.customer_service_id) &&
            (!f.from || a.occurred_at >= f.from + "T00:00:00.000Z") &&
            (!f.to || a.occurred_at <= f.to + "T23:59:59.999Z"),
        );
    },
    ...createOfferManagement(db, repo, {
      now,
      idFactory,
      requireRecord,
      relationships: (filters) => crm.relationships(filters),
      addActivity: (id, data) => crm.addActivity(id, data),
    }),
  };
  return crm;
}
