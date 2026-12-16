import { createHash } from "node:crypto";
import { transaction } from "../database/database.js";
import { calculateInvoice } from "./invoice-calculation.js";
import {
  AppError,
  allowedKeys,
  calendarDate,
  choice,
  dateTime,
  invalid,
  text,
  uuid,
} from "./validation.js";

const terminal = new Set(["done", "ghosted", "rejected"]);
const reason = (code, message) => ({ code, message });
const unclearBilling = () =>
  reason(
    "billing_unclear",
    "Die vollständige Abrechnung ist nicht eindeutig belegt. Bitte die Rechnung in Pitchary prüfen.",
  );

// A payment status is not a billing flag. Only the application's issued invoice
// document and its individual offer lines establish complete billing here.
function billingExclusion(row, { documents, invoices, overrides }) {
  if (!documents.length && !invoices.length)
    return reason(
      "billing_missing",
      "Für das erledigte Angebot fehlt die Abrechnung.",
    );
  const documentIds = new Set(documents.map(({ id }) => id));
  if (
    row.billing_type !== "one_time" ||
    row.accepted_price_minor === null ||
    documentIds.size !== 1 ||
    documents.some(({ state }) => state !== "issued") ||
    invoices.length !== 1 ||
    overrides.some(
      ({ field_name }) => !["status", "paid_at"].includes(field_name),
    )
  )
    return unclearBilling();
  const document = documents[0],
    invoice = invoices[0];
  if (
    document.invoice_id !== invoice.id ||
    document.customer_id !== row.customer_id ||
    invoice.customer_id !== row.customer_id ||
    invoice.category !== "revenue" ||
    invoice.currency !== row.currency ||
    invoice.ingestion_status !== "processed"
  )
    return unclearBilling();
  try {
    const snapshot = JSON.parse(document.content_json),
      calculated = calculateInvoice(snapshot);
    if (
      snapshot.currency !== row.currency ||
      calculated.totals.net_amount_minor !== invoice.net_amount_minor ||
      calculated.totals.total_amount_minor !== invoice.total_amount_minor ||
      calculated.totals.tax_amount_minor !== invoice.tax_amount_minor
    )
      return unclearBilling();
    let net = 0;
    for (const link of documents) {
      const line = JSON.parse(link.line_json),
        item = calculated.items[link.position - 1];
      if (
        !item ||
        line.customer_service_id !== row.id ||
        item.customer_service_id !== row.id ||
        line.net_amount_minor !== item.net_amount_minor
      )
        return unclearBilling();
      net += item.net_amount_minor;
    }
    return net === row.accepted_price_minor ? null : unclearBilling();
  } catch {
    return unclearBilling();
  }
}

