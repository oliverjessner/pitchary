import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmod,
  copyFile,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  stageJavaRuntime,
  writeJavaProvenance,
} from "../scripts/bundle-invoice-validator.js";

test(
  "repeated desktop resource copies preserve owner write access without changing the extracted JRE",
  {
    skip: process.platform === "win32",
  },
  async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "pitchary-java-copy-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const source = path.join(directory, "extracted");
    const staged = path.join(directory, "runtime/java");
    const fixtures = [
      ["Contents/Home/lib/server/classes_nocoops.jsa", 0o444],
      ["Contents/Home/bin/java", 0o555],
      ["Contents/Home/legal/java.base/LICENSE", 0o440],
      ["Contents/Info.plist", 0o640],
    ];
    for (const [name, mode] of fixtures) {
      const file = path.join(source, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, name);
      await chmod(file, mode);
    }

    await stageJavaRuntime(source, staged);
    for (const [name, mode] of fixtures) {
      const resource = path.join(staged, name);
      const target = path.join(directory, "target/debug/runtime/java", name);
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(resource, target);
      await copyFile(resource, target);
      assert.equal((await stat(path.join(source, name))).mode & 0o777, mode);
      assert.equal((await stat(resource)).mode & 0o777, mode | 0o200);
      assert.equal((await stat(target)).mode & 0o777, mode | 0o200);
      assert.equal(await readFile(target, "utf8"), name);
    }
  },
);

test("Java provenance stays inside bundle Contents and preserves the runtime layout", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "pitchary-java-bundle-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const java = path.join(directory, "runtime/java");
  await mkdir(path.join(java, "Contents/Home/bin"), { recursive: true });
  await writeFile(path.join(java, "Contents/Home/bin/java"), "fixture runtime");
  await writeFile(
    path.join(java, "Contents/Info.plist"),
    "fixture bundle metadata",
  );
  const metadata = { version: "fixture-version", sha256: "fixture-checksum" };

  await writeJavaProvenance(java, metadata);
  assert.deepEqual(await readdir(java), ["Contents"]);
  assert.deepEqual(
    JSON.parse(
      await readFile(
        path.join(java, "Contents/Resources/PITCHARY-JAVA.json"),
        "utf8",
      ),
    ),
    metadata,
  );
  assert.equal(
    await readFile(path.join(java, "Contents/Home/bin/java"), "utf8"),
    "fixture runtime",
  );
  assert.equal(
    await readFile(path.join(java, "Contents/Info.plist"), "utf8"),
    "fixture bundle metadata",
  );
});
