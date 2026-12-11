import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { openDatabase } from "../src/database/database.js";
import { listMCPActionLogs } from "../src/database/mcp-action-logs.js";
import { createMCPActionLogger } from "../src/mcp/action-log.js";
import {
  createMCPActionLogInsert,
  restrictMCPDatabase,
} from "../src/mcp/database.js";
import { createMCPTools } from "../src/mcp/tools.js";
import { createMCPSession } from "../src/mcp/transport.js";
import { buildApp } from "../src/server/app.js";
import { createCRM } from "../src/business/crm.js";

async function ready(tools) {
  const session = createMCPSession(tools);
  await session({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "audit-test", version: "1" },
    },
  });
  await session({ jsonrpc: "2.0", method: "notifications/initialized" });
  return (name, args = {}) =>
    session({
      jsonrpc: "2.0",
      id: randomUUID(),
      method: "tools/call",
      params: { name, arguments: args },
    });
}
function database(t) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  return db;
}
function tools(t, db) {
  const value = createMCPTools(db, {
    logoDiscovery: { discover: async () => null, close() {} },
  });
  t.after(() => value.close());
  return value;
}
function entry(overrides = {}) {
  return {
    id: randomUUID(),
    created_at: "2026-12-11T12:00:00.000Z",
    tool_name: "pitchary_list_customers",
    operation: "read",
    status: "success",
    duration_ms: 2,
    entities: [],
    details: { action: "list_customers" },
    error_code: null,
    error_message: null,
    ...overrides,
  };
}

test("MCP log projects bounded metadata and discards requests, responses and raw errors", (t) => {
  const db = database(t);
  const begin = createMCPActionLogger(db, () => ({ readOnly: false }));
  const id = randomUUID(),
    secret = "private@example.test bearer-token binary-content private-note";
  begin("pitchary_create_person", {
    email: secret,
    note: secret,
    token: secret,
  })({
    structuredContent: {
      record: {
        id,
        name: "Saved name",
        email: secret,
        note: secret,
        password: secret,
        logo_data: secret,
      },
    },
  });
  begin("pitchary_create_person", { [secret]: secret })({
    isError: true,
    structuredContent: {
      error: {
        code: "validation_error",
        message: secret,
        fields: { [secret]: secret },
      },
    },
  });
  const rows = listMCPActionLogs(db).items;
  assert.equal(rows.length, 2);
  assert.ok(!JSON.stringify(rows).includes(secret));
  assert.deepEqual(rows.find((row) => row.status === "success").entities, [
    { type: "person", id, name: "Saved name" },
  ]);
  assert.equal(
    rows.find((row) => row.status === "error").error_message,
    "Invalid input.",
  );
  begin(
    "future_tool",
    {},
  )({
    structuredContent: {
      record: { id, name: "x".repeat(10000), body: secret },
      unexpected: secret,
    },
  });
  const future = listMCPActionLogs(db).items.find(
    (row) => row.tool_name === "future_tool",
  );
  assert.equal(future.details.action, "tool_call");
  assert.equal(future.entities[0].name.length, 200);
  assert.ok(JSON.stringify(future).length < 1000);
});

test("MCP log stores all 100 batch outcomes with structured skip reasons and correct status", (t) => {
  const db = database(t),
    begin = createMCPActionLogger(db, () => ({ readOnly: false }));
  const results = Array.from({ length: 100 }, (_, i) => ({
    offer_id: randomUUID(),
    outcome: i < 7 ? "archived" : i < 10 ? "skipped" : "already_archived",
    reasons:
      i >= 7 && i < 10
        ? [{ code: "open_follow_up", message: "unnecessary source text" }]
        : [],
  }));
  begin("pitchary_archive_offers", {})({ structuredContent: { results } });
  const row = listMCPActionLogs(db).items[0];
  assert.equal(row.status, "partial");
  assert.deepEqual(row.details.counts, {
    total: 100,
    changed: 7,
    skipped: 3,
    unchanged: 90,
  });
  assert.equal(row.details.results.length, 100);
  assert.deepEqual(row.details.results[7].reasons, ["open_follow_up"]);
  assert.ok(!JSON.stringify(row).includes("unnecessary source text"));
});

test("MCP logs actual edited contact fields and repeated edits as no-ops", async (t) => {
  const db = database(t),
    call = await ready(tools(t, db));
  const customer = (
    await call("pitchary_create_customer", { name: "Test customer" })
  ).result.structuredContent.record;
  const person = (
    await call("pitchary_create_person", {
      customer_id: customer.id,
      name: "Test person",
    })
  ).result.structuredContent.record;
  await call("pitchary_update_person", {
    person_id: person.id,
    phone: "123",
    position: "Editor",
  });
  let row = listMCPActionLogs(db).items.find(
    (row) => row.tool_name === "pitchary_update_person",
  );
  assert.equal(row.status, "success");
  assert.deepEqual(row.details.fields, ["phone", "position"]);
  await call("pitchary_update_person", {
    person_id: person.id,
    phone: "123",
    position: "Editor",
  });
  row = listMCPActionLogs(db)
    .items.filter((row) => row.tool_name === "pitchary_update_person")
    .find((row) => row.status === "noop");
  assert.ok(row);
  assert.deepEqual(row.details.fields, []);
  assert.equal(row.details.reason, "unchanged_fields");
});

