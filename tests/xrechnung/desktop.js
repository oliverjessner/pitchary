import assert from "node:assert/strict";
import {
  copyFileSync,
  cpSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { bundleInvoiceValidator } from "../../scripts/bundle-invoice-validator.js";
import { root } from "../../scripts/desktop-common.js";
import { invoiceSnapshot } from "../fixtures/invoice-snapshot.js";

test("desktop XRechnung validation uses only the bundled Rust executable", async (t) => {
  const directory = mkdtempSync(path.join(root, ".desktop-xrechnung-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const runtime = path.join(directory, "runtime");
  const app = path.join(runtime, "app");
  bundleInvoiceValidator(runtime);
  const resources = readdirSync(runtime, { recursive: true });
  assert.deepEqual(
    resources.filter((file) => /^(java|.*\.jar)$/i.test(path.basename(file))),
    [],
  );
  const size = resources.reduce((bytes, file) => {
    const stat = statSync(path.join(runtime, file));
    return bytes + (stat.isFile() ? stat.size : 0);
  }, 0);
  t.diagnostic("Staged validator, rules and licenses (bytes) " + size);

  for (const name of ["src", "public"])
    cpSync(path.join(root, name), path.join(app, name), { recursive: true });
  copyFileSync(path.join(root, "package.json"), path.join(app, "package.json"));

  const business = pathToFileURL(path.join(app, "src/business") + path.sep);
  const validation = new URL("invoice-validation.js", business);
  const { AppError } = await import(new URL("validation.js", business));
  const { createInvoiceXML } = await import(
    new URL("invoice-xml.js", business)
  );
  const { validateInvoiceXML } = await import(validation);
  const invoice = createInvoiceXML(invoiceSnapshot());
  assert.equal((await validateInvoiceXML(invoice)).valid, true);
  const invalid = invoice
    .toString()
    .replace(/<cbc:BuyerReference>[^<]+<\/cbc:BuyerReference>/, "");
  await assert.rejects(
    validateInvoiceXML(invalid),
    (error) =>
      error instanceof AppError &&
      error.status === 422 &&
      error.code === "invoice_xml_invalid" &&
      /BR-DE-15/.test(error.message),
  );

  // Simulate a fresh launch with a broken bundle and a working development CLI.
  rmSync(path.join(runtime, "bin/einvoice-validate"));
  const artifacts = path.join(root, "artifacts");
  symlinkSync(artifacts, path.join(app, "artifacts"), "dir");
  const originalPath = process.env.PATH;
  t.after(() => {
    process.env.PATH = originalPath;
  });
  process.env.PATH = [
    path.join(artifacts, "invoice-validator/bin"),
    originalPath,
  ].join(path.delimiter);
  const broken = await import(new URL("?missing", validation));
  await assert.rejects(
    broken.validateInvoiceXML(invoice),
    (error) =>
      error instanceof AppError &&
      error.status === 503 &&
      error.code === "invoice_validator_unavailable",
  );
});
