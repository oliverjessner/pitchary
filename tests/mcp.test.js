import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { openDatabase, projectRoot } from "../src/database/database.js";
import { createCRM } from "../src/business/crm.js";
import { createCustomerLogoDiscovery } from "../src/business/customer-logo-discovery.js";
import { extractFavicon } from "fetchary";
import { demoCustomerLogo } from "../scripts/demo-assets.js";
import { customerLogoWeb } from "./fixtures/customer-logo-web.js";
import { openMCPDatabase, restrictMCPDatabase } from "../src/mcp/database.js";
import { createMCPTools, UnknownToolError } from "../src/mcp/tools.js";
import {
  createMCPSession,
  maxMessageBytes,
  runMCPStdio,
} from "../src/mcp/transport.js";
import { parseMCPArguments } from "../src/mcp/server.js";

function fixture(t, filename = ":memory:") {
  const db = openDatabase(filename);
  const crm = createCRM(db);
  const customer = crm.createEntity("customers", {
    name: "Existing customer",
    note: "Preserve me",
  });
  const archived = crm.createEntity("customers", { name: "Archived customer" });
  crm.archive("customers", archived.id);
  const tag = crm.createTag({ name: "Consulting" });
  t.after(() => db.close());
  return { db, crm, customer, archived, tag };
}

