import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AppError } from "./validation.js";
import { prepareBundle } from "./invoice-rules.js";
import {
  invoiceReport,
  messages,
  readValidatorOutput,
  standardScenario,
} from "./invoice-report.js";

const execute = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");
const desktop =
  path.basename(root) === "app" &&
  path.basename(path.dirname(root)) === "runtime";
const executable = path.join(
  desktop ? path.dirname(root) : path.join(root, "artifacts/invoice-validator"),
  "bin",
  process.platform === "win32" ? "einvoice-validate.exe" : "einvoice-validate",
);

async function check(directory, bytes, syntax) {
  const input = path.join(directory, "invoice.xml");
  const bundle = await prepareBundle(directory, syntax);
  await writeFile(input, bytes, { mode: 0o600, flag: "wx" });
  let result;
  try {
    result = await execute(
      executable,
      ["--bundle", directory, "--format", "json", input],
      { timeout: 90000, maxBuffer: 5 * 1024 * 1024, windowsHide: true },
    );
  } catch (error) {
    // Exit 1 carries a complete rejection report. All other failures are operational.
    if (error.code !== 1 || error.killed) throw error;
    result = error;
  }
  return readValidatorOutput(result.stdout, result.code ?? 0, input, bundle);
}

export async function inspectInvoiceXML(data, syntax = "UBL") {
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (
    bytes.length > 8 * 1024 * 1024 ||
    !bytes.length ||
    /<!DOCTYPE|<!ENTITY|^\s*%PDF-/i.test(
      bytes.toString("utf8").replaceAll("\0", ""),
    )
  )
    throw new AppError(
      422,
      "invoice_xml_invalid",
      "E-Rechnung: Ungültiges XML-Dokument.",
    );
  try {
    const directory = await mkdtemp(path.join(tmpdir(), "pitchary-xrechnung-"));
    try {
      return await check(directory, bytes, syntax);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  } catch {
    throw new AppError(
      503,
      "invoice_validator_unavailable",
      "Die lokale E-Rechnungsprüfung ist nicht verfügbar. Prüfprogramm und XRechnungsregeln prüfen.",
    );
  }
}

export async function validateInvoiceXML(
  data,
  { allowOtherScenarios = false } = {},
) {
  const bytes = Buffer.from(data);
  let syntax = "UBL";
  let doc = await inspectInvoiceXML(bytes, syntax);
  // Only the standalone XML checker accepts other profiles. Never retry
  // a rejected UBL scenario under the CII rules.
  if (allowOtherScenarios && doc.no_scenario?.matching.length === 0) {
    syntax = "CII";
    doc = await inspectInvoiceXML(bytes, syntax);
  }
  if (
    doc.status !== "valid" ||
    (!allowOtherScenarios && doc.scenario !== standardScenario)
  ) {
    const details = messages(doc).slice(0, 12);
    throw new AppError(
      422,
      "invoice_xml_invalid",
      "E-Rechnung nicht konform: " +
        (details.join("; ") || "Schema oder Geschäftsregeln nicht erfüllt."),
      { e_invoice: details },
    );
  }
  return invoiceReport(bytes, doc, syntax);
}
