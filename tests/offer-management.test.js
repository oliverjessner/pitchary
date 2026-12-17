import { removeServiceOutreachSchema } from "./fixtures/invoice-schema.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDatabase } from "../src/database/database.js";
import { createCRM } from "../src/business/crm.js";
import { createAnalytics } from "../src/business/analytics.js";
import { createFinance } from "../src/business/finance.js";
import { createInvoiceCreation } from "../src/business/invoice-creation.js";
import { invoiceSnapshot } from "./fixtures/invoice-snapshot.js";

const at = "2026-12-11T10:00:00.000Z";
const rows = (db, table) =>
  db
    .prepare(`SELECT * FROM ${table} ORDER BY rowid`)
    .all()
    .map((row) => ({ ...row }));
function fixture(t, filename = ":memory:") {
  const db = openDatabase(filename);
  t.after(() => {
    if (db.isOpen) db.close();
  });
  const crm = createCRM(db, { clock: () => at });
  const customer = crm.createEntity("customers", { name: "Test Medium A" });
  const other = crm.createEntity("customers", { name: "Test Medium B" });
  const service = crm.createEntity("services", { name: "Same % pitch" });
  const offer = (status = "pitched", data = {}) => {
    const row = crm.createRelationship({
      customer_id: customer.id,
      service_id: service.id,
      current_offered_price_minor: 12000,
      ...data,
    });
    if (status !== "open") crm.changeStatus(row.id, { status: "pitched" });
    if (["accepted", "done"].includes(status))
      crm.changeStatus(row.id, { status: "accepted" });
    if (status === "done") crm.changeStatus(row.id, { status: "done" });
    if (status === "ghosted") crm.changeStatus(row.id, { status: "ghosted" });
    if (status === "rejected")
      crm.changeStatus(row.id, {
        status: "rejected",
        reason: { code: "timing" },
      });
    return crm.relationship(row.id);
  };
  return { db, crm, customer, other, service, offer };
}
async function invoiceFixture(t) {
  const base = fixture(t),
    { db, customer } = base,
    finance = createFinance(db, { clock: () => at }),
    creation = createInvoiceCreation(db, {
      finance,
      clock: () => at,
      renderPDF: async () =>
        Buffer.from("%PDF-1.4\nfictional test invoice\n%%EOF"),
    }),
    sample = invoiceSnapshot();
  await creation.saveSettings({
    company_name: sample.seller.name,
    company_email: sample.seller.email,
    owner_name: sample.seller.additional_name,
    street: sample.seller.street,
    postal_code: sample.seller.postal_code,
    city: sample.seller.city,
    country_code: sample.seller.country_code,
    vat_id: sample.seller.vat_id,
    bank_name: sample.bank.name,
    account_holder: sample.bank.account_holder,
    iban: sample.bank.iban,
    bic: sample.bank.bic,
    contact_name: sample.seller.contact_name,
    phone: sample.seller.phone,
  });
  const { name, ...profile } = sample.recipient;
  creation.saveProfile(customer.id, profile);
  const draft = (ids, patch = {}) =>
    creation.create({
      customer_id: customer.id,
      customer_service_ids: ids,
      service_period_start: "2026-12-01",
      service_period_end: "2026-12-10",
      ...patch,
    });
  return { ...base, finance, creation, draft };
}
function expected(crm, id) {
  return {
    offer_id: id,
    expected_revision: crm.previewOfferArchive().find((r) => r.id === id)
      .revision,
  };
}
function exclusions(crm, id) {
  return crm
    .previewOfferArchive()
    .find((r) => r.id === id)
    .exclusions.map(({ code }) => code);
}

