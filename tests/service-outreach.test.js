import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDatabase } from "../src/database/database.js";
import { createAnalytics } from "../src/business/analytics.js";
import { createCRM } from "../src/business/crm.js";
import { createCustomerMerge } from "../src/business/customer-merge.js";
import { buildApp } from "../src/server/app.js";
import { removeServiceOutreachSchema } from "./fixtures/invoice-schema.js";

const clock = () => "2026-12-17T09:00:00.000Z";
function fixture(t, exclusive = true) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const crm = createCRM(db, { clock });
  const tags = ["Science", "Tech"].map((name) => crm.createTag({ name }).id);
  const { id: service } = crm.createEntity("services", {
    name: "Story",
    exclusive,
    tag_ids: tags,
  });
  const [a, b, c] = ["A", "B", "C"].map(
    (name, i) =>
      crm.createEntity("customers", {
        name,
        tag_ids: i === 1 ? tags : [tags[1]],
      }).id,
  );
  const { id: person } = crm.createEntity("employees", {
    name: "Editor",
    customer_id: b,
  });
  const outreach = () => crm.serviceOutreach(service);
  const reserve = (customer_id, primary_employee_id) =>
    crm.addServiceReservation(service, { customer_id, primary_employee_id });
  const base = { service_id: service, current_offered_price_minor: 12000 };
  const offer = (customer_id) =>
    crm.createRelationship({ ...base, customer_id });
  const batch = (...customer_ids) =>
    crm.createRelationships({ ...base, customer_ids });
  const enable = (value) =>
    crm.updateEntity("services", service, { exclusive: value });
  const pitch = (id) =>
    crm.changeStatus(id, { status: "pitched", reason: "Follow up" });
  const reject = (id) =>
    crm.changeStatus(id, { status: "rejected", reason: { code: "budget" } });
  return {
    db,
    crm,
    service,
    a,
    b,
    c,
    person,
    outreach,
    reserve,
    offer,
    batch,
    enable,
    pitch,
    reject,
  };
}
const ids = (rows) => rows.map(({ customer_id }) => customer_id);
const exclusiveConflict = { status: 409, code: "exclusive_conflict" };

test("shared tags rank eligible customers and a reservation changes neither pipeline nor analytics", (t) => {
  const {
    crm,
    service,
    a,
    b,
    c,
    person,
    reserve,
    outreach,
    offer,
    pitch,
    reject,
  } = fixture(t, false);
  crm.createEntity("customers", { name: "No tags" });
  assert.deepEqual(outreach().suggestions, [
    { customer_id: b, customer_name: "B", shared_tags: ["Science", "Tech"] },
    { customer_id: a, customer_name: "A", shared_tags: ["Tech"] },
    { customer_id: c, customer_name: "C", shared_tags: ["Tech"] },
  ]);
  const stats = createAnalytics(crm.repo),
    before = stats({});
  assert.throws(() => reserve(a, person), { status: 422 });
  assert.throws(() => reserve(a, 0), { status: 422 });
  const result = reserve(b, person);
  assert.deepEqual(result.queue, [
    {
      customer_id: b,
      customer_name: "B",
      primary_employee_id: person,
      employee_name: "Editor",
    },
  ]);
  assert.equal(result.next, null);
  assert.deepEqual(ids(result.suggestions), [a, c]);
  assert.throws(() => reserve(b), { code: "reservation_conflict" });
  assert.deepEqual(crm.relationships(), []);
  assert.deepEqual(stats({}), before);
  const { id } = offer(a);
  pitch(id);
  reject(id);
  crm.archive("customer_services", id);
  assert.throws(() => reserve(a), { code: "reservation_conflict" });
  assert.deepEqual(ids(outreach().suggestions), [c]);
  crm.archive("customers", c);
  assert.deepEqual(outreach().suggestions, []);
  assert.throws(() => reserve(c), { code: "archived" });
  crm.archive("services", service);
  assert.equal(outreach().blocker, "archived");
  assert.throws(() => crm.removeServiceReservation(service, b), {
    code: "archived",
  });
});

