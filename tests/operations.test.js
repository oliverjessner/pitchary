import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { openDatabase, projectRoot } from "../src/database/database.js";
import { createCRM } from "../src/business/crm.js";
import { createFinance } from "../src/business/finance.js";
import { invoicePDF } from "./fixtures/finance-pdf.js";
import { demoCustomerLogo } from "../scripts/demo-assets.js";
test("online backup includes WAL data; restore validates and never overwrites files", (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "pitchary-backup-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = path.join(folder, "source.sqlite"),
    snapshot = path.join(folder, "backup.sqlite"),
    restored = path.join(folder, "restored.sqlite");
  const db = openDatabase(source);
  t.after(() => db.close());
  const crm = createCRM(db),
    c = crm.createEntity("customers", {
      name: "WAL customer",
      website: "https://example.com",
      logo: demoCustomerLogo,
    }),
    tag = crm.createTag({
      name: "Backup tag",
      note: "Keep tags",
      color: "#ff6b35",
    }),
    s = crm.createEntity("services", {
      name: "Backup service",
      tag_ids: [tag.id],
    });
  const r = crm.createRelationship({
    customer_id: c.id,
    service_id: s.id,
    current_offered_price_minor: 43210,
  });
  crm.changeStatus(r.id, { status: "pitched" });
  crm.addActivity(r.id, { type: "follow_up", note: "Preserve history" });
  const finance = createFinance(db);
  const invoice = finance.record({
    category: "revenue",
    invoice_number: "BACKUP-1",
    invoice_date: "2026-10-01",
    counterparty_name: c.name,
    customer_id: c.id,
    customer_service_id: r.id,
    total_amount_minor: 43210,
    currency: "EUR",
    pdf_data: invoicePDF(),
    file_name: "backup.pdf",
    ingestion_status: "processed",
  });
  finance.update(invoice.id, { total_amount_minor: 54321, status: "paid" });
  const run = (script, args = []) =>
    spawnSync(
      process.execPath,
      [path.join(projectRoot, "scripts", script), ...args],
      {
        cwd: projectRoot,
        env: { ...process.env, DATABASE_PATH: source },
        encoding: "utf8",
      },
    );
  let result = run("backup.js", [snapshot]);
  assert.equal(result.status, 0, result.stderr);
  const originalBytes = readFileSync(snapshot);
  assert.notEqual(run("backup.js", [snapshot]).status, 0);
  assert.deepEqual(readFileSync(snapshot), originalBytes);
  result = run("restore.js", [snapshot, restored]);
  assert.equal(result.status, 0, result.stderr);
  const copy = new DatabaseSync(restored);
  try {
    assert.equal(
      copy.prepare("PRAGMA integrity_check").get().integrity_check,
      "ok",
    );
    assert.equal(
      copy.prepare("SELECT status FROM customer_services WHERE id=?").get(r.id)
        .status,
      "pitched",
    );
    assert.equal(
      copy
        .prepare("SELECT count(*) AS n FROM customer_service_status_history")
        .get().n,
      2,
    );
    assert.equal(
      copy.prepare("SELECT note FROM activities").get().note,
      "Preserve history",
    );
    const restoredCustomer = copy
      .prepare("SELECT website,logo_data,logo_mime FROM customers WHERE id=?")
      .get(c.id);
    assert.equal(restoredCustomer.website, "https://example.com/");
    assert.equal(restoredCustomer.logo_mime, "image/png");
    assert.deepEqual(
      Buffer.from(restoredCustomer.logo_data),
      Buffer.from(demoCustomerLogo.data_base64, "base64"),
    );
    assert.equal(
      copy.prepare("SELECT note FROM service_tags WHERE id=?").get(tag.id).note,
      "Keep tags",
    );
    assert.equal(
      copy.prepare("SELECT color FROM service_tags WHERE id=?").get(tag.id)
        .color,
      "#ff6b35",
    );
    assert.equal(
      copy
        .prepare(
          "SELECT tag_id FROM service_tag_assignments WHERE service_id=?",
        )
        .get(s.id).tag_id,
      tag.id,
    );
    const restoredFinance = createFinance(copy);
    assert.equal(restoredFinance.get(invoice.id).total_amount_minor, 54321);
    assert.equal(
      restoredFinance.get(invoice.id).original.total_amount_minor,
      43210,
    );
    assert.equal(restoredFinance.get(invoice.id).customer_service_id, r.id);
    assert.equal(restoredFinance.get(invoice.id).status, "paid");
    assert.deepEqual(restoredFinance.file(invoice.id).data, invoicePDF());
  } finally {
    copy.close();
  }
  assert.notEqual(run("restore.js", [snapshot, restored]).status, 0);
  const unrelated = path.join(folder, "unrelated.sqlite");
  const other = new DatabaseSync(unrelated);
  other.exec("CREATE TABLE unrelated(id INTEGER)");
  other.close();
  assert.notEqual(
    run("restore.js", [unrelated, path.join(folder, "bad.sqlite")]).status,
    0,
  );
});
test("asset synchronization is reproducible and includes notices and local fonts", () => {
  const directory = path.join(projectRoot, "public/vendor/oli-designsystem");
  const before = readFileSync(path.join(directory, "styles.css"));
  const result = spawnSync(
    process.execPath,
    [path.join(projectRoot, "scripts/sync-designsystem.js")],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(path.join(directory, "styles.css")), before);
  assert.deepEqual(
    before,
    readFileSync(
      path.join(projectRoot, "node_modules/oli-designsystem/dist/styles.css"),
    ),
  );
  assert.match(readFileSync(path.join(directory, "LICENSE"), "utf8"), /MIT/);
  assert.match(
    readFileSync(path.join(directory, "styles.css"), "utf8"),
    /\.woff2/,
  );
});