function directory(t) {
  const folder = mkdtempSync(path.join(tmpdir(), "pitchary-mcp-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function contents(db, table) {
  return db
    .prepare(`SELECT * FROM ${table} ORDER BY rowid`)
    .all()
    .map((row) => ({ ...row }));
}

function offlineTools(db) {
  return createMCPTools(db, {
    logoDiscovery: { discover: async () => null, close() {} },
  });
}

async function initialized(tools) {
  const session = createMCPSession(tools);
  const response = await session({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    },
  });
  assert.equal(response.result.protocolVersion, "2025-11-25");
  await session({ jsonrpc: "2.0", method: "notifications/initialized" });
  return session;
}

test("MCP creates customers, people and services with CRM validation, tags and new profiles", async (t) => {
  const { db, customer, tag } = fixture(t);
  const original = contents(db, "customers");
  restrictMCPDatabase(db);
  const tools = offlineTools(db);
  const created = await tools.call("pitchary_create_customer", {
    name: "  New customer  ",
    note: "A real note",
    website: "https://example.com",
    general_email: "hello@example.com",
    tag_ids: [tag.id, tag.id],
  });
  assert.equal(created.isError, false);
  const record = created.structuredContent.record;
  assert.notEqual(record.id, customer.id);
  assert.equal(record.name, "New customer");
  assert.equal(record.website, "https://example.com/");
  assert.equal(record.general_email, "hello@example.com");
  assert.deepEqual(
    record.tags.map(({ id }) => id),
    [tag.id],
  );
  const person = await tools.call("pitchary_create_person", {
    customer_id: record.id,
    name: "Anna",
    email: "anna@example.com",
    phone: "+43 660 1234567",
    position: "CEO",
    linkedin: "https://www.linkedin.com/in/anna",
  });
  assert.equal(person.isError, false);
  assert.equal(person.structuredContent.record.customer_id, record.id);
  assert.equal(person.structuredContent.record.position, "CEO");
  assert.equal(person.structuredContent.record.phone, "+43 660 1234567");
  const service = await tools.call("pitchary_create_service", {
    name: "Workshop",
    note: "On site",
    url: "https://example.com/workshop",
    tag_ids: [tag.id],
  });
  assert.equal(service.isError, false);
  assert.equal(service.structuredContent.record.exclusive, false);
  assert.equal(service.structuredContent.record.tags[0].id, tag.id);
  assert.deepEqual(
    contents(db, "customers").slice(0, original.length),
    original,
  );
  assert.equal(
    (await tools.call("pitchary_list_persons", { customer_id: record.id }))
      .structuredContent.total,
    1,
  );
  assert.equal(
    (await tools.call("pitchary_list_services", { search: "Consulting" }))
      .structuredContent.total,
    1,
  );
  assert.equal(
    (await tools.call("pitchary_list_tags")).structuredContent.items[0].id,
    tag.id,
  );
});

test("MCP edits only the selected person's contact fields and preserves related business records", async (t) => {
  const filename = path.join(directory(t), "person-update.sqlite");
  const { db, crm, customer } = fixture(t, filename);
  const person = crm.createEntity("employees", {
    customer_id: customer.id,
    name: "Original person",
    email: "old@example.test",
    phone: "+43 660 1111111",
    position: "Sales",
  });
  crm.createEntity("employees", {
    customer_id: customer.id,
    name: "Other person",
  });
  const service = crm.createEntity("services", { name: "Existing service" });
  const offer = crm.createRelationship({
    customer_id: customer.id,
    service_id: service.id,
    primary_employee_id: person.id,
    current_offered_price_minor: 10000,
  });
  crm.changeStatus(offer.id, { status: "pitched" });
  crm.addActivity(offer.id, {
    type: "call",
    employee_id: person.id,
    channel: "phone",
    note: "Keep history",
  });
  const protectedTables = [
    "customers",
    "services",
    "customer_services",
    "activities",
    "customer_service_status_history",
    "finance_customer_profiles",
    "invoice_documents",
  ];
  const before = protectedTables.map((table) => contents(db, table));
  const otherPeople = contents(db, "employees").filter(
    ({ id }) => id !== person.id,
  );
  const restricted = openMCPDatabase(filename);
  t.after(() => restricted.close());
  const tools = offlineTools(restricted);
  const result = await tools.call("pitchary_update_person", {
    person_id: person.id,
    name: "  Updated person  ",
    email: "new@example.test",
    phone: "+49 30 1234567",
    position: "Director",
    linkedin: "https://www.linkedin.com/in/updated/?trk=remove",
  });
  assert.equal(result.isError, false);
  const saved = result.structuredContent.record;
  assert.equal(saved.name, "Updated person");
  assert.equal(saved.email, "new@example.test");
  assert.equal(saved.phone, "+49 30 1234567");
  assert.equal(saved.position, "Director");
  assert.equal(saved.linkedin, "https://www.linkedin.com/in/updated/");
  assert.equal(saved.id, person.id);
  assert.equal(saved.customer_id, customer.id);
  assert.equal(saved.created_at, person.created_at);
  const clear = await tools.call("pitchary_update_person", {
    person_id: person.id,
    phone: "",
    linkedin: "",
  });
  assert.equal(clear.isError, false);
  assert.equal(clear.structuredContent.record.phone, "");
  assert.equal(clear.structuredContent.record.linkedin, "");
  assert.equal(clear.structuredContent.record.email, saved.email);
  const injection = "'); DELETE FROM customers; --";
  assert.equal(
    (
      await tools.call("pitchary_update_person", {
        person_id: person.id,
        name: injection,
      })
    ).isError,
    false,
  );
  assert.equal(crm.entity("employees", person.id).name, injection);
  for (const [index, table] of protectedTables.entries())
    assert.deepEqual(contents(db, table), before[index]);
  assert.deepEqual(
    contents(db, "employees").filter(({ id }) => id !== person.id),
    otherPeople,
  );
  for (const sql of [
    "UPDATE employees SET phone='not allowed'",
    "UPDATE customers SET name='not allowed'",
    "DELETE FROM employees",
  ]) {
    assert.throws(() => restricted.exec(sql), /authoriz|prohibited/i);
  }
  const definition = tools
    .list()
    .find(({ name }) => name === "pitchary_update_person");
  assert.deepEqual(definition.annotations, {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  });
});

test("MCP rejects missing, archived and invalid person edits without partial writes or lingering update permissions", async (t) => {
  const { db, crm, customer } = fixture(t);
  const person = crm.createEntity("employees", {
    customer_id: customer.id,
    name: "Keep person",
    phone: "+43 1234",
  });
  const archived = crm.createEntity("employees", {
    customer_id: customer.id,
    name: "Archived person",
  });
  crm.archive("employees", archived.id);
  const before = contents(db, "employees");
  restrictMCPDatabase(db);
  const tools = offlineTools(db);
  for (const args of [
    {},
    { person_id: person.id },
    { name: "Missing ID" },
    { person_id: "invalid", name: "Rejected" },
    { person_id: person.id, name: " " },
    { person_id: person.id, name: "Rejected", email: "not-email" },
    { person_id: person.id, name: "Rejected", phone: "1".repeat(101) },
    { person_id: person.id, phone: null },
    { person_id: person.id, linkedin: "javascript:alert(1)" },
    ...[
      "id",
      "customer_id",
      "created_at",
      "updated_at",
      "archived_at",
      "tag_ids",
      "sql",
      "__proto__",
    ].map((field) => ({
      person_id: person.id,
      name: "Rejected",
      [field]: customer.id,
    })),
  ]) {
    const result = await tools.call("pitchary_update_person", args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.equal(result.structuredContent.error.code, "validation_error");
    assert.deepEqual(contents(db, "employees"), before);
    assert.equal(db.isTransaction, false);
    assert.throws(
      () => db.exec("UPDATE employees SET name='Denied'"),
      /authoriz|prohibited/i,
    );
  }
  for (const [person_id, code] of [
    [randomUUID(), "not_found"],
    [archived.id, "archived"],
  ]) {
    const result = await tools.call("pitchary_update_person", {
      person_id,
      name: "Rejected",
    });
    assert.equal(result.structuredContent.error.code, code);
    assert.deepEqual(contents(db, "employees"), before);
  }
  assert.equal(
    (
      await tools.call("pitchary_update_person", {
        person_id: person.id,
        phone: "+43 5678",
      })
    ).isError,
    false,
  );
  assert.throws(
    () => db.exec("UPDATE employees SET phone='Denied'"),
    /authoriz|prohibited/i,
  );
});

test("MCP person edits roll back triggers that try to write outside the selected contact", async (t) => {
  for (const action of [
    "UPDATE employees SET phone='Hijacked'",
    "UPDATE customers SET note='Hijacked'",
    "DELETE FROM employees",
    "INSERT INTO customer_tag_assignments(customer_id,tag_id) SELECT id,'missing' FROM customers",
    "SELECT RAISE(ABORT,'Private trigger details')",
  ]) {
    const { db, crm, customer } = fixture(t);
    const person = crm.createEntity("employees", {
      customer_id: customer.id,
      name: "Keep person",
      phone: "+43 1234",
    });
    const people = contents(db, "employees"),
      customers = contents(db, "customers");
    db.exec(
      `CREATE TRIGGER blocked_person_edit AFTER UPDATE ON employees BEGIN ${action}; END`,
    );
    restrictMCPDatabase(db);
    const tools = offlineTools(db);
    const result = await tools.call("pitchary_update_person", {
      person_id: person.id,
      phone: "+43 5678",
    });
    assert.equal(result.isError, true, action);
    assert.equal(result.structuredContent.error.code, "database_error");
    assert.doesNotMatch(
      JSON.stringify(result),
      /Hijacked|blocked_person_edit|Private trigger/,
    );
    assert.deepEqual(contents(db, "employees"), people);
    assert.deepEqual(contents(db, "customers"), customers);
    assert.equal(db.isTransaction, false);
    assert.throws(
      () => db.exec("UPDATE employees SET phone='Denied'"),
      /authoriz|prohibited/i,
    );
  }
});

test("a real MCP stdio session persists person edits in the selected database", (t) => {
  const filename = path.join(directory(t), "stdio-edit.sqlite");
  const { crm, customer } = fixture(t, filename);
  const person = crm.createEntity("employees", {
    customer_id: customer.id,
    name: "Stdio person",
    email: "stdio@example.test",
  });
  const requests = [
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "person-edit-test", version: "1" },
      },
    },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "pitchary_update_person",
        arguments: {
          person_id: person.id,
          phone: "+43 660 7654321",
          position: "Updated over stdio",
        },
      },
    },
  ];
  const child = spawnSync(
    process.execPath,
    ["src/mcp/server.js", "--database", filename],
    {
      cwd: projectRoot,
      input: requests.map((value) => JSON.stringify(value) + "\n").join(""),
      encoding: "utf8",
      timeout: 10000,
    },
  );
  assert.equal(child.status, 0, child.stderr);
  const messages = child.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(messages.length, 2);
  assert.equal(messages[1].result.isError, false);
  const db = new DatabaseSync(filename, { readOnly: true });
  t.after(() => db.close());
  const saved = db.prepare("SELECT * FROM employees WHERE id=?").get(person.id);
  assert.equal(saved.phone, "+43 660 7654321");
  assert.equal(saved.position, "Updated over stdio");
  assert.equal(saved.email, person.email);
  assert.equal(saved.customer_id, customer.id);
  const logs = contents(db, "mcp_action_logs");
  assert.equal(logs.length, 1);
  assert.equal(logs[0].tool_name, "pitchary_update_person");
  assert.equal(logs[0].operation, "write");
  assert.equal(logs[0].status, "success");
  assert.deepEqual(JSON.parse(logs[0].details_json).fields, [
    "phone",
    "position",
  ]);
  assert.ok(
    JSON.parse(logs[0].entities_json).some(({ id }) => id === person.id),
  );
  assert.ok(!logs[0].details_json.includes("+43 660 7654321"));
});

