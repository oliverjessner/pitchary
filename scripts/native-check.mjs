import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const [mode, ...extra] = process.argv.slice(2);
if (!["build", "test", "clippy"].includes(mode)) {
  throw new Error(
    "Usage: node scripts/native-check.mjs build|test|clippy [cargo arguments]",
  );
}

// Checking native code does not need production resource bundles. In
// particular, do not run desktop:prepare: it also synchronizes source versions
// and regenerates icons, and requires the release PDF, OCR and invoice validation tools.
const env = {
  ...process.env,
  TAURI_CONFIG: JSON.stringify({ bundle: { resources: [] } }),
};
let runtime;
try {
  if (mode === "test") {
    runtime = await mkdtemp(path.join(tmpdir(), "pitchary-native-check-"));
    await mkdir(path.join(runtime, "bin"));
    await symlink(process.execPath, path.join(runtime, "bin/node"), "file");
    await symlink(root, path.join(runtime, "app"), "dir");
    env.PITCHARY_TEST_RUNTIME = runtime;
    env.PITCHARY_TEST_NODE = process.execPath;
  }
  const result = spawnSync(
    "cargo",
    [mode, "--locked", "--manifest-path", "src-tauri/Cargo.toml", ...extra],
    { cwd: root, env, stdio: "inherit" },
  );
  if (result.error) throw result.error;
  if (result.signal)
    throw new Error(`cargo ${mode} stopped by ${result.signal}`);
  process.exitCode = result.status ?? 1;
} finally {
  if (runtime) await rm(runtime, { recursive: true, force: true });
}
