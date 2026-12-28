import { execFileSync } from "node:child_process";
import path from "node:path";
import { invoiceValidatorVersion } from "../src/business/invoice-xml.js";

const toolchain = "1.99.1";
const destination = path.resolve(
  import.meta.dirname,
  "../artifacts/invoice-validator",
);
const binary = path.join(
  destination,
  "bin",
  process.platform === "win32" ? "einvoice-validate.exe" : "einvoice-validate",
);

function installed() {
  try {
    const version = execFileSync(binary, ["--version"], {
      encoding: "utf8",
      timeout: 10000,
    }).split(/\r?\n/, 1)[0];
    return version === "einvoice-validate " + invoiceValidatorVersion;
  } catch {
    return false;
  }
}

// Keep the validator's newer compiler isolated from the Tauri toolchain.
// Only the explicit setup/build step needs network access.
if (!installed()) {
  execFileSync(
    "rustup",
    [
      "toolchain",
      "install",
      toolchain,
      "--profile",
      "minimal",
      "--no-self-update",
    ],
    { stdio: "inherit" },
  );
  execFileSync(
    "cargo",
    [
      "+" + toolchain,
      "install",
      "--locked",
      "--no-default-features",
      "--root",
      destination,
      "--version",
      "=" + invoiceValidatorVersion,
      "einvoice-cli",
    ],
    { stdio: "inherit" },
  );
  if (!installed())
    throw new Error("Unexpected einvoice-validate version after installation.");
}
console.log("Ready: einvoice-validate " + invoiceValidatorVersion);
