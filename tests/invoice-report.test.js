import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  invoiceReport,
  readValidatorOutput,
  standardScenario,
} from "../src/business/invoice-report.js";
import { prepareBundle } from "../src/business/invoice-rules.js";
import { readPitcharyReport } from "./fixtures/invoice-report.js";

test("only complete reports from the pinned CLI and the correct bundle can authorize issuance", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "pitchary-rules-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bundle = await prepareBundle(directory, "UBL");
  const input = path.join(directory, "invoice.xml");
  const finding = {
    id: "BR-CL-23",
    stylesheet: "EN16931-UBL",
    flag: "fatal",
    severity: "warning",
    location: '/*[@unitCode="A&B"]',
    text: "<test> & example",
  };
  const report = {
    format: "einvoice-validate",
    format_version: 1,
    tool: { name: "einvoice-validate", version: "0.4.0" },
    rule_set: {
      name: bundle.name,
      schema: "ubl-2.1",
      version: "3.0.2",
      unchecked_schema: null,
      stylesheets: Object.entries(bundle.checksums).map(([name, sha256]) => ({
        name,
        sha256,
      })),
    },
    documents: [
      {
        path: input,
        rule_set: bundle.name,
        pdf: null,
        status: "valid",
        error: null,
        no_scenario: null,
        scenario: standardScenario,
        stylesheets_run: ["EN16931-UBL", "XRechnung-UBL"],
        counts: {
          schema_errors: 0,
          fatal: 0,
          warning: 1,
          other: 0,
          stylesheet_errors: 0,
        },
        schema_errors: [],
        stylesheet_errors: [],
        findings: [finding],
        warnings: [],
      },
    ],
    summary: { documents: 1, valid: 1, invalid: 0, errors: 0 },
    exit_code: 0,
  };
  const read = (value, exit = 0) =>
    readValidatorOutput(JSON.stringify(value), exit, input, bundle);
  const doc = read(report);
  const bytes = Buffer.from("<Invoice/>");
  const validation = invoiceReport(bytes, doc, "UBL");
  assert.deepEqual(validation.warnings, ["BR-CL-23: " + finding.text]);
  assert.ok(!validation.report_xml.includes(directory));
  const stored = readPitcharyReport(validation, bytes).findings.finding;
  assert.equal(stored["@_severity"], "warning");
  assert.equal(stored["@_location"], finding.location);
  assert.equal(stored["#text"], finding.text);
  assert.throws(() => readValidatorOutput("{", 0, input, bundle));
  assert.throws(() => read(report, 1));
  for (const change of [
    (r) => r.format_version++,
    (r) => (r.tool.version = "unknown"),
    (r) => (r.rule_set.stylesheets[0].sha256 = "wrong"),
    (r) => (r.rule_set.unchecked_schema = "UBL"),
    (r) => r.documents.push(r.documents[0]),
    (r) => r.summary.errors++,
    (r) => (r.documents[0].path = "other.xml"),
    (r) => (r.documents[0].pdf = {}),
    (r) => (r.documents[0].scenario = null),
    (r) => r.documents[0].stylesheets_run.pop(),
    (r) => r.documents[0].counts.fatal++,
    (r) => r.documents[0].stylesheet_errors.push({}),
    (r) => r.documents[0].schema_errors.push({}),
    (r) => {
      r.documents[0].findings[0].severity = "fatal";
      r.documents[0].counts.fatal = 1;
      r.documents[0].counts.warning = 0;
    },
  ]) {
    const invalid = structuredClone(report);
    change(invalid);
    assert.throws(() => read(invalid), change.toString());
  }
});