test("same-title media offers retain IDs and notes target exactly one offer", (t) => {
  const { db, crm, customer, other, offer } = fixture(t),
    first = offer(),
    second = offer("pitched", { customer_id: other.id });
  assert.notEqual(first.id, second.id);
  assert.deepEqual(
    crm
      .relationships({ title: "%", customer_id: customer.id })
      .map((r) => r.id),
    [first.id],
  );
  assert.deepEqual(
    crm
      .relationships({
        title: "same %",
        customer: "medium b",
        status: "pitched",
      })
      .map((r) => r.id),
    [second.id],
  );
  assert.equal(crm.relationship(first.id).customer_name, "Test Medium A");
  assert.equal(crm.relationship(second.id).customer_name, "Test Medium B");
  const before = rows(db, "customer_services"),
    beforeHistory = rows(db, "customer_service_status_history");
  const note = crm.addOfferNote(first.id, { note: "Only Medium A" });
  assert.equal(note.customer_service_id, first.id);
  assert.equal(note.type, "note");
  assert.equal(note.channel, null);
  assert.equal(crm.relationship(second.id).activities.length, 0);
  assert.deepEqual(rows(db, "customer_services"), before);
  assert.deepEqual(rows(db, "customer_service_status_history"), beforeHistory);
  assert.throws(
    () => crm.addOfferNote(first.id, { note: "bad", status: "done" }),
    /nicht änderbar/,
  );
});

test("planned follow-ups preserve date precision, status and contact history; only explicit completion changes a plan", (t) => {
  const { db, crm, offer } = fixture(t),
    row = offer(),
    before = rows(db, "customer_services"),
    history = rows(db, "customer_service_status_history"),
    activities = rows(db, "activities"),
    analytics = createAnalytics(crm.repo)({});
  const date = crm.planFollowUp(row.id, {
    due_at: "2026-12-20",
    note: "Ask about deadline",
  });
  assert.equal(date.due_at, "2026-12-20");
  assert.equal(date.completed_at, null);
  const datetime = crm.planFollowUp(row.id, {
    due_at: "2026-12-21T11:30:00+01:00",
  });
  assert.equal(datetime.due_at, "2026-12-21T10:30:00.000Z");
  assert.equal(crm.relationship(row.id).planned_follow_ups.length, 2);
  assert.deepEqual(rows(db, "customer_services"), before);
  assert.deepEqual(rows(db, "customer_service_status_history"), history);
  assert.deepEqual(rows(db, "activities"), activities);
  assert.deepEqual(createAnalytics(crm.repo)({}), analytics);
  assert.equal(rows(db, "finance_invoices").length, 0);
  const completed = crm.completeFollowUp(row.id, date.id);
  assert.equal(completed.completed_at, at);
  const changes = db.prepare("SELECT total_changes() AS n").get().n;
  assert.deepEqual(crm.completeFollowUp(row.id, date.id), completed);
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n, changes);
  assert.deepEqual(rows(db, "activities"), activities);
  assert.deepEqual(rows(db, "customer_services"), before);
  const another = offer();
  assert.throws(
    () => crm.completeFollowUp(another.id, datetime.id),
    /nicht gefunden/,
  );
  for (const due_at of [
    "2026-02-30",
    "2026-12-20T11:30",
    "tomorrow",
    "2026-12-20T11:30:00",
  ])
    assert.throws(() => crm.planFollowUp(row.id, { due_at }), /Ungültig/);
  assert.throws(
    () => crm.planFollowUp(row.id, { due_at: "2026-12-20", send_email: true }),
    /nicht änderbar/,
  );
});

test("archive preview is read-only and excludes unbilled completed offers and open plans", async (t) => {
  const { db, crm, creation, customer, offer } = await invoiceFixture(t),
    done = offer("done"),
    ghosted = offer("ghosted"),
    rejected = offer("rejected"),
    pending = offer("ghosted"),
    active = offer();
  crm.planFollowUp(pending.id, { due_at: "2027-01-03" });
  const changes = db.prepare("SELECT total_changes() AS n").get().n,
    result = crm.previewOfferArchive();
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n, changes);
  assert.deepEqual(
    result.find((r) => r.id === done.id).exclusions.map((r) => r.code),
    ["billing_missing"],
  );
  assert.equal(result.find((r) => r.id === ghosted.id).eligible, true);
  assert.equal(result.find((r) => r.id === rejected.id).eligible, true);
  assert.deepEqual(
    result.find((r) => r.id === pending.id).exclusions.map((r) => r.code),
    ["open_follow_up"],
  );
  assert.equal(
    result.some((r) => r.id === active.id),
    false,
  );
  assert.equal(
    crm.previewOfferArchive({ status: "pitched" })[0].exclusions[0].code,
    "status_not_terminal",
  );
  assert.equal(
    crm.archiveOffers([expected(crm, done.id)])[0].outcome,
    "skipped",
  );
  assert.equal(
    creation
      .options({ customer_id: customer.id })
      .offers.some((r) => r.id === done.id),
    true,
  );
  assert.equal(crm.relationship(done.id).archived_at, null);
});

