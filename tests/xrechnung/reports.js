import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import { xrechnungProfile } from "../../src/business/invoice-xml.js";

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  parseTagValue: false,
});

// A stored or exported KoSIT report must refer to the exact XML that was checked.
export function readReport(xml, invoice) {
  const { report } = parser.parse(xml);
  assert.ok(report, "Expected a KoSIT VARL report");
  assert.equal(report["@_varlVersion"], "1.0.0");
  assert.equal(
    report.engine.name,
    "KoSIT Validator " + xrechnungProfile.validator,
  );
  assert.ok(Number.isFinite(Date.parse(report.timestamp)));
  assert.deepEqual(report.documentIdentification.documentHash, {
    hashAlgorithm: "SHA-256",
    hashValue: createHash("sha256").update(invoice).digest("base64"),
  });
  assert.notEqual(
    Object.hasOwn(report.assessment, "accept"),
    Object.hasOwn(report.assessment, "reject"),
  );
  return report;
}

// Ignore formatting whitespace and output order, but preserve repeated findings.
function diagnostics(entries) {
  return entries
    .map(({ stylesheet, id, level, location, text }) => {
      for (const field of [stylesheet, id, level, location, text])
        assert.match(field, /\S/);
      return {
        stylesheet,
        id,
        level,
        location,
        text: text.replace(/\s+/gu, " ").trim(),
      };
    })
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

export function kositResult({ assessment, scenarioMatched }) {
  const { scenario, validationStepResult: steps } = scenarioMatched;
  const accepted = Object.hasOwn(assessment, "accept");
  const xsd = steps.find((step) => step["@_id"] === "val-xsd");
  const result = {
    scenario: scenario.name,
    accepted,
    schemaValid: xsd["@_valid"] === "true",
  };
  if (!result.schemaValid) {
    assert.equal(xsd["@_valid"], "false");
    assert.equal(accepted, false);
    assert.match([xsd.message].flat()[0]["#text"], /\S/);
    return result;
  }

  // The XML stores raw levels. The assessment uses the scenario overrides.
  const overrides = new Map(
    [scenario.createReport.customLevel ?? []]
      .flat()
      .map((entry) => [entry["#text"], entry["@_level"]]),
  );
  const rules = steps.filter((step) => step["@_id"].startsWith("val-sch."));
  assert.equal(rules.length, 2);
  const findings = rules.flatMap((step) =>
    [step.message ?? []].flat().map((m) => ({
      stylesheet: path.basename(step.resource.location, "-validation.xsl"),
      id: m["@_code"],
      level: overrides.get(m["@_code"]) ?? m["@_level"],
      location: m["@_xpathLocation"],
      text: m["#text"],
    })),
  );
  return { ...result, findings: diagnostics(findings) };
}

export function rustResult(document, syntax) {
  assert.equal(document.error, null);
  assert.deepEqual(document.stylesheet_errors, []);
  assert.equal(document.no_scenario, null);
  assert.match(document.status, /^(valid|invalid)$/);
  const result = {
    scenario: document.scenario,
    accepted: document.status === "valid",
    schemaValid: document.schema_errors.length === 0,
  };
  // KoSIT stops here. Only Rust can produce downstream findings for invalid XML.
  if (!result.schemaValid) {
    assert.equal(result.accepted, false);
    assert.match(document.schema_errors[0].message, /\S/);
    return result;
  }
  assert.deepEqual(document.stylesheets_run, [
    "EN16931-" + syntax,
    "XRechnung-" + syntax,
  ]);
  const levels = { fatal: "error", warning: "warning", other: "information" };
  return {
    ...result,
    findings: diagnostics(
      document.findings.map((f) => ({ ...f, level: levels[f.severity] })),
    ),
  };
}
