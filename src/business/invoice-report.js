import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { XMLBuilder } from "fast-xml-parser";
import { xrechnungProfile } from "./invoice-xml.js";

export const standardScenario = "EN16931 XRechnung (UBL Invoice)";

// The process exit code and the versioned JSON must agree. Never issue an
// invoice from a partial report, a different document or a weaker rule set.
export function readValidatorOutput(stdout, exitCode, input, bundle) {
  const report = JSON.parse(stdout);
  assert.equal(report.format, "einvoice-validate");
  assert.equal(report.format_version, 1);
  assert.equal(report.tool.name, "einvoice-validate");
  assert.equal(report.tool.version, xrechnungProfile.validator_version);
  const rules = report.rule_set;
  assert.equal(rules.name, bundle.name);
  assert.equal(rules.schema, bundle.schema);
  assert.equal(rules.unchecked_schema, null);
  assert.equal(rules.version, xrechnungProfile.version);
  assert.equal(rules.stylesheets.length, Object.keys(bundle.checksums).length);
  assert.deepEqual(
    Object.fromEntries(rules.stylesheets.map((s) => [s.name, s.sha256])),
    bundle.checksums,
  );

  assert.ok(exitCode === 0 || exitCode === 1);
  assert.equal(report.exit_code, exitCode);
  assert.equal(report.summary.documents, 1);
  assert.equal(report.summary.valid, 1 - exitCode);
  assert.equal(report.summary.invalid, exitCode);
  assert.equal(report.summary.errors, 0);
  assert.equal(report.documents.length, 1);
  const [doc] = report.documents;
  assert.equal(doc.path, input);
  assert.equal(doc.rule_set, bundle.name);
  assert.equal(doc.pdf, null);
  assert.equal(doc.status, exitCode ? "invalid" : "valid");
  assert.ok(Array.isArray(doc.findings));
  assert.ok(Array.isArray(doc.schema_errors));
  assert.ok(Array.isArray(doc.stylesheet_errors));
  assert.ok(Array.isArray(doc.warnings));
  assert.equal(doc.counts.schema_errors, doc.schema_errors.length);
  assert.equal(doc.counts.stylesheet_errors, doc.stylesheet_errors.length);
  for (const level of ["fatal", "warning", "other"])
    assert.equal(
      doc.counts[level],
      doc.findings.filter((f) => f.severity === level).length,
    );
  for (const finding of doc.findings) {
    assert.ok(["fatal", "warning", "other"].includes(finding.severity));
    assert.ok(doc.stylesheets_run.includes(finding.stylesheet));
    assert.equal(typeof finding.text, "string");
    assert.equal(typeof finding.location, "string");
  }
  if (doc.error !== null || doc.no_scenario !== null) {
    assert.equal(doc.status, "invalid");
    if (doc.error !== null) assert.equal(doc.error.kind, "not-xml");
    else assert.ok(Array.isArray(doc.no_scenario.matching));
    return doc;
  }
  assert.ok(bundle.rules.has(doc.scenario));
  if (doc.scenario === standardScenario)
    assert.deepEqual(bundle.rules.get(doc.scenario), [
      "EN16931-UBL",
      "XRechnung-UBL",
    ]);
  if (!doc.schema_errors.length) {
    assert.equal(doc.stylesheet_errors.length, 0);
    assert.deepEqual(doc.stylesheets_run, bundle.rules.get(doc.scenario));
  }
  assert.equal(
    doc.status === "valid",
    !doc.schema_errors.length && !doc.counts.fatal,
  );
  return doc;
}

export function messages(doc) {
  return [
    ...new Set([
      ...doc.schema_errors.map((e) => "XSD: " + e.message),
      ...doc.findings.map((f) => (f.id || "XML") + ": " + f.text),
      ...doc.warnings.map((w) => w.stylesheet + ": " + w.message),
    ]),
  ];
}

const builder = new XMLBuilder({ ignoreAttributes: false, format: true });

export function invoiceReport(bytes, doc, syntax) {
  assert.equal(doc.status, "valid");
  const checkedAt = new Date().toISOString();
  const profile =
    doc.scenario === standardScenario
      ? xrechnungProfile
      : {
          validator: xrechnungProfile.validator,
          validator_version: xrechnungProfile.validator_version,
          configuration: xrechnungProfile.configuration,
          syntax: syntax === "CII" ? "CII D16B" : "UBL 2.1",
          scenario: doc.scenario,
        };
  const reportXML = builder.build({
    validationReport: {
      "@_xmlns": "urn:pitchary:invoice-validation:1",
      "@_version": "1",
      engine: {
        "@_name": profile.validator,
        "@_version": profile.validator_version,
      },
      checked_at: checkedAt,
      documentHash: {
        "@_algorithm": "SHA-256",
        "#text": createHash("sha256").update(bytes).digest("base64"),
      },
      rules: {
        "@_configuration": profile.configuration,
        "@_version": xrechnungProfile.version,
        schema: syntax === "CII" ? "cii-d16b" : "ubl-2.1",
        scenario: doc.scenario,
        stylesheet: doc.stylesheets_run,
      },
      assessment: { "@_decision": "accept" },
      findings: {
        finding: doc.findings.map((f) => ({
          "@_code": f.id || "XML",
          "@_severity": f.severity,
          "@_stylesheet": f.stylesheet,
          "@_location": f.location,
          "#text": f.text,
        })),
        warning: doc.warnings.map((w) => ({
          "@_stylesheet": w.stylesheet,
          "#text": w.message,
        })),
      },
    },
  });
  return {
    valid: true,
    profile,
    checked_at: checkedAt,
    warnings: messages(doc),
    report_format: "pitchary.invoice-validation",
    report_version: 1,
    report_xml: reportXML,
  };
}
