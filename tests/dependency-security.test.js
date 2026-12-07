import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

test("the static-file matcher cannot poison later case-sensitive matches through __proto__ options", () => {
  const staticRequire = createRequire(import.meta.resolve("@fastify/static"));
  const globRequire = createRequire(staticRequire.resolve("glob"));
  const { minimatch } = globRequire("minimatch");
  const filename = "PITCHARY-SECURITY-CACHE.TXT";
  const pattern = "pitchary-security-cache.txt";
  assert.equal(
    minimatch("PITCHARY-CONTROL.TXT", "pitchary-control.txt"),
    false,
  );
  minimatch(filename, pattern, JSON.parse('{"__proto__":{"nocase":true}}'));
  assert.equal(minimatch(filename, pattern), false);
  assert.equal(minimatch(filename, pattern, { nocase: true }), true);
  assert.equal(minimatch(filename, pattern), false);
});

test("the desktop lockfile resolves Cookie releases with fork-safe private-cookie nonces", () => {
  const lock = readFileSync(
    new URL("../src-tauri/Cargo.lock", import.meta.url),
    "utf8",
  );
  const cookies = lock
    .split("[[package]]")
    .filter((entry) => /^name = "cookie"$/m.test(entry));
  assert.ok(cookies.length > 0);
  for (const entry of cookies) {
    const version = entry.match(/^version = "(\d+\.\d+\.\d+)"$/m)?.[1];
    assert.ok(version, "Cookie has a valid locked version");
    const [major, minor, patch] = version.split(".").map(Number);
    assert.ok(
      major > 0 || minor > 18 || (minor === 18 && patch >= 3),
      `Cookie ${version} must be updated to 0.18.3 or newer`,
    );
  }
});
