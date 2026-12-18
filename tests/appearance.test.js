import { removeServiceOutreachSchema } from "./fixtures/invoice-schema.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildApp } from "../src/server/app.js";
import { openDatabase } from "../src/database/database.js";
import { createCRM } from "../src/business/crm.js";
import { restrictMCPDatabase } from "../src/mcp/database.js";

test("appearance validates independently, preserves language and business data, and serves the shared prepaint script without caching", async (t) => {
  const app = await buildApp({ databasePath: ":memory:" });
  t.after(() => app.close());
  const customer = app.crm.createEntity("customers", {
    name: "Preserved customer",
  });
  await app.inject({
    method: "PATCH",
    url: "/api/settings",
    payload: { language: "en" },
  });
  const save = (payload) =>
    app.inject({ method: "PATCH", url: "/api/settings/appearance", payload });
  assert.deepEqual((await app.inject("/api/settings/appearance")).json(), {
    theme: null,
  });
  for (const theme of ["light", "dark", null]) {
    const response = await save({ theme });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { theme });
    const bootstrap = await app.inject("/js/theme-init.js");
    assert.equal(bootstrap.statusCode, 200);
    assert.match(bootstrap.headers["content-type"], /javascript/);
    assert.equal(bootstrap.headers["cache-control"], "no-store");
    assert.ok(
      bootstrap.body.endsWith(
        readFileSync(
          new URL(
            "../public/vendor/oli-designsystem/theme-init.js",
            import.meta.url,
          ),
          "utf8",
        ),
      ),
    );
    assert.ok(
      bootstrap.body.includes(`const theme = ${JSON.stringify(theme)}`),
    );
    assert.match(
      bootstrap.headers["content-security-policy"],
      /script-src 'self';/,
    );
  }
  await save({ theme: "dark" });
  for (const input of [
    {},
    [],
    { theme: "system" },
    { theme: "LIGHT" },
    { theme: 1 },
    { theme: "light", language: "de" },
    { theme: "<script>" },
  ]) {
    assert.equal((await save(input)).statusCode, 422);
    assert.deepEqual((await app.inject("/api/settings/appearance")).json(), {
      theme: "dark",
    });
  }
  assert.deepEqual((await app.inject("/api/settings")).json(), {
    language: "en",
  });
  assert.equal(app.crm.entity("customers", customer.id).name, customer.name);
  assert.equal(
    app.database.prepare("SELECT count(*) AS n FROM finance_settings").get().n,
    0,
  );
  const html = (await app.inject("/")).body;
  assert.ok(
    html.indexOf('src="/js/theme-init.js"') <
      html.indexOf('href="/vendor/oli-designsystem/styles.css"'),
  );
  assert.doesNotMatch(html, /<html[^>]+data-oj-theme=/);
});

test("appearance survives an application restart without relying on browser-origin storage", async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "pitchary-appearance-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const databasePath = path.join(folder, "app.sqlite");
  let app = await buildApp({ databasePath });
  app.appSettings.save({ language: "en" });
  app.appSettings.saveAppearance({ theme: "light" });
  await app.close();
  app = await buildApp({ databasePath });
  t.after(() => app.close());
  assert.deepEqual(app.appSettings.appearance(), { theme: "light" });
  assert.deepEqual(app.appSettings.get(), { language: "en" });
});

test("schema 17 migration preserves contacts and preferences while MCP cannot change appearance", (t) => {
  const folder = mkdtempSync(
    path.join(tmpdir(), "pitchary-appearance-migration-"),
  );
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const filename = path.join(folder, "app.sqlite");
  let db = openDatabase(filename);
  t.after(() => {
    if (db.isOpen) db.close();
  });
  const crm = createCRM(db);
  const customer = crm.createEntity("customers", { name: "Preserve me" });
  crm.createEntity("employees", {
    customer_id: customer.id,
    name: "Existing person",
    phone: "+43 1234",
  });
  removeServiceOutreachSchema(db);
  db.exec(
    "DROP TABLE mcp_action_logs; DROP TABLE planned_follow_ups; UPDATE app_settings SET language='en'; ALTER TABLE app_settings DROP COLUMN theme; PRAGMA user_version=17",
  );
  const preferences = db.prepare("SELECT * FROM app_settings").get();
  const people = db.prepare("SELECT * FROM employees").all();
  db.close();
  db = openDatabase(filename);
  const { theme, ...saved } = db.prepare("SELECT * FROM app_settings").get();
  assert.equal(theme, null);
  assert.deepEqual(saved, { ...preferences });
  assert.deepEqual(db.prepare("SELECT * FROM employees").all(), people);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 21);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  restrictMCPDatabase(db);
  assert.throws(
    () => db.exec("UPDATE app_settings SET theme='light'"),
    /authoriz/i,
  );
});

test("local appearance CSS uses declared semantic tokens and retains Pitchary's accent", () => {
  const shared = readFileSync(
    new URL("../public/vendor/oli-designsystem/styles.css", import.meta.url),
    "utf8",
  );
  const declared = new Set(
    [...shared.matchAll(/(--oj-[\w-]+)\s*:/g)].map((match) => match[1]),
  );
  for (const filename of ["app.css", "finance.css"]) {
    const css = readFileSync(
      new URL("../public/" + filename, import.meta.url),
      "utf8",
    );
    for (const match of css.matchAll(/var\((--oj-[\w-]+)/g))
      assert.ok(declared.has(match[1]), `${filename}: ${match[1]}`);
    const colors = [...css.matchAll(/#[\da-f]{3,8}\b/gi)].map((match) =>
      match[0].toLowerCase(),
    );
    assert.deepEqual(colors, filename === "app.css" ? ["#4d8dff"] : []);
  }
});
