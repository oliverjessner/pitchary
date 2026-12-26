import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { validateInvoiceXML } from "../../src/business/invoice-validation.js";
import { readPitcharyReport } from "../fixtures/invoice-report.js";
import { compare } from "./runner.js";

const root = path.resolve(
  import.meta.dirname,
  "../../artifacts/xrechnung-testsuite/src/test",
);
const cases = { UBL: [], CII: [] };
// Count every directory and syntax in the pinned KoSIT release. Never silently
// pass with a missing checkout, a partial suite or an unexpected file type.
for (const [folder, profile, ubl, cii] of [
  ["business-cases/standard", "", 33, 33],
  ["business-cases/extension", " Extension", 5, 1],
  ["technical-cases/cius", "", 6, 6],
  ["technical-cases/cvd", " CVD", 1, 1],
]) {
  const counts = { UBL: 0, CII: 0 };
  for (const filename of readdirSync(path.join(root, folder)).sort()) {
    const syntax = filename.endsWith("_ubl.xml")
      ? "UBL"
      : filename.endsWith("_uncefact.xml")
        ? "CII"
        : null;
    assert.ok(syntax, filename);
    const name = folder + "/" + filename;
    const type = syntax === "UBL" ? "UBL Invoice" : "CII";
    cases[syntax].push({
      name,
      xml: readFileSync(path.join(root, name)),
      accepted: true,
      scenario: "EN16931 XRechnung" + profile + " (" + type + ")",
    });
    counts[syntax]++;
  }
  assert.deepEqual(counts, { UBL: ubl, CII: cii }, folder);
}
for (const [syntax, inputs] of Object.entries(cases)) compare(syntax, inputs);

test("standalone XML validation identifies CII without relaxing issuance", async () => {
  const xml = cases.CII[0].xml;
  const result = await validateInvoiceXML(xml, { allowOtherScenarios: true });
  assert.equal(result.profile.syntax, "CII D16B");
  assert.equal(result.profile.scenario, cases.CII[0].scenario);
  const report = readPitcharyReport(result, xml);
  assert.equal(report.rules.schema, "cii-d16b");
  assert.deepEqual(report.rules.stylesheet, ["EN16931-CII", "XRechnung-CII"]);
  await assert.rejects(validateInvoiceXML(xml), {
    status: 422,
    code: "invoice_xml_invalid",
  });
});
