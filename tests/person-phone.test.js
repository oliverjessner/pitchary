import { removeServiceOutreachSchema } from "./fixtures/invoice-schema.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildApp } from "../src/server/app.js";
import { openDatabase } from "../src/database/database.js";
import { createCRM } from "../src/business/crm.js";

test("person phones can be created, searched, edited and cleared without changing other fields", async (t) => {
  const app = await buildApp({ databasePath: ":memory:" });
  t.after(() => app.close());
  const customer = app.crm.createEntity("customers", {
    name: "Phone customer",
  });
  const create = (data) =>
    app.inject({
      method: "POST",
      url: "/api/employees",
      payload: { name: "Contact", customer_id: customer.id, ...data },
    });
  assert.equal((await create({})).json().phone, "");
  const response = await create({ phone: "  +43 (1) 234-567 / 89  " });
  assert.equal(response.statusCode, 201);
  const person = response.json();
  assert.equal(person.phone, "+43 (1) 234-567 / 89");
  const patch = (payload) =>
    app.inject({
      method: "PATCH",
      url: "/api/employees/" + person.id,
      payload,
    });
  const found = await app.inject(
    "/api/employees?search=" + encodeURIComponent("234-567"),
  );
  assert.deepEqual(
    found.json().map(({ id }) => id),
    [person.id],
  );
  for (const phone of [123, false, {}, "1".repeat(101)]) {
    const invalid = await patch({ name: "Must stay unchanged", phone });
    assert.equal(invalid.statusCode, 422);
    assert.ok(invalid.json().error.fields.phone);
    assert.equal(app.crm.entity("employees", person.id).name, person.name);
    assert.equal(app.crm.entity("employees", person.id).phone, person.phone);
  }
  assert.equal(
    (await patch({ email: "phone@example.test" })).json().phone,
    person.phone,
  );
  assert.equal(
    (await patch({ phone: "+49 30 987654" })).json().phone,
    "+49 30 987654",
  );
  assert.equal((await patch({ phone: "" })).json().phone, "");
  assert.equal(
    app.crm.entity("employees", person.id).email,
    "phone@example.test",
  );
});

test("schema 16 people migrate losslessly and phone numbers survive archives and reopening", (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "pitchary-person-phone-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const filename = path.join(folder, "phone.sqlite");
  let db = openDatabase(filename);
  t.after(() => {
    if (db.isOpen) db.close();
  });
  let crm = createCRM(db);
  const customer = crm.createEntity("customers", { name: "Existing company" });
  const person = crm.createEntity("employees", {
    customer_id: customer.id,
    name: "Existing contact",
    email: "contact@example.test",
    position: "Sales",
    linkedin: "https://www.linkedin.com/in/contact/",
  });
  removeServiceOutreachSchema(db);
  db.exec(
    "DROP TABLE mcp_action_logs; DROP TABLE planned_follow_ups; ALTER TABLE employees DROP COLUMN phone; ALTER TABLE app_settings DROP COLUMN theme; PRAGMA user_version=16;",
  );
  const before = db.prepare("SELECT * FROM employees").get();
  const customers = db.prepare("SELECT * FROM customers").all();
  db.close();
  db = openDatabase(filename);
  crm = createCRM(db);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 21);
  const { phone, ...migrated } = db.prepare("SELECT * FROM employees").get();
  assert.equal(phone, "");
  assert.deepEqual(migrated, { ...before });
  assert.deepEqual(db.prepare("SELECT * FROM customers").all(), customers);
  crm.updateEntity("employees", person.id, { phone: "+43 660 1234567" });
  crm.archive("employees", person.id);
  db.close();
  db = openDatabase(filename);
  const saved = createCRM(db).entity("employees", person.id);
  assert.equal(saved.phone, "+43 660 1234567");
  assert.ok(saved.archived_at);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(
    db.prepare("PRAGMA integrity_check").get().integrity_check,
    "ok",
  );
});
