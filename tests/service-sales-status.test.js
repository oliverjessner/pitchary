import { test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/server/app.js";
import { restrictMCPDatabase } from "../src/mcp/database.js";
import { createMCPTools } from "../src/mcp/tools.js";

test("service sales status follows current offers, including archived ones and repeat customers", async (t) => {
  const app = await buildApp({ databasePath: ":memory:" });
  t.after(() => app.close());
  const { crm } = app;
  const tag = crm.createTag({ name: "Article" });
  const service = crm.createEntity("services", {
    name: "Report",
    tag_ids: [tag.id],
  });
  const other = crm.createEntity("services", { name: "Another report" });
  const first = crm.createEntity("customers", { name: "First" });
  const second = crm.createEntity("customers", { name: "Second" });
  const offer = (customer) =>
    crm.createRelationship({
      customer_id: customer.id,
      service_id: service.id,
      current_offered_price_minor: 10000,
    });
  const list = async (filters) => {
    const response = await app.inject("/api/services?" + filters);
    assert.equal(response.statusCode, 200, response.body);
    return response.json().map(({ id }) => id);
  };
  async function check(expected) {
    const detail = await app.inject("/api/services/" + service.id);
    assert.equal(detail.json().sales_status, expected);
    for (const filter of [
      "all",
      "never_offered",
      "unsold",
      "in_negotiation",
      "sold",
    ]) {
      const ids = await list("sales_status=" + filter);
      assert.equal(
        ids.includes(service.id),
        filter === "all" || filter === expected,
        filter,
      );
      assert.equal(
        ids.includes(other.id),
        ["all", "never_offered"].includes(filter),
      );
    }
  }

  await check("never_offered");
  const a = offer(first);
  await check("in_negotiation");
  crm.changeStatus(a.id, { status: "pitched" });
  await check("in_negotiation");
  crm.changeStatus(a.id, { status: "rejected", reason: { code: "budget" } });
  await check(null);
  const repeat = offer(first);
  crm.changeStatus(repeat.id, { status: "pitched" });
  crm.changeStatus(repeat.id, { status: "ghosted" });
  await check(null);
  const b = offer(second);
  crm.changeStatus(b.id, { status: "pitched" });
  crm.archive("customer_services", b.id);
  await check("in_negotiation");
  crm.archive("customer_services", b.id, false);
  crm.changeStatus(b.id, { status: "ghosted" });
  crm.archive("customer_services", b.id);
  await check("unsold");
  assert.deepEqual(
    await list("sales_status=unsold&search=report&tag_ids=" + tag.id),
    [service.id],
  );
  assert.deepEqual(await list("sales_status=unsold&search=another"), []);

  const c = offer(second);
  await check("in_negotiation");
  crm.changeStatus(c.id, { status: "pitched" });
  crm.changeStatus(c.id, { status: "accepted" });
  offer(first);
  await check("sold");
  crm.changeStatus(c.id, { status: "done" });
  crm.archive("customer_services", c.id);
  await check("sold");
  assert.equal(
    (await app.inject("/api/services?sales_status=unknown")).statusCode,
    422,
  );
  const patch = await app.inject({
    method: "PATCH",
    url: "/api/services/" + service.id,
    payload: { sales_status: "unsold" },
  });
  assert.equal(patch.statusCode, 422);
  crm.archive("services", service.id);
  assert.deepEqual(await list("archived=true&sales_status=sold"), [service.id]);
  assert.deepEqual(await list("sales_status=sold"), []);
});

test("restricted MCP filters services by sales status before pagination", async (t) => {
  const app = await buildApp({ databasePath: ":memory:" });
  t.after(() => app.close());
  const { crm } = app;
  crm.createEntity("services", { name: "A" });
  const service = crm.createEntity("services", { name: "B" });
  for (const name of ["First", "Second"]) {
    const customer = crm.createEntity("customers", { name });
    const offer = crm.createRelationship({
      customer_id: customer.id,
      service_id: service.id,
      current_offered_price_minor: 10000,
    });
    crm.changeStatus(offer.id, { status: "pitched" });
    crm.changeStatus(offer.id, { status: "ghosted" });
    crm.archive("customer_services", offer.id);
  }
  restrictMCPDatabase(app.database);
  const tools = createMCPTools(app.database);
  t.after(() => tools.close());
  const result = await tools.call("pitchary_list_services", {
    sales_status: "unsold",
    limit: 1,
  });
  assert.equal(result.isError, false);
  assert.equal(result.structuredContent.total, 1);
  assert.equal(result.structuredContent.items[0].id, service.id);
  assert.equal(result.structuredContent.items[0].sales_status, "unsold");
  assert.equal(
    (await tools.call("pitchary_list_services", { sales_status: "bogus" }))
      .isError,
    true,
  );
});