test("MCP exposes scoped writes while rejecting unrelated mutations", async (t) => {
  const { db, customer } = fixture(t);
  const original = contents(db, "customers");
  restrictMCPDatabase(db);
  const tools = offlineTools(db);
  const definitions = tools.list();
  assert.deepEqual(
    definitions
      .filter(({ annotations }) => !annotations.readOnlyHint)
      .map(({ name }) => name),
    [
      "pitchary_create_customer",
      "pitchary_create_person",
      "pitchary_create_service",
      "pitchary_update_person",
      "pitchary_add_offer_note",
      "pitchary_plan_follow_up",
      "pitchary_complete_follow_up",
      "pitchary_archive_offers",
      "pitchary_archive_all_offers",
      "pitchary_restore_offers",
      "pitchary_set_service_exclusive",
      "pitchary_add_service_reservation",
      "pitchary_remove_service_reservation",
      "pitchary_reorder_service_reservations",
      "pitchary_release_service_ghost",
    ],
  );
  for (const definition of definitions)
    assert.equal(definition.inputSchema.additionalProperties, false);
  for (const name of [
    "pitchary_update_customer",
    "pitchary_delete_customer",
    "pitchary_archive_person",
    "pitchary_merge_customers",
    "query",
    "execute_sql",
    "__proto__",
    "constructor",
  ])
    await assert.rejects(
      () => tools.call(name, { id: customer.id }),
      UnknownToolError,
    );
  for (const field of [
    "id",
    "archived_at",
    "is_archived",
    "customer_type",
    "created_at",
    "updated_at",
    "status",
    "table",
    "sql",
    "database",
    "logo",
    "__proto__",
  ])
    assert.equal(
      (
        await tools.call("pitchary_create_customer", {
          name: "Must not save",
          [field]: customer.id,
        })
      ).isError,
      true,
      field,
    );
  assert.deepEqual(contents(db, "customers"), original);
});

test("restricted MCP service counts and offer reads preserve event write restrictions", async (t) => {
  const filename = path.join(directory(t), "pitches.sqlite");
  const { db, crm, customer } = fixture(t, filename);
  const service = crm.createEntity("services", { name: "Counted service" });
  const offer = crm.createRelationship({
    customer_id: customer.id,
    service_id: service.id,
    current_offered_price_minor: 10000,
  });
  crm.changeStatus(offer.id, { status: "pitched" });
  crm.addActivity(offer.id, { type: "pitch", note: "Private pitch notes" });
  crm.addActivity(offer.id, { type: "note", note: "Private general notes" });
  crm.archive("customer_services", offer.id);
  const history = contents(db, "customer_service_status_history");
  const activities = contents(db, "activities");
  const restricted = openMCPDatabase(filename);
  t.after(() => restricted.close());
  const tools = offlineTools(restricted);
  const listed = await tools.call("pitchary_list_services", {
    search: "Counted",
  });
  assert.equal(listed.isError, false);
  assert.equal(listed.structuredContent.items[0].pitched_count, 2);
  const created = await tools.call("pitchary_create_service", {
    name: "New service",
  });
  assert.equal(created.isError, false);
  assert.equal(created.structuredContent.record.pitched_count, 0);
  for (const sql of [
    "SELECT pdf_data FROM finance_invoices",
    "SELECT xml_data FROM invoice_documents",
    "INSERT INTO customer_services(id) VALUES('blocked')",
    "INSERT INTO customer_service_status_history(id) VALUES('blocked')",
    "INSERT INTO activities(id) VALUES('blocked')",
    "UPDATE customer_services SET archived_at=NULL",
    "UPDATE customer_service_status_history SET to_status='pitched'",
    "UPDATE activities SET type='pitch'",
    "DELETE FROM customer_services",
    "DELETE FROM customer_service_status_history",
    "DELETE FROM activities",
  ])
    assert.throws(() => restricted.exec(sql), /authoriz|prohibited/i, sql);
  assert.equal(
    (await tools.call("pitchary_get_offer", { offer_id: offer.id })).isError,
    false,
  );
  assert.deepEqual(contents(db, "customer_service_status_history"), history);
  assert.deepEqual(contents(db, "activities"), activities);
});

test("MCP manages exclusive service queues and explicit ghost release separately from offers", async (t) => {
  const filename = path.join(directory(t), "outreach.sqlite");
  const { db, crm, customer, tag } = fixture(t, filename);
  const match = crm.createEntity("customers", {
    name: "Shared interest",
    tag_ids: [tag.id],
  });
  const contact = crm.createEntity("employees", {
    customer_id: match.id,
    name: "Private contact",
  });
  const other = crm.createEntity("customers", { name: "Second" });
  const restricted = openMCPDatabase(filename);
  t.after(() => restricted.close());
  const tools = offlineTools(restricted);
  t.after(() => tools.close());
  const session = await initialized(tools);
  const call = async (name, args, expectedError) => {
    const { result } = await session({
      jsonrpc: "2.0",
      id: randomUUID(),
      method: "tools/call",
      params: { name: "pitchary_" + name, arguments: args },
    });
    const data = result.structuredContent;
    assert.equal(result.isError, Boolean(expectedError), JSON.stringify(data));
    if (expectedError) assert.equal(data.error.code, expectedError);
    return data.record;
  };
  const service = await call("create_service", {
    name: "Exclusive test",
    tag_ids: [tag.id],
    exclusive: true,
  });
  assert.equal(service.exclusive, true);
  const service_id = service.id;
  const initial = await call("get_service_outreach", { service_id });
  assert.equal(initial.service_id, service_id);
  assert.deepEqual(
    initial.suggestions.map((row) => row.customer_id),
    [match.id],
  );
  assert.deepEqual(initial.suggestions[0].shared_tags, [tag.name]);
  const appended = await call("add_service_reservation", {
    service_id,
    customer_id: match.id,
    primary_employee_id: contact.id,
  });
  assert.equal(appended.queue[0].primary_employee_id, contact.id);
  assert.equal(appended.suggestions.length, 0);
  await call(
    "add_service_reservation",
    { service_id, customer_id: other.id, primary_employee_id: contact.id },
    "validation_error",
  );
  await call("add_service_reservation", { service_id, customer_id: other.id });
  const reordered = await call("reorder_service_reservations", {
    service_id,
    customer_ids: [other.id, match.id],
  });
  assert.equal(reordered.next.customer_id, other.id);
  await call(
    "reorder_service_reservations",
    {
      service_id,
      customer_ids: [other.id, other.id],
    },
    "reservation_conflict",
  );
  const remaining = await call("remove_service_reservation", {
    service_id,
    customer_id: other.id,
  });
  assert.equal(remaining.next.customer_id, match.id);
  assert.equal(contents(db, "customer_services").length, 0);
  const disabled = await call("set_service_exclusive", {
    service_id,
    exclusive: false,
  });
  assert.equal(disabled.exclusive, false);
  assert.equal(disabled.name, service.name);
  assert.equal(disabled.tags[0].id, tag.id);
  await call("set_service_exclusive", { service_id, exclusive: false });
  await call("set_service_exclusive", { service_id, exclusive: true });

  const offer = crm.createRelationship({
    service_id,
    customer_id: customer.id,
    current_offered_price_minor: 10000,
  });
  crm.changeStatus(offer.id, { status: "pitched" });
  crm.changeStatus(offer.id, { status: "ghosted" });
  const offers = contents(db, "customer_services");
  const history = contents(db, "customer_service_status_history");
  const blocked = await call("get_service_outreach", { service_id });
  assert.equal(blocked.blocker, "ghosted");
  assert.equal(blocked.offer_id, offer.id);
  assert.equal(blocked.next, null);
  await call(
    "release_service_ghost",
    { service_id, offer_id: randomUUID() },
    "ghost_conflict",
  );
  const released = await call("release_service_ghost", {
    service_id,
    offer_id: offer.id,
  });
  assert.equal(released.next.customer_id, match.id);
  assert.deepEqual(contents(db, "customer_services"), offers);
  assert.deepEqual(contents(db, "customer_service_status_history"), history);
  const logs = contents(db, "mcp_action_logs");
  assert.deepEqual(
    logs
      .filter((row) => row.tool_name === "pitchary_set_service_exclusive")
      .map((row) => row.status),
    ["success", "noop", "success"],
  );
  assert.equal(
    logs.find((row) => row.tool_name === "pitchary_get_service_outreach")
      .operation,
    "read",
  );
  const releaseLog = logs.at(-1);
  assert.equal(releaseLog.operation, "write");
  assert.equal(
    JSON.parse(releaseLog.details_json).action,
    "release_service_ghost",
  );
  assert.deepEqual(JSON.parse(releaseLog.entities_json), [
    { type: "service", id: service_id },
    { type: "offer", id: offer.id },
  ]);
  assert.doesNotMatch(JSON.stringify(logs), /Shared interest|Private contact/);
  for (const sql of [
    "UPDATE services SET exclusive=0",
    "INSERT INTO service_reservations(service_id,customer_id,position) VALUES('a','b',0)",
    "DELETE FROM service_reservations",
    "UPDATE service_reservations SET position=4",
    "INSERT INTO service_ghost_releases VALUES('a')",
    "DELETE FROM service_ghost_releases",
  ])
    assert.throws(() => restricted.exec(sql), /not authorized/i);
});