export function createOfferManagement(
  db,
  repo,
  { now, idFactory, requireRecord, relationships, addActivity },
) {
  function assessment(id) {
    const row = repo.relationship(id);
    if (!row) return null;
    const followUps = repo.plannedFollowUps(id),
      billing = repo.offerBillingEvidence(id),
      exclusions = [];
    if (row.archived_at)
      exclusions.push(
        reason("already_archived", "Das Angebot ist bereits archiviert."),
      );
    if (!terminal.has(row.status))
      exclusions.push(
        reason(
          "status_not_terminal",
          "Nur Erledigt, Ghosted oder Abgelehnt sind zulässig.",
        ),
      );
    if (followUps.some(({ completed_at }) => completed_at === null))
      exclusions.push(
        reason(
          "open_follow_up",
          "Für das Angebot ist noch ein geplantes Follow-up offen.",
        ),
      );
    if (billing.documents.some(({ state }) => state === "draft"))
      exclusions.push(
        reason(
          "invoice_draft",
          "Das Angebot ist mit einem offenen Rechnungsentwurf verknüpft.",
        ),
      );
    if (row.status === "done") {
      const exclusion = billingExclusion(row, billing);
      if (exclusion) exclusions.push(exclusion);
    }
    const revision = createHash("sha256")
      .update(
        JSON.stringify({
          row,
          history: repo.history(id),
          activities: repo.activities(id),
          followUps,
          billing,
        }),
      )
      .digest("hex");
    return {
      ...row,
      offer_id: row.id,
      title: row.service_name,
      eligible: exclusions.length === 0,
      exclusions,
      revision,
    };
  }
  function archiveAssessed(current) {
    const id = current.id;
    if (!current.eligible)
      return {
        offer_id: id,
        outcome: "skipped",
        reasons: current.exclusions,
      };
    const at = now();
    repo.update("customer_services", id, {
      archived_at: at,
      updated_at: at,
    });
    return { offer_id: id, outcome: "archived", reasons: [] };
  }
  // The UI can scope a phase to its visible cards. MCP previews the entire
  // active phase, including offers beyond the current page.
  function phasePreview(status, ids) {
    choice(status, ["done", "rejected"], "status");
    let selected;
    if (ids !== undefined) {
      if (!Array.isArray(ids) || !ids.length)
        invalid("Bitte Angebote auswählen.", "offer_ids");
      selected = new Set(ids.map((id) => uuid(id, "offer_ids")));
    }
    const items = repo
      .relationships({ status, archived: false })
      .filter(({ id }) => !selected || selected.has(id))
      .map(({ id }) => assessment(id));
    const archive_revision = createHash("sha256")
      .update(JSON.stringify([status, items.map((item) => item.revision)]))
      .digest("hex");
    return {
      items,
      archive_revision,
      eligible_count: items.filter((item) => item.eligible).length,
    };
  }
  function batch(values, field) {
    if (!Array.isArray(values) || !values.length || values.length > 100)
      invalid("Bitte 1 bis 100 konkrete Angebots-IDs angeben.", field);
  }
  function absent(id) {
    return {
      offer_id: id,
      outcome: "skipped",
      reasons: [reason("not_found", "Angebot nicht gefunden.")],
    };
  }
  return {
    addOfferNote(id, data) {
      allowedKeys(data, ["note"]);
      return transaction(db, () =>
        addActivity(id, { type: "note", note: data.note }),
      );
    },
    planFollowUp(id, data) {
      allowedKeys(data, ["due_at", "note"]);
      const due =
        typeof data.due_at === "string" && data.due_at.length === 10
          ? calendarDate(data.due_at, "due_at")
          : dateTime(data.due_at, undefined, "due_at");
      const note = text(data.note ?? "", "note", { max: 10000 });
      return transaction(db, () => {
        requireRecord("customer_services", id, true);
        return repo.insert("planned_follow_ups", {
          id: idFactory(),
          customer_service_id: id,
          due_at: due,
          note,
          created_at: now(),
          completed_at: null,
        });
      });
    },
    completeFollowUp(offerId, followUpId) {
      uuid(followUpId, "follow_up_id");
      return transaction(db, () => {
        requireRecord("customer_services", offerId);
        const row = repo.get("planned_follow_ups", followUpId);
        if (!row || row.customer_service_id !== offerId)
          throw new AppError(
            404,
            "not_found",
            "Geplantes Follow-up nicht gefunden.",
          );
        if (row.completed_at !== null) return row;
        return repo.update("planned_follow_ups", followUpId, {
          completed_at: now(),
        });
      });
    },
    previewOfferArchive(filters = {}) {
      allowedKeys(filters, [
        "customer_id",
        "customer",
        "title",
        "status",
        "archived",
      ]);
      return relationships(filters)
        .filter((row) => filters.status || terminal.has(row.status))
        .map(({ id }) => assessment(id));
    },
    previewPipelineArchive(input) {
      allowedKeys(input, ["status", "offer_ids"]);
      return phasePreview(input.status, input.offer_ids);
    },
    archiveAllOffers(input) {
      allowedKeys(input, ["status", "offer_ids", "expected_revision"]);
      return transaction(db, () => {
        const { items, archive_revision } = phasePreview(
          input.status,
          input.offer_ids,
        );
        if (archive_revision !== input.expected_revision)
          invalid(
            "Die Angebote haben sich geändert. Bitte die Archivierung erneut prüfen.",
            "expected_revision",
          );
        return items.map(archiveAssessed);
      });
    },
    archiveOffers(offers) {
      batch(offers, "offers");
      for (const entry of offers) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry))
          invalid("Ungültiger Archiveintrag.", "offers");
        allowedKeys(entry, ["offer_id", "expected_revision"]);
        uuid(entry.offer_id, "offer_id");
        if (!/^[a-f0-9]{64}$/.test(entry.expected_revision ?? ""))
          invalid(
            "Bitte die Revision aus der Archivvorschau angeben.",
            "expected_revision",
          );
      }
      return transaction(db, () =>
        offers.map(({ offer_id: id, expected_revision }) => {
          const current = assessment(id);
          if (!current) return absent(id);
          if (current.archived_at)
            return { offer_id: id, outcome: "already_archived", reasons: [] };
          if (current.revision !== expected_revision)
            return {
              offer_id: id,
              outcome: "skipped",
              reasons: [
                reason(
                  "changed_since_preview",
                  "Das Angebot oder seine Verknüpfungen wurden seit der Vorschau geändert. Bitte erneut prüfen.",
                ),
              ],
            };
          return archiveAssessed(current);
        }),
      );
    },
    restoreOffers(ids) {
      batch(ids, "offer_ids");
      ids.forEach((id) => uuid(id, "offer_ids"));
      return transaction(db, () =>
        ids.map((id) => {
          const current = repo.get("customer_services", id);
          if (!current) return absent(id);
          if (!current.archived_at)
            return { offer_id: id, outcome: "already_active", reasons: [] };
          repo.update("customer_services", id, {
            archived_at: null,
            updated_at: now(),
          });
          return { offer_id: id, outcome: "restored", reasons: [] };
        }),
      );
    },
  };
}