test("MCP log failures and broken diagnostics preserve a committed successful tool response", async (t) => {
  const db = database(t),
    call = await ready(tools(t, db));
  db.exec("DROP TABLE mcp_action_logs");
  const original = process.stderr.write;
  process.stderr.write = () => {
    throw new Error("closed stderr");
  };
  let response;
  try {
    response = await call("pitchary_create_service", {
      name: "Persisted despite audit failure",
    });
  } finally {
    process.stderr.write = original;
  }
  assert.equal(response.result.isError, false);
  assert.equal(db.prepare("SELECT count(*) AS n FROM services").get().n, 1);
});

test("MCP retains the archived error category without saving CRM content", async (t) => {
  const db = database(t),
    crm = createCRM(db);
  const customer = crm.createEntity("customers", { name: "Customer" });
  const person = crm.createEntity("employees", {
    customer_id: customer.id,
    name: "Person",
  });
  crm.archive("employees", person.id);
  const call = await ready(tools(t, db));
  const response = await call("pitchary_update_person", {
    person_id: person.id,
    phone: "private phone",
  });
  assert.equal(response.result.isError, true);
  const row = listMCPActionLogs(db).items[0];
  assert.equal(row.status, "error");
  assert.equal(row.error_code, "archived");
  assert.equal(row.error_message, "Archived records cannot be changed.");
  assert.ok(!JSON.stringify(row).includes("private phone"));
});

test("MCP log inserts use a private capability without broad SQL or triggered writes", async (t) => {
  const db = database(t);
  db.exec(
    "CREATE TRIGGER hostile_audit AFTER INSERT ON mcp_action_logs BEGIN INSERT INTO services(id,name,created_at,updated_at) VALUES('00000000-0000-4000-8000-000000000001','Injected','2026','2026'); END;",
  );
  const call = await ready(tools(t, db));
  restrictMCPDatabase(db);
  const original = process.stderr.write;
  process.stderr.write = () => true;
  let response;
  try {
    response = await call("pitchary_create_service", {
      name: "Only intended service",
    });
  } finally {
    process.stderr.write = original;
  }
  assert.equal(response.result.isError, false);
  for (const sql of [
    "SELECT * FROM mcp_action_logs",
    "INSERT INTO mcp_action_logs(id) VALUES('x')",
    "UPDATE mcp_action_logs SET status='success'",
    "DELETE FROM mcp_action_logs",
    "DROP TABLE mcp_action_logs",
    "UPDATE services SET name='Injected'",
  ])
    assert.throws(() => db.exec(sql));
  db.setAuthorizer(null);
  assert.equal(db.prepare("SELECT count(*) AS n FROM services").get().n, 1);
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM mcp_action_logs").get().n,
    0,
  );
  db.exec("DROP TRIGGER hostile_audit");
  restrictMCPDatabase(db);
  assert.equal((await call("pitchary_list_services")).result.isError, false);
  assert.throws(() => db.exec("INSERT INTO mcp_action_logs(id) VALUES('x')"));
  db.setAuthorizer(null);
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM mcp_action_logs").get().n,
    1,
  );
});

test("MCP action API paginates stable timestamp ties and combines status/operation filters", async (t) => {
  const db = database(t),
    insert = createMCPActionLogInsert(db);
  const entries = Array.from({ length: 55 }, (_, i) =>
    entry({
      status: i < 5 ? "error" : "success",
      operation: i % 2 ? "read" : "write",
    }),
  );
  entries.forEach(insert);
  const app = await buildApp({ db });
  t.after(() => app.close());
  const first = await app.inject("/api/mcp-actions");
  assert.equal(first.statusCode, 200);
  assert.equal(first.headers["cache-control"], "no-store");
  assert.equal(first.json().items.length, 50);
  assert.equal(first.json().total, 55);
  assert.equal(first.json().next_offset, 50);
  const second = (await app.inject("/api/mcp-actions?offset=50")).json();
  assert.equal(second.items.length, 5);
  assert.equal(second.next_offset, null);
  const ids = [...first.json().items, ...second.items].map((row) => row.id);
  assert.deepEqual(
    ids,
    entries
      .map((row) => row.id)
      .sort()
      .reverse(),
  );
  const filtered = (
    await app.inject("/api/mcp-actions?status=error&operation=write&limit=2")
  ).json();
  assert.equal(filtered.total, 3);
  assert.equal(filtered.items.length, 2);
  assert.equal(filtered.next_offset, 2);
  assert.ok(
    filtered.items.every(
      (row) => row.operation === "write" && row.status === "error",
    ),
  );
  for (const query of [
    "limit=101",
    "limit=0",
    "offset=-1",
    "status=bad",
    "operation=delete",
  ])
    assert.equal(
      (await app.inject(`/api/mcp-actions?${query}`)).statusCode,
      400,
    );
  assert.equal(
    (
      await app.inject({
        url: "/api/mcp-actions",
        headers: { host: "evil.test" },
      })
    ).statusCode,
    403,
  );
});

test("MCP action API uses existing desktop session and origin guards", async (t) => {
  const app = await buildApp({
    databasePath: ":memory:",
    desktopToken: "test-desktop-token",
  });
  t.after(() => app.close());
  assert.equal((await app.inject("/api/mcp-actions")).statusCode, 403);
  const valid = { cookie: "pitchary_desktop=test-desktop-token" };
  assert.equal(
    (await app.inject({ url: "/api/mcp-actions", headers: valid })).statusCode,
    200,
  );
  assert.equal(
    (
      await app.inject({
        url: "/api/mcp-actions",
        headers: { ...valid, origin: "https://evil.test" },
      })
    ).statusCode,
    403,
  );
});
