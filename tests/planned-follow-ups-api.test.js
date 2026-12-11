import { test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/server/app.js";

async function setup(t) {
  const app = await buildApp({
    databasePath: ":memory:",
    clock: () => "2026-12-11T09:00:00.000Z",
  });
  t.after(() => app.close());
  const service = app.crm.createEntity("services", { name: "Same pitch" });
  const offers = ["Medium A", "Medium B"].map((name) => {
    const customer = app.crm.createEntity("customers", { name });
    const offer = app.crm.createRelationship({
      customer_id: customer.id,
      service_id: service.id,
      current_offered_price_minor: 42000,
    });
    return app.crm.changeStatus(offer.id, { status: "pitched" });
  });
  return { app, offers };
}

test("planned follow-ups stay separate from contact history and need explicit completion through the app API", async (t) => {
  const { app, offers } = await setup(t);
  const [chosen, other] = offers;
  const created = await app.inject({
    method: "POST",
    url: `/api/customer-services/${chosen.id}/follow-ups`,
    payload: { due_at: "2027-01-21", note: "Ask about the pitch" },
  });
  assert.equal(created.statusCode, 201);
  const plan = created.json();
  assert.equal(plan.customer_service_id, chosen.id);
  assert.equal(plan.due_at, "2027-01-21");
  assert.equal(plan.completed_at, null);
  const detail = (
    await app.inject(`/api/customer-services/${chosen.id}`)
  ).json();
  assert.deepEqual(detail.planned_follow_ups, [plan]);
  assert.equal(detail.status, chosen.status);
  assert.equal(
    detail.current_offered_price_minor,
    chosen.current_offered_price_minor,
  );
  assert.equal(detail.updated_at, chosen.updated_at);
  assert.deepEqual(
    detail.history,
    chosen.history.map((row) => ({ ...row })),
  );
  assert.deepEqual(detail.activities, chosen.activities);
  assert.deepEqual(
    (await app.inject(`/api/customer-services/${other.id}`)).json()
      .planned_follow_ups,
    [],
  );
  assert.deepEqual((await app.inject("/api/activities")).json(), []);
  assert.equal(
    app.database.prepare("SELECT count(*) AS n FROM finance_invoices").get().n,
    0,
  );

  const wrongOffer = await app.inject({
    method: "POST",
    url: `/api/customer-services/${other.id}/follow-ups/${plan.id}/complete`,
  });
  assert.equal(wrongOffer.statusCode, 404);
  assert.equal(wrongOffer.json().error.code, "not_found");
  assert.equal(
    app.crm.relationship(chosen.id).planned_follow_ups[0].completed_at,
    null,
  );

  const complete = await app.inject({
    method: "POST",
    url: `/api/customer-services/${chosen.id}/follow-ups/${plan.id}/complete`,
  });
  assert.equal(complete.statusCode, 200);
  assert.equal(complete.json().completed_at, "2026-12-11T09:00:00.000Z");
  const repeated = await app.inject({
    method: "POST",
    url: `/api/customer-services/${chosen.id}/follow-ups/${plan.id}/complete`,
  });
  assert.deepEqual(repeated.json(), complete.json());
  assert.deepEqual(app.crm.relationship(chosen.id).history, chosen.history);
  assert.deepEqual(
    app.crm.relationship(chosen.id).activities,
    chosen.activities,
  );
  assert.equal(app.crm.relationship(chosen.id).status, "pitched");
});

test("follow-up API validates date precision and rejects changes outside its plan fields", async (t) => {
  const {
    app,
    offers: [offer],
  } = await setup(t);
  for (const payload of [
    { due_at: "2027-02-29" },
    { due_at: "2027-01-21T11:00:00" },
    { due_at: "2027-01-21", status: "done" },
    { due_at: "2027-01-21", send_date: "2027-01-21" },
    { due_at: "2027-01-21", completed_at: "2026-12-11T09:00:00Z" },
  ]) {
    const result = await app.inject({
      method: "POST",
      url: `/api/customer-services/${offer.id}/follow-ups`,
      payload,
    });
    assert.equal(result.statusCode, 422, JSON.stringify(payload));
    assert.equal(result.json().error.code, "validation_error");
  }
  assert.deepEqual(app.crm.relationship(offer.id).planned_follow_ups, []);
  const timed = await app.inject({
    method: "POST",
    url: `/api/customer-services/${offer.id}/follow-ups`,
    payload: { due_at: "2027-01-21T11:30:00+01:00" },
  });
  assert.equal(timed.statusCode, 201);
  assert.equal(timed.json().due_at, "2027-01-21T10:30:00.000Z");
  app.crm.archive("customer_services", offer.id);
  const archived = await app.inject({
    method: "POST",
    url: `/api/customer-services/${offer.id}/follow-ups`,
    payload: { due_at: "2027-02-01" },
  });
  assert.equal(archived.statusCode, 409);
  assert.equal(archived.json().error.code, "archived");
});