test("changed offer state, notes, plans and invoice links invalidate an archive preview", async (t) => {
  const { crm, offer, draft } = await invoiceFixture(t);
  for (const mutate of [
    (id) => crm.addOfferNote(id, { note: "Changed since preview" }),
    (id) => crm.planFollowUp(id, { due_at: "2026-12-20" }),
    (id) => crm.changeStatus(id, { status: "pitched", reason: "Restarted" }),
    (id) =>
      crm.changePrice(id, {
        field: "current_offered_price_minor",
        price_minor: 12001,
      }),
    (id) => draft([id]),
  ]) {
    const row = offer("ghosted"),
      input = expected(crm, row.id);
    mutate(row.id);
    const result = crm.archiveOffers([input])[0];
    assert.equal(result.outcome, "skipped");
    assert.equal(result.reasons[0].code, "changed_since_preview");
    assert.equal(crm.relationship(row.id).archived_at, null);
  }
});

test("issued multi-offer billing, archive no-ops and restoration preserve history and invoice links", async (t) => {
  const { db, crm, creation, customer, offer, draft } = await invoiceFixture(t),
    first = offer("done"),
    second = offer("done");
  const invoice = await creation.finalize(draft([first.id, second.id]).id);
  const activities = rows(db, "activities"),
    history = rows(db, "customer_service_status_history"),
    documents = rows(db, "invoice_documents"),
    lines = rows(db, "invoice_document_lines"),
    invoices = rows(db, "finance_invoices"),
    analytics = createAnalytics(crm.repo)({}),
    before = crm.repo.get("customer_services", second.id);
  assert.equal(exclusions(crm, first.id).length, 0);
  assert.equal(exclusions(crm, second.id).length, 0);
  const input = expected(crm, second.id);
  assert.equal(crm.archiveOffers([input])[0].outcome, "archived");
  assert.equal(crm.relationship(second.id).status, "done");
  assert.equal(crm.relationship(first.id).archived_at, null);
  assert.equal(
    creation
      .options({ customer_id: customer.id })
      .offers.some((r) => r.id === second.id),
    false,
  );
  const changes = db.prepare("SELECT total_changes() AS n").get().n;
  assert.equal(crm.archiveOffers([input])[0].outcome, "already_archived");
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n, changes);
  assert.equal(crm.restoreOffers([second.id])[0].outcome, "restored");
  assert.equal(crm.restoreOffers([second.id])[0].outcome, "already_active");
  assert.deepEqual(crm.repo.get("customer_services", second.id), before);
  assert.deepEqual(rows(db, "activities"), activities);
  assert.deepEqual(rows(db, "customer_service_status_history"), history);
  assert.deepEqual(rows(db, "invoice_documents"), documents);
  assert.deepEqual(rows(db, "invoice_document_lines"), lines);
  assert.deepEqual(rows(db, "finance_invoices"), invoices);
  assert.deepEqual(createAnalytics(crm.repo)({}), analytics);
  assert.equal(
    creation.get(invoice.id).items[1].customer_service_id,
    second.id,
  );
  assert.equal(
    creation
      .options({ customer_id: customer.id })
      .offers.some((r) => r.id === second.id),
    true,
  );
});

test("draft, partial, repeated, recurring and imported invoices cannot silently establish full billing", async (t) => {
  const { crm, finance, creation, offer, draft } = await invoiceFixture(t);
  const pending = offer("done");
  draft([pending.id]);
  assert.deepEqual(exclusions(crm, pending.id), [
    "invoice_draft",
    "billing_unclear",
  ]);
  const partial = offer("done"),
    partialDraft = draft([partial.id]);
  creation.update(partialDraft.id, {
    items: partialDraft.items.map((item) => ({ ...item, unit_price: "60.00" })),
  });
  await creation.finalize(partialDraft.id);
  assert.deepEqual(exclusions(crm, partial.id), ["billing_unclear"]);
  const repeated = offer("done");
  await creation.finalize(draft([repeated.id]).id);
  await creation.finalize(draft([repeated.id]).id);
  assert.deepEqual(exclusions(crm, repeated.id), ["billing_unclear"]);
  const recurring = offer("done", { billing_type: "monthly" });
  await creation.finalize(draft([recurring.id]).id);
  assert.deepEqual(exclusions(crm, recurring.id), ["billing_unclear"]);
  const imported = offer("done");
  finance.record({
    id: randomUUID(),
    category: "revenue",
    customer_id: imported.customer_id,
    customer_service_id: imported.id,
    currency: "EUR",
    total_amount_minor: 12000,
    net_amount_minor: 12000,
    status: "paid",
    ingestion_status: "processed",
  });
  assert.deepEqual(exclusions(crm, imported.id), ["billing_unclear"]);
});