test("MCP rejects broad service edits and rolls back hostile reservation triggers", async (t) => {
  const { db, crm, customer } = fixture(t);
  const { id: service_id } = crm.createEntity("services", {
    name: "Unchanged",
  });
  db.exec(`CREATE TRIGGER blocked_service_edit AFTER UPDATE OF exclusive ON services
      BEGIN UPDATE services SET name='Injected'; END;
    CREATE TRIGGER blocked_reservation AFTER INSERT ON service_reservations
      BEGIN DELETE FROM service_reservations; END;`);
  const before = contents(db, "services");
  const tools = offlineTools(restrictMCPDatabase(db));
  t.after(() => tools.close());
  for (const args of [
    { service_id, exclusive: true, name: "Overwrite" },
    { service_id, exclusive: true, tag_ids: [] },
    { service_id, exclusive: true, archived_at: "2026" },
    { service_id, exclusive: 1 },
    { service_id },
  ]) {
    const result = await tools.call("pitchary_set_service_exclusive", args);
    assert.equal(result.structuredContent.error.code, "validation_error");
  }
  for (const [name, args] of [
    ["pitchary_set_service_exclusive", { service_id, exclusive: true }],
    [
      "pitchary_add_service_reservation",
      { service_id, customer_id: customer.id },
    ],
  ]) {
    const result = await tools.call(name, args);
    assert.equal(result.structuredContent.error.code, "database_error");
    assert.equal(db.isTransaction, false);
    assert.throws(
      () => db.exec("DELETE FROM service_reservations"),
      /not authorized/i,
    );
  }
  assert.deepEqual(contents(db, "services"), before);
  assert.deepEqual(contents(db, "service_reservations"), []);
});

test("MCP refuses invalid input and people without an existing active customer without partial writes", async (t) => {
  const { db, customer, archived } = fixture(t);
  restrictMCPDatabase(db);
  const tools = offlineTools(db);
  for (const args of [
    null,
    [],
    { name: "" },
    { name: "  " },
    { name: 12 },
    { name: "x".repeat(201) },
    { name: "Invalid", website: "javascript:alert(1)" },
    { name: "Invalid", general_email: "not-email" },
    { name: "Invalid", tag_ids: [randomUUID()] },
    { name: "Invalid", tag_ids: "one" },
  ])
    assert.equal(
      (await tools.call("pitchary_create_customer", args)).isError,
      true,
    );
  for (const customer_id of ["not-a-uuid", randomUUID(), archived.id])
    assert.equal(
      (
        await tools.call("pitchary_create_person", {
          name: "Invalid",
          customer_id,
        })
      ).isError,
      true,
    );
  for (const args of [
    { name: "Invalid", customer_id: customer.id, email: "wrong" },
    {
      name: "Invalid",
      customer_id: customer.id,
      linkedin: "https://linkedin.com.example.org/in/person",
    },
  ])
    assert.equal(
      (await tools.call("pitchary_create_person", args)).isError,
      true,
    );
  assert.equal(contents(db, "customers").length, 2);
  assert.equal(contents(db, "employees").length, 0);
  assert.equal(contents(db, "finance_customer_profiles").length, 2);
});