test("reorder validates a complete permutation and preserves archived slots and restored contacts", (t) => {
  const { crm, service, a, b, c, person, reserve, outreach, offer } =
    fixture(t);
  const reorder = (...customer_ids) =>
    crm.reorderServiceReservations(service, { customer_ids });
  reserve(a);
  reserve(b, person);
  reserve(c);
  assert.equal(outreach().next.customer_id, a);
  for (const bad of [
    [a, b],
    [a, b, b],
    [c, b, randomUUID()],
  ])
    assert.throws(() => reorder(...bad), { code: "reservation_conflict" });
  assert.deepEqual(ids(outreach().queue), [a, b, c]);
  crm.archive("customers", b);
  assert.deepEqual(ids(reorder(c, a).queue), [c, a]);
  crm.archive("customers", b, false);
  assert.deepEqual(ids(outreach().queue), [c, b, a]);
  crm.archive("employees", person);
  assert.equal(reorder(b, c, a).next.primary_employee_id, null);
  crm.archive("employees", person, false);
  assert.equal(outreach().next.primary_employee_id, person);
  crm.archive("employees", person);
  assert.equal(offer(b).primary_employee_id, null);
  assert.deepEqual(ids(outreach().queue), [c, a]);
});

test("exclusive offers check both creation paths, archives, reopening, rejection and the final sale", (t) => {
  const {
    crm,
    service,
    a,
    b,
    c,
    person,
    reserve,
    outreach,
    offer,
    batch,
    pitch,
    reject,
  } = fixture(t);
  reserve(b, person);
  reserve(c);
  assert.throws(() => batch(b, c), exclusiveConflict);
  assert.throws(() => batch(b, b), exclusiveConflict);
  assert.equal(crm.relationships().length, 0);
  const first = offer(a);
  assert.equal(first.service_exclusive, true);
  assert.equal(crm.relationships()[0].service_exclusive, true);
  assert.equal(outreach().blocker, "active");
  assert.equal(outreach().next, null);
  assert.throws(() => offer(b), exclusiveConflict);
  crm.archive("customer_services", first.id);
  assert.throws(() => batch(c), exclusiveConflict);
  crm.archive("customer_services", first.id, false);
  pitch(first.id);
  assert.throws(() => batch(c), exclusiveConflict);
  assert.equal(reject(first.id).service_exclusive, true);
  assert.equal(outreach().next.customer_id, b);
  const [second] = batch(b);
  assert.equal(second.primary_employee_id, person);
  assert.deepEqual(ids(outreach().queue), [c]);
  assert.throws(() => pitch(first.id), exclusiveConflict);
  pitch(second.id);
  crm.changeStatus(second.id, { status: "accepted" });
  assert.equal(outreach().blocker, "sold");
  assert.equal(outreach().next, null);
  assert.throws(() => offer(c), exclusiveConflict);
  crm.changeStatus(second.id, { status: "done" });
  crm.archive("customer_services", second.id);
  crm.removeServiceReservation(service, c);
  assert.deepEqual(outreach().suggestions, []);
  assert.throws(() => reserve(c), exclusiveConflict);
  assert.throws(() => pitch(first.id), exclusiveConflict);
});

test("each historical ghost must be released separately when enabling exclusivity", (t) => {
  const { crm, service, a, b, c, offer, reserve, pitch, enable, outreach } =
    fixture(t, false);
  for (const customerId of [a, b]) {
    const { id } = offer(customerId);
    pitch(id);
    crm.changeStatus(id, { status: "ghosted" });
  }
  reserve(c);
  enable(true);
  const first = outreach();
  const second = crm.releaseServiceGhost(service, { offer_id: first.offer_id });
  assert.equal(second.blocker, "ghosted");
  assert.notEqual(second.offer_id, first.offer_id);
  assert.equal(second.next, null);
  assert.throws(() => offer(c), exclusiveConflict);
  assert.equal(
    crm.releaseServiceGhost(service, { offer_id: second.offer_id }).next
      .customer_id,
    c,
  );
});

