import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkSyntax, checkVersions } from "../scripts/dev-checks.mjs";

test("Tauri waits for desktop resources before starting the development build", () => {
  const config = JSON.parse(
    readFileSync(
      new URL("../src-tauri/tauri.conf.json", import.meta.url),
      "utf8",
    ),
  );
  const hook = config.build.beforeDevCommand;
  assert.equal(hook.script, "node scripts/prepare-desktop.js");
  assert.equal(hook.wait, true);
});

function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "dev checks "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (filename, value) => {
    mkdirSync(path.dirname(path.join(root, filename)), { recursive: true });
    writeFileSync(
      path.join(root, filename),
      typeof value === "string" ? value : JSON.stringify(value),
    );
  };
  write("package.json", { name: "example", version: "1.2.3", type: "module" });
  write("package-lock.json", {
    version: "1.2.3",
    packages: { "": { version: "1.2.3" } },
  });
  write("src-tauri/tauri.conf.json", { version: "1.2.3" });
  write(
    "src-tauri/Cargo.toml",
    '[package]\nname = "example"\nversion = "1.2.3"\n\n[dependencies]\nother = "9"\n',
  );
  write(
    "src-tauri/Cargo.lock",
    '[[package]]\nname = "example"\nversion = "1.2.3"\n\n[[package]]\nname = "example"\nversion = "9.0.0"\nsource = "registry+https://example.test"\n',
  );
  return { root, write };
}

test("version checks support a Tauri package.json reference and the local Cargo package", (t) => {
  const { root, write } = fixture(t);
  assert.equal(checkVersions(root), "1.2.3");
  write("src-tauri/tauri.conf.json", { version: "../package.json" });
  assert.equal(checkVersions(root), "1.2.3");
  write("src-tauri/tauri.conf.json", { version: "../../outside.json" });
  assert.throws(() => checkVersions(root), /inside the repository/);
});

test("a mismatched lockfile fails without synchronizing or rewriting sources", (t) => {
  const { root, write } = fixture(t);
  write("package-lock.json", {
    version: "1.2.3",
    packages: { "": { version: "1.2.2" } },
  });
  const before = readFileSync(path.join(root, "package-lock.json"), "utf8");
  assert.throws(() => checkVersions(root), /root package version differs/);
  assert.equal(
    readFileSync(path.join(root, "package-lock.json"), "utf8"),
    before,
  );
});

test("syntax checks include untracked source files and exclude vendored code", (t) => {
  const { root, write } = fixture(t);
  const git = spawnSync("git", ["init", "--quiet"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(git.status, 0, git.stderr);
  write("src/valid file.js", "export const value = 42;\n");
  write("src/vendor/invalid.js", "export const = ;\n");
  assert.equal(checkSyntax(root), 1);
  write("src/broken.js", "export const = ;\n");
  assert.throws(
    () => checkSyntax(root),
    /JavaScript syntax failed.*src\/broken.js/,
  );
});

test("the command exits unsuccessfully for invalid versions", (t) => {
  const { root, write } = fixture(t);
  write(
    "src-tauri/Cargo.toml",
    '[package]\nname = "example"\nversion = "1.2.2"\n',
  );
  const result = spawnSync(
    process.execPath,
    [path.resolve("scripts/dev-checks.mjs"), "versions", root],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Cargo.toml version differs/);
});