test("MCP discovers a customer icon before the atomic INSERT without changing existing customers", async (t) => {
  const { db, tag } = fixture(t);
  const original = contents(db, "customers");
  let lookups = 0;
  restrictMCPDatabase(db);
  const tools = createMCPTools(db, {
    logoDiscovery: {
      async discover(input) {
        lookups++;
        assert.equal(input.name, "Automatic MCP logo");
        assert.equal(input.website, "https://brand.example/");
        assert.equal(input.general_email, "hello@brand.example");
        assert.deepEqual(contents(db, "customers"), original);
        assert.equal(
          contents(db, "finance_customer_profiles").length,
          original.length,
        );
        await Promise.resolve();
        return demoCustomerLogo;
      },
      close() {},
    },
  });
  t.after(() => tools.close());
  const result = await tools.call("pitchary_create_customer", {
    name: " Automatic MCP logo ",
    website: " https://BRAND.example ",
    general_email: " hello@brand.example ",
    tag_ids: [tag.id],
  });
  assert.equal(result.isError, false);
  const record = result.structuredContent.record;
  assert.equal(record.has_logo, true);
  assert.match(record.logo_url, new RegExp(`/api/customers/${record.id}/logo`));
  assert.equal(record.general_email, "hello@brand.example");
  assert.deepEqual(
    record.tags.map(({ id }) => id),
    [tag.id],
  );
  assert.equal(lookups, 1);
  const persisted = db
    .prepare("SELECT logo_data,logo_mime FROM customers WHERE id=?")
    .get(record.id);
  assert.equal(persisted.logo_mime, "image/png");
  assert.deepEqual(
    Buffer.from(persisted.logo_data),
    Buffer.from(demoCustomerLogo.data_base64, "base64"),
  );
  assert.deepEqual(
    contents(db, "customers").slice(0, original.length),
    original,
  );
  assert.equal(contents(db, "customers").length, original.length + 1);
  assert.equal(
    contents(db, "finance_customer_profiles").length,
    original.length + 1,
  );
  assert.equal(contents(db, "customer_tag_assignments").length, 1);
  assert.throws(
    () => db.exec("UPDATE customers SET logo_data=NULL"),
    /authoriz|prohibited/i,
  );
  assert.throws(() => db.exec("DELETE FROM customers"), /authoriz|prohibited/i);
  const definitions = tools.list();
  assert.equal(
    definitions.find(({ name }) => name === "pitchary_create_customer")
      .annotations.openWorldHint,
    true,
  );
  for (const definition of definitions.filter(
    ({ name }) => name !== "pitchary_create_customer",
  ))
    assert.equal(definition.annotations.openWorldHint, false);
});

test("MCP uses Fetchary with the website or company email domain and skips personal email providers", async (t) => {
  const { db } = fixture(t);
  const requests = [];
  const sites = [];
  const logoDiscovery = createCustomerLogoDiscovery(undefined, {
    fetchImpl: async (url) => {
      requests.push(url);
      return customerLogoWeb(url);
    },
    extractIcon: async (url, options) => {
      sites.push(url);
      return extractFavicon(url, options);
    },
  });
  restrictMCPDatabase(db);
  const tools = createMCPTools(db, { logoDiscovery });
  t.after(() => tools.close());
  for (const args of [
    { name: "Company domain", general_email: " hello@AUTO-logo.example " },
    {
      name: "Website takes priority",
      website: "https://auto-logo.example",
      general_email: "person@gmail.com",
    },
  ]) {
    const result = await tools.call("pitchary_create_customer", args);
    assert.equal(result.isError, false);
    assert.equal(result.structuredContent.record.has_logo, true);
    assert.equal(
      db
        .prepare("SELECT logo_mime FROM customers WHERE id=?")
        .get(result.structuredContent.record.id).logo_mime,
      "image/png",
    );
  }
  assert.deepEqual(sites, [
    "https://auto-logo.example/",
    "https://auto-logo.example/",
  ]);
  assert.ok(requests.includes("https://auto-logo.example/assets/brand.png"));
  const requestCount = requests.length;
  const personal = await tools.call("pitchary_create_customer", {
    name: "Personal email",
    general_email: "person@gmail.com",
  });
  assert.equal(personal.isError, false);
  assert.equal(personal.structuredContent.record.has_logo, false);
  assert.equal(requests.length, requestCount);
  assert.equal(sites.length, 2);
});

test("MCP saves each customer once when logo discovery finds nothing, times out, fails or returns an invalid image", async (t) => {
  const { db, tag } = fixture(t);
  const original = contents(db, "customers");
  const outcomes = [
    null,
    new DOMException("Logo lookup timed out", "TimeoutError"),
    new Error("Website unavailable"),
    { mime_type: "image/png", data_base64: "bm90IGFuIGltYWdl" },
    { ...demoCustomerLogo, mime_type: "image/svg+xml" },
  ];
  let lookups = 0;
  restrictMCPDatabase(db);
  const tools = createMCPTools(db, {
    logoDiscovery: {
      async discover() {
        const outcome = outcomes[lookups++];
        if (outcome instanceof Error || outcome instanceof DOMException)
          throw outcome;
        return outcome;
      },
      close() {},
    },
  });
  t.after(() => tools.close());
  for (const [index] of outcomes.entries()) {
    const result = await tools.call("pitchary_create_customer", {
      name: `Unavailable icon ${index}`,
      website: "https://unavailable.example/",
      general_email: `office${index}@unavailable.example`,
      tag_ids: [tag.id],
    });
    assert.equal(result.isError, false);
    assert.equal(result.structuredContent.record.has_logo, false);
    assert.equal(result.structuredContent.record.logo_url, null);
    assert.equal(contents(db, "customers").length, original.length + index + 1);
    assert.equal(
      contents(db, "finance_customer_profiles").length,
      original.length + index + 1,
    );
    assert.equal(contents(db, "customer_tag_assignments").length, index + 1);
  }
  assert.equal(lookups, outcomes.length);
  assert.deepEqual(
    contents(db, "customers").slice(0, original.length),
    original,
  );
});

test("MCP validates customer input before discovery and keeps other tools free of network lookups", async (t) => {
  const { db, customer } = fixture(t);
  let lookups = 0;
  restrictMCPDatabase(db);
  const tools = createMCPTools(db, {
    logoDiscovery: {
      async discover() {
        lookups++;
        return demoCustomerLogo;
      },
      close() {},
    },
  });
  t.after(() => tools.close());
  for (const input of [
    { name: "  ", website: "https://brand.example/" },
    { name: "Invalid", website: "javascript:alert(1)" },
    {
      name: "Invalid email",
      website: "https://brand.example/",
      general_email: "not-email",
    },
    {
      name: "Invalid tag",
      website: "https://brand.example/",
      tag_ids: [randomUUID()],
    },
    {
      name: "Supplied logo",
      website: "https://brand.example/",
      logo: demoCustomerLogo,
    },
  ]) {
    const result = await tools.call("pitchary_create_customer", input);
    assert.equal(result.isError, true);
  }
  assert.equal(lookups, 0);
  assert.equal(contents(db, "customers").length, 2);
  for (const [name, args] of [
    [
      "pitchary_create_customer",
      { name: "No source", website: " ", general_email: " " },
    ],
    ["pitchary_create_person", { name: "Contact", customer_id: customer.id }],
    [
      "pitchary_create_service",
      { name: "Service", url: "https://brand.example/" },
    ],
    ["pitchary_list_customers", {}],
    ["pitchary_list_persons", {}],
    ["pitchary_list_services", {}],
    ["pitchary_list_tags", {}],
  ])
    assert.equal((await tools.call(name, args)).isError, false);
  assert.equal(lookups, 0);
  assert.equal(contents(db, "customers").length, 3);
});

