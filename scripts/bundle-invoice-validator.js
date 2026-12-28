import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { invoiceValidatorVersion } from "../src/business/invoice-xml.js";
import { capture, root, sha256 } from "./desktop-common.js";

// Only the scenarios and four official stylesheets are needed at runtime.
// The Rust CLI embeds the XML schemas. KoSIT and its JAR stay in CI.
const rules = [
  "CONFIGURATION-LICENSE",
  "scenarios.xml",
  "resources/ubl/2.1/xsl/EN16931-UBL-validation.xsl",
  "resources/cii/16b/xsl/EN16931-CII-validation.xsl",
  "resources/xrechnung/3.0.2/xsl/XRechnung-UBL-validation.xsl",
  "resources/xrechnung/3.0.2/xsl/XRechnung-CII-validation.xsl",
];

export function bundleInvoiceValidator(
  runtime,
  projectRoot = root,
  inspect = capture,
) {
  const source = path.join(
    projectRoot,
    "artifacts/invoice-validator/bin/einvoice-validate",
  );
  const executable = path.join(runtime, "bin/einvoice-validate");
  const notices = path.join(runtime, "EINVOICE-LICENSES");
  const vendor = path.join(projectRoot, "vendor/xrechnung");
  const destination = path.join(runtime, "app/vendor/xrechnung");

  // Clean previous Java bundles and replace stale copies, including read-only files.
  rmSync(path.join(runtime, "java"), { recursive: true, force: true });
  rmSync(destination, { recursive: true, force: true });
  rmSync(executable, { force: true });
  rmSync(notices, { force: true });

  if (!lstatSync(source).isFile())
    throw new Error("Expected a regular invoice validator executable.");
  mkdirSync(path.dirname(executable), { recursive: true });
  copyFileSync(source, executable);
  chmodSync(executable, 0o755);
  if (process.platform === "darwin")
    inspect("/usr/bin/lipo", [executable, "-verify_arch", "arm64"]);
  const version = inspect(executable, ["--version"]).split(/\r?\n/, 1)[0];
  if (version !== "einvoice-validate " + invoiceValidatorVersion)
    throw new Error("Bundled invoice validator version mismatch.");
  const licenses = inspect(executable, ["--licenses"], {
    maxBuffer: 8 * 1024 * 1024,
  });
  if (!licenses.trim()) throw new Error("Missing invoice validator licenses.");
  writeFileSync(notices, licenses + "\n");

  mkdirSync(destination, { recursive: true });
  for (const name of ["PITCHARY-MANIFEST.json", "PITCHARY-SOURCES.md"])
    copyFileSync(path.join(vendor, name), path.join(destination, name));
  const manifest = JSON.parse(
    readFileSync(path.join(destination, "PITCHARY-MANIFEST.json"), "utf8"),
  );
  for (const name of rules) {
    const bytes = readFileSync(path.join(vendor, name));
    if (sha256(bytes) !== manifest.files[name])
      throw new Error("Invoice resource checksum mismatch: " + name);
    const target = path.join(destination, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
}