test("a ghost release is offer-specific, survives archive and expires on the next status change", (t) => {
  const { crm, service, a, b, c, reserve, outreach, offer, pitch } = fixture(t);
  reserve(b);
  const { id } = offer(a);
  const release = (offer_id) => crm.releaseServiceGhost(service, { offer_id });
  pitch(id);
  crm.changeStatus(id, { status: "ghosted" });
  crm.archive("customer_services", id);
  assert.equal(outreach().blocker, "ghosted");
  assert.equal(outreach().offer_id, id);
  assert.throws(() => release(randomUUID()), { code: "ghost_conflict" });
  assert.throws(() => offer(b), exclusiveConflict);
  const before = crm.relationship(id);
  assert.equal(release(id).next.customer_id, b);
  assert.deepEqual(crm.relationship(id), before);
  assert.throws(() => release(id), { code: "ghost_conflict" });
  crm.archive("customer_services", id, false);
  assert.equal(outreach().blocker, null);
  pitch(id);
  crm.changeStatus(id, { status: "ghosted" });
  assert.throws(() => offer(c), exclusiveConflict);
  release(id);
  offer(b);
  assert.throws(() => pitch(id), exclusiveConflict);
  assert.throws(
    () => crm.changeStatus(id, { status: "accepted" }),
    exclusiveConflict,
  );
  assert.equal(crm.relationship(id).status, "ghosted");
  crm.deleteRelationship(id);
  assert.equal(outreach().blocker, "active");
});

test("nonexclusive batches atomically consume reservations and enabling exclusivity checks prior conflicts", (t) => {
  const {
    crm,
    db,
    service,
    a,
    b,
    c,
    person,
    reserve,
    outreach,
    batch,
    enable,
    pitch,
    reject,
  } = fixture(t, false);
  reserve(b, person);
  assert.throws(() => batch(b, randomUUID()), { status: 404 });
  assert.equal(outreach().queue[0].primary_employee_id, person);
  assert.equal(crm.relationships().length, 0);
  db.exec(
    "CREATE TRIGGER stop_offer BEFORE INSERT ON customer_service_status_history BEGIN SELECT RAISE(ABORT,'history failed'); END",
  );
  assert.throws(() => batch(b), /history failed/);
  db.exec("DROP TRIGGER stop_offer");
  assert.deepEqual(ids(outreach().queue), [b]);
  const [one, two] = batch(b, a);
  assert.equal(one.primary_employee_id, person);
  assert.throws(() => enable(true), exclusiveConflict);
  assert.equal(crm.entity("services", service).exclusive, false);
  pitch(one.id);
  reject(one.id);
  reserve(c);
  enable(true);
  assert.equal(outreach().blocker, "active");
  pitch(two.id);
  reject(two.id);
  assert.equal(outreach().next.customer_id, c);
  enable(false);
  assert.equal(outreach().next, null);
  assert.deepEqual(ids(outreach().queue), [c]);
});

test("customer merge transfers reservations and contacts, resolves duplicates and prunes contacted customers", (t) => {
  const { crm, db, service, a, b, person, reserve, outreach } = fixture(t);
  reserve(b, person);
  const other = crm.createEntity("services", { name: "Other" });
  for (const customer_id of [a, b])
    crm.addServiceReservation(other.id, { customer_id });
  const contacted = crm.createEntity("services", { name: "Contacted" });
  crm.addServiceReservation(contacted.id, { customer_id: a });
  crm.createRelationship({
    service_id: contacted.id,
    customer_id: b,
    current_offered_price_minor: 50,
  });
  createCustomerMerge(db).merge(b, a);
  assert.deepEqual(ids(outreach().queue), [a]);
  assert.equal(outreach().next.primary_employee_id, person);
  assert.deepEqual(ids(crm.serviceOutreach(other.id).queue), [a]);
  assert.deepEqual(crm.serviceOutreach(contacted.id).queue, []);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(crm.entity("services", service).exclusive, true);
});