test("effective invoice overrides and payment changes invalidate a previously safe archive preview", async (t) => {
  const { crm, finance, creation, offer, draft } = await invoiceFixture(t),
    row = offer("done"),
    issued = await creation.finalize(draft([row.id]).id),
    input = expected(crm, row.id);
  finance.update(issued.invoice_id, { status: "paid" });
  assert.equal(
    crm.archiveOffers([input])[0].reasons[0].code,
    "changed_since_preview",
  );
  assert.deepEqual(exclusions(crm, row.id), []);
  const refreshed = expected(crm, row.id),
    importedId = randomUUID();
  finance.record({
    id: importedId,
    category: "revenue",
    customer_id: row.customer_id,
    currency: "EUR",
    total_amount_minor: 12000,
    net_amount_minor: 12000,
    ingestion_status: "processed",
  });
  finance.update(importedId, { customer_service_id: row.id });
  assert.deepEqual(exclusions(crm, row.id), ["billing_unclear"]);
  assert.equal(
    crm.archiveOffers([refreshed])[0].reasons[0].code,
    "changed_since_preview",
  );
  assert.equal(crm.relationship(row.id).archived_at, null);
});

test("archive and restore batches require explicit valid IDs; missing IDs are per-ID skips", (t) => {
  const { crm, offer } = fixture(t),
    row = offer("ghosted"),
    entry = expected(crm, row.id);
  for (const input of [
    [],
    {},
    "all",
    [{ offer_id: row.id }],
    [{ ...entry, all: true }],
  ])
    assert.throws(
      () => crm.archiveOffers(input),
      /Bitte|Ungültig|nicht änderbar/,
    );
  assert.throws(() => crm.restoreOffers([]), /Bitte/);
  assert.throws(() => crm.restoreOffers([row.id, "invalid"]), /UUID/);
  assert.equal(crm.relationship(row.id).archived_at, null);
  const missing = randomUUID(),
    result = crm.archiveOffers([
      { offer_id: missing, expected_revision: "0".repeat(64) },
      entry,
    ]);
  assert.equal(result[0].outcome, "skipped");
  assert.equal(result[0].reasons[0].code, "not_found");
  assert.equal(result[1].outcome, "archived");
  assert.equal(crm.restoreOffers([missing])[0].reasons[0].code, "not_found");
});

test("migration 019 adds only empty planned follow-ups and preserves the existing timeline", (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "pitchary-offer-migration-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const filename = path.join(folder, "test.sqlite"),
    { db, crm, offer } = fixture(t, filename),
    row = offer("ghosted");
  crm.addOfferNote(row.id, { note: "Existing timeline must stay unchanged" });
  const snapshot = Object.fromEntries(
    ["customer_services", "activities", "customer_service_status_history"].map(
      (table) => [table, rows(db, table)],
    ),
  );
  removeServiceOutreachSchema(db);
  db.exec(
    "DROP TABLE mcp_action_logs; DROP TABLE planned_follow_ups; PRAGMA user_version=18;",
  );
  db.close();
  const migrated = openDatabase(filename);
  t.after(() => migrated.close());
  assert.equal(migrated.prepare("PRAGMA user_version").get().user_version, 21);
  assert.deepEqual(rows(migrated, "planned_follow_ups"), []);
  for (const [table, content] of Object.entries(snapshot))
    assert.deepEqual(rows(migrated, table), content);
  assert.deepEqual(migrated.prepare("PRAGMA foreign_key_check").all(), []);
});
