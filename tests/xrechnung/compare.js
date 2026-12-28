import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readPitcharyReport } from "../fixtures/invoice-report.js";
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
test("Pitchary exports the effective severity and the invoice digest", (t) => {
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
  assert.equal(summary.valid, true);
  const report = readPitcharyReport(
    { ...summary, report_xml: readFileSync(output, "utf8") },
    xml,
  );
  const finding = report.findings.finding;
  assert.equal(finding["@_code"], "BR-CL-23");
  assert.equal(finding["@_severity"], "warning");
  assert.equal(finding["@_stylesheet"], "EN16931-UBL");
  assert.match(finding["@_location"], /\S/);
  assert.deepEqual(summary.warnings, ["BR-CL-23: " + finding["#text"]]);
});