test("service REST API validates the flag, exposes outreach, and protects parallel requests", async (t) => {
  const app = await buildApp({
    databasePath: ":memory:",
    financeOptions: { watchEnabled: false },
  });
  t.after(() => app.close());
  async function request(method, url, payload, expected = 200) {
    const res = await app.inject({ method, url: "/api/" + url, payload });
    assert.equal(res.statusCode, expected, res.body);
    return res.json();
  }
  const created = await request("POST", "services", { name: "Sample" }, 201);
  assert.equal(created.exclusive, false);
  const service = "services/" + created.id;
  const queue = service + "/reservations";
  await request("PATCH", service, { exclusive: "true" }, 422);
  assert.equal(
    (await request("PATCH", service, { exclusive: true })).exclusive,
    true,
  );
  assert.equal((await request("GET", "services"))[0].exclusive, true);
  const [a, b] = ["A", "B"].map(
    (name) => app.crm.createEntity("customers", { name }).id,
  );
  await request("POST", queue, { customer_id: a }, 201);
  await request("POST", queue, { customer_id: b }, 201);
  assert.equal(
    (await request("PUT", queue, { customer_ids: [b, a] })).next.customer_id,
    b,
  );
  assert.equal((await request("DELETE", queue + "/" + a)).queue.length, 1);
  const replies = await Promise.all(
    [a, b].map((customer_id) =>
      app.inject({
        method: "POST",
        url: "/api/customer-services",
        payload: {
          service_id: created.id,
          customer_id,
          current_offered_price_minor: 1000,
        },
      }),
    ),
  );
  assert.deepEqual(replies.map((r) => r.statusCode).sort(), [201, 409]);
  const { id } = replies.find((r) => r.statusCode === 201).json();
  for (const status of ["pitched", "ghosted"])
    await request("POST", "customer-services/" + id + "/status", { status });
  assert.equal(
    (await request("GET", service + "/outreach")).blocker,
    "ghosted",
  );
  assert.equal(
    (await request("POST", service + "/release-ghost", { offer_id: id }))
      .blocker,
    null,
  );
});

test("archiving a service still allows existing active offers to progress without bypassing exclusivity", (t) => {
  for (const exclusive of [false, true]) {
    const { crm, service, a, b, offer, pitch, reject } = fixture(t, exclusive);
    const { id } = offer(a);
    pitch(id);
    reject(id);
    crm.archive("services", service);
    assert.throws(() => offer(b), { code: "archived" });
    pitch(id);
    crm.changeStatus(id, { status: "ghosted" });
    assert.equal(
      crm.changeStatus(id, { status: "accepted" }).status,
      "accepted",
    );
  }
});

test("migration 021 preserves existing services and offers and persists new settings and queue across reopens", (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "pitchary-outreach-"));
  const file = path.join(folder, "test.sqlite");
  let db = openDatabase(file);
  t.after(() => {
    if (db.isOpen) db.close();
    rmSync(folder, { recursive: true, force: true });
  });
  let crm = createCRM(db, { clock });
  const { id: service } = crm.createEntity("services", {
    name: "Old service",
    note: "Keep me",
  });
  const [a, b] = ["Old", "Next"].map(
    (name) => crm.createEntity("customers", { name }).id,
  );
  const offer = crm.createRelationship({
    service_id: service,
    customer_id: a,
    current_offered_price_minor: 24000,
  });
  removeServiceOutreachSchema(db);
  db.exec("PRAGMA user_version=20");
  const old = db.prepare("SELECT * FROM services").get();
  db.close();
  db = openDatabase(file);
  crm = createCRM(db, { clock });
  assert.deepEqual(
    { ...db.prepare("SELECT * FROM services").get() },
    { ...old, exclusive: 0 },
  );
  assert.deepEqual(crm.relationship(offer.id), offer);
  crm.updateEntity("services", service, { exclusive: true });
  crm.addServiceReservation(service, { customer_id: b });
  crm.changeStatus(offer.id, { status: "pitched" });
  crm.changeStatus(offer.id, { status: "ghosted" });
  const before = crm.releaseServiceGhost(service, { offer_id: offer.id });
  db.close();
  db = openDatabase(file);
  assert.deepEqual(createCRM(db).serviceOutreach(service), before);
  assert.equal(before.next.customer_id, b);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});