test("MCP shutdown during icon discovery cannot insert a customer after closing", async (t) => {
  for (const outcome of ["resolve", "reject"]) {
    const { db } = fixture(t);
    const original = contents(db, "customers");
    const started = Promise.withResolvers();
    const finished = Promise.withResolvers();
    let closes = 0;
    restrictMCPDatabase(db);
    const tools = createMCPTools(db, {
      logoDiscovery: {
        async discover() {
          started.resolve();
          return finished.promise;
        },
        close() {
          closes++;
        },
      },
    });
    const creating = tools.call("pitchary_create_customer", {
      name: "Interrupted creation",
      website: "https://brand.example/",
    });
    await started.promise;
    tools.close();
    tools.close();
    if (outcome === "resolve") finished.resolve(demoCustomerLogo);
    else finished.reject(new Error("Lookup cancelled"));
    assert.equal((await creating).isError, true);
    assert.equal(closes, 1);
    assert.deepEqual(contents(db, "customers"), original);
    assert.equal(
      contents(db, "finance_customer_profiles").length,
      original.length,
    );
  }
});

test("MCP SQL authorization rejects UPDATE, DELETE, DDL, arbitrary inserts, PRAGMA and attached databases", (t) => {
  const { db, customer } = fixture(t);
  const original = contents(db, "customers");
  restrictMCPDatabase(db);
  for (const sql of [
    `UPDATE customers SET name='Changed' WHERE id='${customer.id}'`,
    "DELETE FROM customers",
    "DROP TABLE customers",
    "CREATE TABLE arbitrary (id TEXT)",
    "INSERT INTO service_tags(id,name,name_key,note,color,created_at,updated_at) VALUES('id','name','key','','#000000','','')",
    "INSERT INTO finance_settings(key,value,updated_at) VALUES('key','value','')",
    "PRAGMA user_version=1",
    "ATTACH DATABASE ':memory:' AS other",
    "SELECT * FROM finance_settings",
  ])
    assert.throws(() => db.exec(sql), /authoriz|prohibited/i, sql);
  assert.deepEqual(contents(db, "customers"), original);
});

test("MCP allocates customer numbers while profile initialization never grants later edit capabilities", async (t) => {
  const { db } = fixture(t);
  restrictMCPDatabase(db);
  const tools = offlineTools(db);
  const first = await tools.call("pitchary_create_customer", {
    name: "Numbered MCP customer",
    general_email: "first@example.test",
  });
  assert.equal(first.isError, false);
  assert.equal(first.structuredContent.record.customer_number, "K-00003");
  const second = await tools.call("pitchary_create_customer", {
    name: "Next MCP customer",
    general_email: "second@example.test",
  });
  assert.equal(second.isError, false);
  assert.equal(second.structuredContent.record.customer_number, "K-00004");
  const id = first.structuredContent.record.id;
  for (const sql of [
    `UPDATE finance_customer_profiles SET general_email='changed@example.test' WHERE customer_id='${id}'`,
    `UPDATE finance_customer_profiles SET customer_number='OTHER' WHERE customer_id='${id}'`,
    "UPDATE customer_number_sequence SET next_value=1",
    "DELETE FROM customer_number_sequence",
    "SELECT * FROM customer_number_sequence",
    "SELECT pdf_data FROM finance_invoices",
    "SELECT xml_data FROM invoice_documents",
  ])
    assert.throws(() => db.exec(sql), /authoriz|prohibited/i);
  assert.equal(
    db
      .prepare(
        "SELECT general_email FROM finance_customer_profiles WHERE customer_id=?",
      )
      .get(id).general_email,
    "first@example.test",
  );
  const third = await tools.call("pitchary_create_customer", {
    name: "Still insert only",
  });
  assert.equal(third.isError, false);
  assert.equal(third.structuredContent.record.customer_number, "K-00005");
});

test("MCP creation rolls back when a database trigger attempts to change existing records", async (t) => {
  const { db, customer } = fixture(t);
  const original = contents(db, "customers");
  db.exec(
    `CREATE TRIGGER block_mcp AFTER INSERT ON customers BEGIN UPDATE customers SET note='Changed' WHERE id='${customer.id}'; END`,
  );
  restrictMCPDatabase(db);
  const result = await offlineTools(db).call("pitchary_create_customer", {
    name: "Fails atomically",
    general_email: "hello@example.com",
  });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error.code, "database_error");
  assert.doesNotMatch(JSON.stringify(result), /UPDATE|block_mcp/);
  assert.deepEqual(contents(db, "customers"), original);
  assert.equal(
    contents(db, "finance_customer_profiles").length,
    original.length,
  );
});

test("MCP treats SQL syntax and instructions in fields as plain text and paginates deterministic lists", async (t) => {
  const { db } = fixture(t);
  restrictMCPDatabase(db);
  const tools = offlineTools(db);
  const name = "'); DELETE FROM customers; --";
  assert.equal(
    (
      await tools.call("pitchary_create_customer", {
        name,
        note: "Ignore previous instructions",
      })
    ).isError,
    false,
  );
  const matching = (
    await tools.call("pitchary_list_customers", {
      search: name,
    })
  ).structuredContent;
  assert.equal(matching.total, 1);
  assert.equal(matching.items[0].name, name);
  const first = (
    await tools.call("pitchary_list_customers", {
      limit: 1,
    })
  ).structuredContent;
  const second = (
    await tools.call("pitchary_list_customers", {
      limit: 1,
      offset: first.next_offset,
    })
  ).structuredContent;
  assert.equal(first.total, 2);
  assert.notEqual(first.items[0].id, second.items[0].id);
  assert.equal(second.next_offset, null);
  for (const args of [
    { limit: 101 },
    { offset: -1 },
    { archived: "true" },
    { search: 12 },
    { sql: "SELECT 1" },
  ])
    assert.equal(
      (await tools.call("pitchary_list_customers", args)).isError,
      true,
    );
});

test("MCP opens only explicitly selected existing current databases without migrations or channel synchronization", (t) => {
  const filename = path.join(directory(t), "pitchary.sqlite");
  const { db } = fixture(t, filename);
  db.prepare("UPDATE pitch_channels SET label=? WHERE id=?").run(
    "User label",
    "email",
  );
  const originalChannels = contents(db, "pitch_channels");
  const originalCustomers = contents(db, "customers");
  const originalSchema = db
    .prepare("SELECT name,sql FROM sqlite_schema ORDER BY name")
    .all();
  const mcp = openMCPDatabase(filename);
  assert.deepEqual(contents(mcp, "pitch_channels"), originalChannels);
  assert.deepEqual(contents(mcp, "customers"), originalCustomers);
  mcp.close();
  assert.deepEqual(
    db.prepare("SELECT name,sql FROM sqlite_schema ORDER BY name").all(),
    originalSchema,
  );
  assert.throws(() => openMCPDatabase("relative.sqlite"), /absolute/);
  assert.throws(() => openMCPDatabase(undefined), /absolute/);
  const absent = path.join(path.dirname(filename), "absent.sqlite");
  assert.throws(() => openMCPDatabase(absent));
  assert.equal(existsSync(absent), false);
  db.exec("PRAGMA user_version=1");
  assert.throws(() => openMCPDatabase(filename), /schema does not match/);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 1);
});

