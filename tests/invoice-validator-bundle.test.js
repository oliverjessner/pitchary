import assert from "node:assert/strict";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { bundleInvoiceValidator } from "../scripts/bundle-invoice-validator.js";
import { root, sha256 } from "../scripts/desktop-common.js";
import { invoiceValidatorVersion } from "../src/business/invoice-xml.js";

function fixture(t) {
  const project = mkdtempSync(path.join(tmpdir(), "pitchary-validator-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const runtime = path.join(project, "runtime");
  const source = path.join(
    project,
    "artifacts/invoice-validator/bin/einvoice-validate",
  );
  const executable = path.join(runtime, "bin/einvoice-validate");
  const vendor = path.join(project, "vendor/xrechnung");
  const staged = path.join(runtime, "app/vendor/xrechnung");
  mkdirSync(path.dirname(source), { recursive: true });
  writeFileSync(source, "validator fixture", { mode: 0o555 });
  const files = {};
  for (const name of [
    "PITCHARY-SOURCES.md",
    "PITCHARY-MANIFEST.json",
    "CONFIGURATION-LICENSE",
    "scenarios.xml",
    ...readdirSync(path.join(root, "vendor/xrechnung/resources"), {
      recursive: true,
    })
      .filter((f) => f.endsWith("-validation.xsl"))
      .map((f) => path.join("resources", f)),
  ]) {
    const filename = path.join(vendor, name);
    mkdirSync(path.dirname(filename), { recursive: true });
    copyFileSync(path.join(root, "vendor/xrechnung", name), filename);
    files[name] = sha256(readFileSync(filename));
  }
  writeFileSync(path.join(vendor, "validator-1.6.3-standalone.jar"), "CI only");
  function inspect(command, args) {
    if (command === "/usr/bin/lipo") {
      assert.deepEqual(args, [executable, "-verify_arch", "arm64"]);
      return "";
    }
    assert.equal(command, executable);
    if (args[0] === "--version")
      return (
        "einvoice-validate " + invoiceValidatorVersion + "\nBuilt-in rule sets:"
      );
    assert.deepEqual(args, ["--licenses"]);
    return "embedded notices";
  }
  return {
    runtime,
    staged,
    executable,
    vendor,
    source,
    files,
    stage: (probe = inspect) => bundleInvoiceValidator(runtime, project, probe),
  };
}

test(
  "repeated desktop staging replaces Java and old rules with the writable Rust CLI and offline resources",
  { skip: process.platform === "win32" },
  (t) => {
    const { runtime, staged, executable, source, files, stage } = fixture(t);
    const java = path.join(runtime, "java");
    mkdirSync(java, { recursive: true });
    writeFileSync(path.join(java, "legacy"), "removed");
    mkdirSync(staged, { recursive: true });
    writeFileSync(
      path.join(staged, "validator-1.6.3-standalone.jar"),
      "obsolete",
    );
    stage();
    chmodSync(executable, 0o555);
    writeFileSync(path.join(staged, "stale.xsd"), "obsolete");
    stage();
    assert.ok(!existsSync(java));
    assert.equal(statSync(source).mode & 0o777, 0o555);
    assert.equal(statSync(executable).mode & 0o777, 0o755);
    assert.equal(readFileSync(executable, "utf8"), "validator fixture");
    assert.equal(
      readFileSync(path.join(runtime, "EINVOICE-LICENSES"), "utf8"),
      "embedded notices\n",
    );
    const resources = readdirSync(staged, { recursive: true }).filter((name) =>
      statSync(path.join(staged, name)).isFile(),
    );
    assert.deepEqual(resources.sort(), Object.keys(files).sort());
    for (const name of resources)
      assert.equal(
        sha256(readFileSync(path.join(staged, name))),
        files[name],
        name,
      );
  },
);

test("desktop staging rejects version drift, missing notices and changed rules", (t) => {
  const { stage, vendor } = fixture(t);
  assert.throws(
    () => stage(() => "einvoice-validate " + invoiceValidatorVersion + "1"),
    /version mismatch/,
  );
  assert.throws(
    () =>
      stage((_, args) =>
        args[0] === "--version"
          ? "einvoice-validate " + invoiceValidatorVersion
          : "",
      ),
    /Missing invoice validator licenses/,
  );
  writeFileSync(path.join(vendor, "scenarios.xml"), "<changed/>");
  assert.throws(() => stage(), /checksum mismatch: scenarios.xml/);
});
