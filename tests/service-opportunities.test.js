import { test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/server/app.js";

test("opportunities count each company once per unsold service, including archived offers", async (t) => {
  const app = await buildApp({ databasePath: ":memory:" });
  t.after(() => app.close());
  const { crm } = app;
  const tag = crm.createTag({ name: "Tech" });
  const idea = crm.createEntity("services", {
    name: "Article",
    tag_ids: [tag.id],
  });
  const other = crm.createEntity("services", { name: "Interview" });
  const first = crm.createEntity("customers", { name: "First" });
  const second = crm.createEntity("customers", { name: "Second" });
  const offer = (customer) =>
    crm.createRelationship({
      customer_id: customer.id,
      service_id: idea.id,
      current_offered_price_minor: 10000,
    });
  async function list() {
    const response = await app.inject("/api/service-opportunities");
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  }

  crm.addServiceReservation(idea.id, { customer_id: first.id });
  assert.deepEqual(
    await list(),
    crm
      .listEntities("services")
      .map((row) => ({ ...row, offered_customer_ids: [] })),
  );
  const rejected = offer(first);
  assert.deepEqual((await list())[0].offered_customer_ids, [first.id]);
  crm.changeStatus(rejected.id, { status: "pitched" });
  crm.changeStatus(rejected.id, {
    status: "rejected",
    reason: { code: "budget" },
  });
  crm.archive("customer_services", rejected.id);
  const [retry] = await list();
  assert.equal(retry.sales_status, null);
  assert.deepEqual(retry.offered_customer_ids, [first.id]);

  const repeat = offer(first);
  crm.changeStatus(repeat.id, { status: "pitched" });
  crm.changeStatus(repeat.id, { status: "ghosted" });
  crm.archive("customers", first.id);
  const next = offer(second);
  crm.changeStatus(next.id, { status: "pitched" });
  const [pending, untouched] = await list();
  assert.equal(pending.sales_status, "in_negotiation");
  assert.deepEqual(pending.offered_customer_ids, [first.id, second.id].sort());
  assert.deepEqual(untouched.offered_customer_ids, []);

  crm.changeStatus(next.id, { status: "accepted" });
  assert.deepEqual(
    (await list()).map((row) => row.id),
    [other.id],
  );
  crm.changeStatus(next.id, { status: "done" });
  crm.archive("customer_services", next.id);
  crm.archive("services", other.id);
  assert.deepEqual(await list(), []);
  crm.deleteRelationship(next.id);
  assert.deepEqual((await list())[0].offered_customer_ids, [first.id]);
});
