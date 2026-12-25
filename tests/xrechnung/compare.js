import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { XMLParser } from "fast-xml-parser";
import { prepareBundle } from "./bundle.js";
import { readReport, kositResult } from "./reports.js";
import { createInvoiceXML } from "../../src/business/invoice-xml.js";
import { invoiceSnapshot } from "../fixtures/invoice-snapshot.js";
import { compare } from "./runner.js";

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

compare(
  "UBL",
  cases.map(([name, xml, accepted, ...expected]) => ({
    name,
    xml,
    scenario,
    accepted,
    expected,
  })),
);

// Exercise the actual export path on an accepted invoice with a downgraded error.
test("Rust SVRL exposes the finding but cannot replace the exported KoSIT report", (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "pitchary-report-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const xml = cases.find(([name]) => name === "unit")[1];
  const input = path.join(directory, "unit.xml");
  const output = path.join(directory, "report.xml");
  const options = { encoding: "utf8", timeout: 90000 };
  writeFileSync(input, xml);
  const summary = JSON.parse(
    execFileSync(
      process.execPath,
      [
        path.resolve(
          import.meta.dirname,
          "../../scripts/validate-invoice-xml.js",
        ),
        input,
        output,
      ],
      options,
    ),
  );
  const report = readReport(readFileSync(output, "utf8"), xml);
  const result = kositResult(report);
  assert.equal(result.accepted, true);
  assert.equal(summary.valid, true);
  const [finding] = result.findings;
  assert.equal(finding.level, "warning");
  assert.deepEqual(
    summary.warnings.map((text) => text.replace(/\s+/gu, " ")),
    [finding.id + ": " + finding.text],
  );

  prepareBundle(directory, "UBL");
  const svrl = execFileSync(
    "einvoice-validate",
    ["--bundle", directory, "--format", "svrl", input],
    options,
  );
  // One SVRL document per stylesheet, without a VARL assessment or document hash.
  const parser = new XMLParser({
    removeNSPrefix: true,
    ignoreAttributes: false,
    parseTagValue: false,
  });
  const outputs = parser.parse(svrl)["schematron-output"];
  assert.equal(outputs.length, 2);
  const failed = outputs[0]["failed-assert"];
  assert.equal(failed["@_id"], finding.id);
  assert.equal(failed["@_flag"], "fatal");
  assert.equal(failed["@_location"], finding.location);
  assert.throws(() => readReport(svrl, xml), /Expected a KoSIT VARL report/);
});