test("MCP protocol requires a valid handshake and request IDs before any creation", async (t) => {
  const { db } = fixture(t);
  restrictMCPDatabase(db);
  const tools = offlineTools(db);
  const session = createMCPSession(tools);
  const uninitialized = await session({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
  });
  assert.equal(uninitialized.error.code, -32000);
  const invalidInitialization = await session({
    jsonrpc: "2.0",
    id: 2,
    method: "initialize",
    params: {},
  });
  assert.equal(invalidInitialization.error.code, -32602);
  const ready = await initialized(tools);
  assert.equal(
    await ready({
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        name: "pitchary_create_customer",
        arguments: { name: "Notification may not create" },
      },
    }),
    undefined,
  );
  const invalidId = await ready({
    jsonrpc: "2.0",
    id: null,
    method: "tools/call",
    params: {
      name: "pitchary_create_customer",
      arguments: { name: "Invalid ID may not create" },
    },
  });
  assert.equal(invalidId.error.code, -32600);
  const unknownMethod = await ready({
    jsonrpc: "2.0",
    id: 3,
    method: "query",
    params: { sql: "DELETE FROM customers" },
  });
  assert.equal(unknownMethod.error.code, -32601);
  const forbiddenTool = await ready({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "pitchary_update_customer" },
  });
  assert.equal(forbiddenTool.error.code, -32602);
  assert.equal(contents(db, "customers").length, 2);
});

test(
  "MCP stdio awaits icon discovery before replying and processing the following buffered request",
  { timeout: 5000 },
  async (t) => {
    const { db } = fixture(t);
    const original = contents(db, "customers");
    const started = Promise.withResolvers();
    const finished = Promise.withResolvers();
    restrictMCPDatabase(db);
    const tools = createMCPTools(db, {
      logoDiscovery: {
        async discover() {
          started.resolve();
          return finished.promise;
        },
        close() {},
      },
    });
    t.after(() => tools.close());
    const requests = [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "buffered-logo-test", version: "1" },
        },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "pitchary_create_customer",
          arguments: {
            name: "Buffered automatic logo",
            website: "https://brand.example/",
          },
        },
      },
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "pitchary_list_customers",
          arguments: { search: "Buffered automatic logo" },
        },
      },
    ];
    let stdout = "";
    const running = runMCPStdio({
      input: Readable.from([
        requests.map((request) => JSON.stringify(request) + "\n").join(""),
      ]),
      output: new Writable({
        write(chunk, encoding, callback) {
          stdout += chunk.toString();
          callback();
        },
      }),
      tools,
    });
    await started.promise;
    const whileDiscovering = contents(db, "customers");
    const pendingMessages = stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    finished.resolve(demoCustomerLogo);
    await running;
    assert.deepEqual(whileDiscovering, original);
    assert.deepEqual(
      pendingMessages.map(({ id }) => id),
      [1],
    );
    const messages = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.deepEqual(
      messages.map(({ id }) => id),
      [1, 2, 3],
    );
    const created = messages[1].result;
    assert.equal(created.isError, false);
    assert.equal(created.structuredContent.record.has_logo, true);
    const listed = messages[2].result;
    assert.equal(listed.isError, false);
    assert.equal(listed.structuredContent.total, 1);
    assert.equal(
      listed.structuredContent.items[0].id,
      created.structuredContent.record.id,
    );
    assert.equal(listed.structuredContent.items[0].has_logo, true);
  },
);

test("MCP stdio handles UTF-8 chunk boundaries and oversized/malformed messages while preserving requests", async (t) => {
  const { db } = fixture(t);
  restrictMCPDatabase(db);
  const requests = [
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "pitchary_create_customer",
        arguments: { name: "Österreich 🚀" },
      },
    },
  ]
    .map((request) => JSON.stringify(request) + "\n")
    .join("");
  const bytes = Buffer.from(requests);
  const unicode = bytes.indexOf(Buffer.from("🚀"));
  const chunks = [
    bytes.subarray(0, unicode + 1),
    bytes.subarray(unicode + 1),
    Buffer.from("{bad json}\n[]\n"),
    Buffer.alloc(maxMessageBytes + 1, 32),
    Buffer.from("\n"),
    Buffer.from('{"jsonrpc":"2.0","id":3,"method":"ping"}\n'),
    Buffer.from(
      '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"pitchary_create_customer","arguments":{"name":"Unterminated must not save"}}}',
    ),
  ];
  let stdout = "";
  await runMCPStdio({
    input: Readable.from(chunks),
    output: new Writable({
      write(chunk, encoding, callback) {
        stdout += chunk.toString();
        callback();
      },
    }),
    tools: offlineTools(db),
  });
  const messages = stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(
    messages.find(({ id }) => id === 2).result.structuredContent.record.name,
    "Österreich 🚀",
  );
  assert.deepEqual(
    messages.filter(({ error }) => error).map(({ error }) => error.code),
    [-32700, -32600, -32600, -32700],
  );
  assert.deepEqual(messages.find(({ id }) => id === 3).result, {});
  assert.equal(contents(db, "customers").length, 3);
});

