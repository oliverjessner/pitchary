import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { XMLParser, XMLValidator } from "fast-xml-parser";

export function readPitcharyReport(validation, invoice) {
  assert.equal(validation.report_format, "pitchary.invoice-validation");
  assert.equal(validation.report_version, 1);
  assert.equal(XMLValidator.validate(validation.report_xml), true);
  const parser = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
  });
  const { validationReport: report } = parser.parse(validation.report_xml);
  assert.equal(report["@_xmlns"], "urn:pitchary:invoice-validation:1");
  assert.equal(report["@_version"], "1");
  assert.equal(report.engine["@_name"], "einvoice-validator");
  assert.equal(report.engine["@_version"], "0.4.0");
  assert.ok(Number.isFinite(Date.parse(report.checked_at)));
  assert.equal(report.checked_at, validation.checked_at);
  assert.deepEqual(report.documentHash, {
    "@_algorithm": "SHA-256",
    "#text": createHash("sha256").update(invoice).digest("base64"),
  });
  assert.equal(report.assessment["@_decision"], "accept");
  assert.equal(report.rules["@_configuration"], "2026-08-31");
  assert.equal(report.rules["@_version"], "3.0.2");
  return report;
}
