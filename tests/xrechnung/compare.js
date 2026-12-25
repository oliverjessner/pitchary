import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { XMLParser } from "fast-xml-parser";
import {
  createInvoiceXML,
  xrechnungProfile,
} from "../../src/business/invoice-xml.js";
import { invoiceSnapshot } from "../fixtures/invoice-snapshot.js";

const vendor = path.resolve(import.meta.dirname, "../../vendor/xrechnung");
const scenario = "EN16931 XRechnung (UBL Invoice)";
const invoice = (category) =>
  createInvoiceXML(invoiceSnapshot(category)).toString();
const standard = invoice("S");
const cases = [
  ["standard", standard, true],
  ["reverse-charge", invoice("AE"), true],
  ["exempt", invoice("E"), true],
  [
    "wrong-tax",
    standard.replace("57.00</cbc:TaxAmount>", "1.00</cbc:TaxAmount>"),
    false,
    "error:BR-CO-14",
    "error:BR-CO-15",
  ],
  [
    "missing-buyer",
    standard.replace(/<cbc:BuyerReference>[^<]+<\/cbc:BuyerReference>/, ""),
    false,
    "error:BR-DE-15",
  ],
  [
    "missing-date",
    standard.replace(/<cbc:IssueDate>[^<]+<\/cbc:IssueDate>/, ""),
    false,
    "XSD",
  ],
  [
    "unit",
    standard.replace('unitCode="HUR"', 'unitCode="ZZ999"'),
    true,
    "warning:BR-CL-23",
  ],
  [
    "scheme",
    standard.replace(
      "<cac:ClassifiedTaxCategory>",
      '<cac:StandardItemIdentification><cbc:ID schemeID="QXYZ">1234</cbc:ID></cac:StandardItemIdentification><cac:ClassifiedTaxCategory>',
    ),
    true,
    "warning:BR-CL-21",
  ],
  [
    "subline",
    standard.replace(
      "</cac:InvoiceLine>",
      '<cac:SubInvoiceLine><cbc:ID>1.1</cbc:ID><cbc:InvoicedQuantity unitCode="HUR">1.5</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="EUR">150.00</cbc:LineExtensionAmount><cac:Item><cbc:Name>Test</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="EUR">100.00</cbc:PriceAmount></cac:Price></cac:SubInvoiceLine></cac:InvoiceLine>',
    ),
    false,
    "error:UBL-CR-646",
  ],
];
const directory = mkdtempSync(
  path.join(tmpdir(), "pitchary-xrechnung-compare-"),
);
after(() => rmSync(directory, { recursive: true, force: true }));
const files = cases.map(([name]) => path.join(directory, name + ".xml"));

function run(executable, args, expectedExit) {
  const { error, status, stdout, stderr } = spawnSync(
    executable,
    [...args, ...files],
    {
      encoding: "utf8",
      timeout: 90000,
      maxBuffer: 5 * 1024 * 1024,
    },
  );
  if (error) throw error;
  assert.equal(
    status,
    expectedExit,
    executable + " failed\n" + stderr + stdout.slice(-1200),
  );
  return stdout;
}

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  parseTagValue: false,
  processEntities: false,
});

function kositResult(name) {
  const { assessment, scenarioMatched } = parser.parse(
    readFileSync(path.join(directory, name + "-report.xml"), "utf8"),
  ).report;
  const accepted = Object.hasOwn(assessment, "accept");
  assert.notEqual(accepted, Object.hasOwn(assessment, "reject"));
  assert.equal(scenarioMatched.scenario.name, scenario);
  const steps = scenarioMatched.validationStepResult;
  const xsd = steps.find((step) => step["@_id"] === "val-xsd");
  if (xsd["@_valid"] === "false") return { accepted, findings: ["XSD"] };
  assert.equal(xsd["@_valid"], "true");

  // KoSIT records the original levels but applies customLevel for the verdict.
  const overrides = new Map(
    scenarioMatched.scenario.createReport.customLevel.map((entry) => [
      entry["#text"],
      entry["@_level"],
    ]),
  );
  const rules = steps.filter((step) => step["@_id"].startsWith("val-sch."));
  assert.equal(rules.length, 2);
  const findings = rules
    .flatMap((step) => step.message ?? [])
    .map((message) => {
      const id = message["@_code"];
      return (overrides.get(id) ?? message["@_level"]) + ":" + id;
    });
  return { accepted, findings: findings.sort() };
}

function rustResult(document) {
  assert.equal(document.error, null);
  assert.deepEqual(document.stylesheet_errors, []);
  assert.equal(document.scenario, scenario);
  assert.match(document.status, /^(valid|invalid)$/);
  const accepted = document.status === "valid";
  // KoSIT stops at a failed schema check. Rust can also report downstream rules.
  if (document.schema_errors.length) return { accepted, findings: ["XSD"] };
  assert.deepEqual(document.stylesheets_run, ["EN16931-UBL", "XRechnung-UBL"]);
  const findings = document.findings.map(
    ({ id, severity }) =>
      (severity === "fatal" ? "error" : severity) + ":" + id,
  );
  return { accepted, findings: findings.sort() };
}

before(() => {
  cases.forEach(([, xml], i) => writeFileSync(files[i], xml, { mode: 0o600 }));
  // KoSIT exits with the number of rejected documents in this mixed batch.
  run(
    process.env.PITCHARY_JAVA || "java",
    [
      "-Xmx512m",
      "-Djava.awt.headless=true",
      "-jar",
      path.join(vendor, "validator-1.6.3-standalone.jar"),
      "-s",
      path.join(vendor, "scenarios.xml"),
      "-r",
      vendor,
      "-o",
      directory,
    ],
    cases.filter(([, , accepted]) => !accepted).length,
  );
});

test("KoSIT reports the intended verdicts and effective rule levels", () => {
  for (const [name, , accepted, ...findings] of cases)
    assert.deepEqual(kositResult(name), { accepted, findings }, name);
});

test("Rust einvoice-validator matches KoSIT for Pitchary UBL invoices", async (t) => {
  copyFileSync(
    path.join(import.meta.dirname, "bundle.toml"),
    path.join(directory, "bundle.toml"),
  );
  for (const file of [
    "resources/ubl/2.1/xsl/EN16931-UBL-validation.xsl",
    "resources/xrechnung/3.0.2/xsl/XRechnung-UBL-validation.xsl",
  ])
    copyFileSync(
      path.join(vendor, file),
      path.join(directory, path.basename(file)),
    );

  // The CLI returns 1 for any invalid document. Higher codes are execution errors.
  const report = JSON.parse(
    run("einvoice-validate", ["--bundle", directory, "--format", "json"], 1),
  );
  assert.equal(report.format, "einvoice-validate");
  assert.equal(report.format_version, 1);
  assert.equal(report.tool.version, "0.4.0");
  assert.equal(report.rule_set.name, "xrechnung-ubl");
  assert.equal(report.rule_set.schema, "ubl-2.1");
  assert.equal(report.rule_set.version, xrechnungProfile.version);
  assert.equal(report.documents.length, files.length);
  for (const [i, [name]] of cases.entries()) {
    await t.test(name, () => {
      const document = report.documents[i];
      assert.equal(document.path, files[i]);
      assert.deepEqual(rustResult(document), kositResult(name));
    });
  }
});
