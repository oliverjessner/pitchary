import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { createHash } from "node:crypto";
import { inspectInvoiceXML } from "../../src/business/invoice-validation.js";
import manifest from "../../vendor/xrechnung/PITCHARY-MANIFEST.json" with { type: "json" };
import { kositResult, readReport, rustResult } from "./reports.js";

function run(executable, args, expectedExit) {
  const { error, status, stdout, stderr } = spawnSync(executable, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 5 * 1024 * 1024,
  });
  if (error) throw error;
  assert.equal(
    status,
    expectedExit,
    executable + " failed\n" + stderr + stdout.slice(-1200),
  );
  return stdout;
}

export function compare(syntax, cases) {
  describe(syntax + " (" + cases.length + " invoices)", () => {
    const directory = mkdtempSync(
      path.join(tmpdir(), "pitchary-xrechnung-compare-"),
    );
    after(() => rmSync(directory, { recursive: true, force: true }));
    const files = cases.map((_, i) =>
      path.join(directory, "invoice-" + i + ".xml"),
    );
    const rejected = cases.filter((c) => !c.accepted).length;
    let reference;
    before(() => {
      const vendor = path.resolve(
        import.meta.dirname,
        "../../vendor/xrechnung",
      );
      for (const [name, sha] of Object.entries(manifest.files)) {
        assert.equal(
          createHash("sha256")
            .update(readFileSync(path.join(vendor, name)))
            .digest("hex"),
          sha,
          name,
        );
      }
      cases.forEach(({ xml }, i) =>
        writeFileSync(files[i], xml, { mode: 0o600 }),
      );
      // KoSIT exits with the number of rejected documents.
      run(
        process.env.PITCHARY_JAVA || "java",
        [
          "-Xmx512m",
          "-Djava.awt.headless=true",
          "-jar",
          path.join(
            vendor,
            "validator-" + manifest.validator + "-standalone.jar",
          ),
          "-s",
          path.join(vendor, "scenarios.xml"),
          "-r",
          vendor,
          "-o",
          directory,
          ...files,
        ],
        rejected,
      );
      reference = cases.map(({ xml }, i) => {
        const report = readFileSync(
          path.join(directory, "invoice-" + i + "-report.xml"),
          "utf8",
        );
        return kositResult(readReport(report, xml));
      });
    });

    test("KoSIT matches the expected scenarios and decisions", () => {
      for (const [i, c] of cases.entries()) {
        const result = reference[i];
        assert.equal(result.scenario, c.scenario, c.name);
        assert.equal(result.accepted, c.accepted, c.name);
        if (c.expected) {
          const codes = result.schemaValid
            ? result.findings.map((f) => f.level + ":" + f.id).sort()
            : ["XSD"];
          assert.deepEqual(codes, c.expected, c.name);
        }
      }
    });

    test("Rust matches KoSIT decisions and report diagnostics", async (t) => {
      for (const [i, c] of cases.entries()) {
        await t.test(c.name, async () => {
          const document = await inspectInvoiceXML(c.xml, syntax);
          assert.deepEqual(rustResult(document, syntax), reference[i]);
        });
      }
    });
  });
}