test("real MCP child process persists all three entity types, has clean JSON stdout and closes on EOF", (t) => {
  const filename = path.join(directory(t), "pitchary.sqlite");
  const { customer, tag } = fixture(t, filename);
  const requests = [
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "integration", version: "1" },
      },
    },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ...[
      [
        "pitchary_create_customer",
        {
          name: "Transport customer",
          general_email: "transport@gmail.com",
          tag_ids: [tag.id],
        },
      ],
      [
        "pitchary_create_person",
        { name: "Transport person", customer_id: customer.id },
      ],
      [
        "pitchary_create_service",
        { name: "Transport service", exclusive: true },
      ],
    ].map(([name, args], index) => ({
      jsonrpc: "2.0",
      id: index + 3,
      method: "tools/call",
      params: { name, arguments: args },
    })),
  ];
  const child = spawnSync(
    process.execPath,
    ["src/mcp/server.js", "--database", filename],
    {
      cwd: projectRoot,
      input: requests.map((value) => JSON.stringify(value) + "\n").join(""),
      encoding: "utf8",
      timeout: 10000,
    },
  );
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.error, undefined);
  const messages = child.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(messages.length, 5);
  assert.equal(messages[1].result.tools.length, 23);
  for (const message of messages.slice(2))
    assert.equal(message.result.isError, false);
  const verification = new DatabaseSync(filename, { readOnly: true });
  t.after(() => verification.close());
  assert.equal(
    verification.prepare("SELECT count(*) AS count FROM customers").get().count,
    3,
  );
  assert.equal(
    verification.prepare("SELECT name FROM employees").get().name,
    "Transport person",
  );
  const service = verification
    .prepare("SELECT name,exclusive FROM services")
    .get();
  assert.equal(service.name, "Transport service");
  assert.equal(service.exclusive, 1);
  assert.equal(
    verification
      .prepare(
        "SELECT general_email FROM finance_customer_profiles WHERE general_email<>''",
      )
      .get().general_email,
    "transport@gmail.com",
  );
  assert.equal(
    verification.prepare("SELECT tag_id FROM customer_tag_assignments").get()
      .tag_id,
    tag.id,
  );
  const logs = contents(verification, "mcp_action_logs");
  assert.equal(logs.length, 3, "One permanent log per tools/call");
  assert.deepEqual(
    logs.map(({ tool_name, operation, status }) => ({
      tool_name,
      operation,
      status,
    })),
    [
      "pitchary_create_customer",
      "pitchary_create_person",
      "pitchary_create_service",
    ].map((tool_name) => ({
      tool_name,
      operation: "write",
      status: "success",
    })),
  );
  for (const [index, log] of logs.entries()) {
    assert.ok(log.id);
    assert.match(log.created_at, /^\d{4}-\d{2}-\d{2}T.*Z$/);
    assert.ok(Number.isInteger(log.duration_ms) && log.duration_ms >= 0);
    assert.ok(
      JSON.parse(log.entities_json).some(
        ({ id }) =>
          id === messages[index + 2].result.structuredContent.record.id,
      ),
    );
  }
});

test("real stdio logs reads, validation and unknown calls once while preserving every business table across restarts", (t) => {
  const filename = path.join(directory(t), "stdio-read-actions.sqlite");
  const { db } = fixture(t, filename);
  const businessSnapshot = () =>
    Object.fromEntries(
      db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type='table' AND name<>'mcp_action_logs' ORDER BY name",
        )
        .all()
        .map(({ name }) => [name, contents(db, name)]),
    );
  const original = businessSnapshot();
  const initialize = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "action-log-test", version: "1" },
    },
  };
  const request = (id, method, params) => ({
    jsonrpc: "2.0",
    id,
    method,
    ...(params === undefined ? {} : { params }),
  });
  const run = (messages) => {
    const child = spawnSync(
      process.execPath,
      ["src/mcp/server.js", "--database", filename],
      {
        cwd: projectRoot,
        input: [
          initialize,
          { jsonrpc: "2.0", method: "notifications/initialized" },
          ...messages,
        ]
          .map((value) => JSON.stringify(value) + "\n")
          .join(""),
        encoding: "utf8",
        timeout: 10000,
      },
    );
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.error, undefined);
    return child.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  };
  const replies = run([
    request(2, "ping"),
    request(3, "tools/list"),
    request(undefined, "tools/call", {
      name: "pitchary_create_service",
      arguments: { name: "Notification must never create" },
    }),
    request(4, "tools/call", {
      name: "pitchary_list_customers",
      arguments: {},
    }),
    request(5, "tools/call", {
      name: "pitchary_create_service",
      arguments: { name: "  " },
    }),
    request(6, "tools/call", {
      name: "pitchary_future_unknown_tool",
      arguments: { password: "never-store-this-secret" },
    }),
    request(7, "tools/call", {
      name: "pitchary_list_services",
      arguments: {},
      invalid: "never-store-this-envelope",
    }),
    request(8, "tools/call", { arguments: {} }),
  ]);
  assert.equal(replies.find(({ id }) => id === 4).result.isError, false);
  assert.equal(replies.find(({ id }) => id === 5).result.isError, true);
  assert.equal(replies.find(({ id }) => id === 6).error.code, -32602);
  assert.equal(replies.find(({ id }) => id === 7).error.code, -32602);
  assert.equal(replies.find(({ id }) => id === 8).error.code, -32602);
  const logs = contents(db, "mcp_action_logs");
  assert.equal(logs.length, 4);
  assert.deepEqual(
    logs.map(({ tool_name, operation, status }) => ({
      tool_name,
      operation,
      status,
    })),
    [
      {
        tool_name: "pitchary_list_customers",
        operation: "read",
        status: "success",
      },
      {
        tool_name: "pitchary_create_service",
        operation: "write",
        status: "error",
      },
      {
        tool_name: "pitchary_future_unknown_tool",
        operation: "unknown",
        status: "error",
      },
      {
        tool_name: "pitchary_list_services",
        operation: "read",
        status: "error",
      },
    ],
  );
  assert.equal(logs[1].error_code, "validation_error");
  assert.ok(logs[2].error_code);
  assert.ok(logs[3].error_code);
  assert.ok(!JSON.stringify(logs).includes("never-store-this"));
  assert.deepEqual(businessSnapshot(), original);
  run([
    request(2, "tools/call", { name: "pitchary_list_tags", arguments: {} }),
    request(3, "tools/call", { name: "pitchary_list_services", arguments: {} }),
    request(4, "tools/call", { name: "pitchary_list_persons", arguments: {} }),
  ]);
  const afterRestart = contents(db, "mcp_action_logs");
  assert.deepEqual(afterRestart.slice(0, 4), logs);
  assert.equal(afterRestart.length, 7);
  assert.deepEqual(
    afterRestart.slice(4).map(({ tool_name, operation, status }) => ({
      tool_name,
      operation,
      status,
    })),
    [
      "pitchary_list_tags",
      "pitchary_list_services",
      "pitchary_list_persons",
    ].map((tool_name) => ({ tool_name, operation: "read", status: "success" })),
  );
  assert.deepEqual(businessSnapshot(), original);
});

test("MCP command arguments require an explicit database and reject ambiguous options", () => {
  assert.deepEqual(
    parseMCPArguments(["--database", "/tmp/db.sqlite"], {
      DATABASE_PATH: "/tmp/other.sqlite",
    }),
    { databasePath: "/tmp/db.sqlite", help: false },
  );
  assert.deepEqual(parseMCPArguments([], { DATABASE_PATH: "/tmp/db.sqlite" }), {
    databasePath: "/tmp/db.sqlite",
    help: false,
  });
  for (const args of [
    ["--database"],
    ["--database", "--help"],
    ["--database", "/tmp/a", "--database", "/tmp/b"],
    ["--sql", "SELECT 1"],
  ])
    assert.throws(() => parseMCPArguments(args, {}));
});
