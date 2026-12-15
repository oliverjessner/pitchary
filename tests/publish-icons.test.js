import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stableIcns, syncIcons } from "../scripts/sync-icons.mjs";

test("ICNS normalization preserves the tracked layout and all image bytes", async () => {
  const icon = await readFile(
    new URL("../src-tauri/icons/icon.icns", import.meta.url),
  );
  const firstEnd = 8 + icon.readUInt32BE(12);
  const shuffled = Buffer.concat([
    icon.subarray(0, 8),
    icon.subarray(firstEnd),
    icon.subarray(8, firstEnd),
  ]);
  assert.deepEqual(stableIcns(shuffled), icon);
  assert.deepEqual(stableIcns(icon), icon);
  shuffled[shuffled.length - 1] ^= 1;
  assert.notDeepEqual(stableIcns(shuffled), icon);
});

test("ICNS normalization rejects malformed block lengths", () => {
  const icon = Buffer.from("icns\0\0\0\x10ic07\0\0\0\0", "latin1");
  assert.throws(() => stableIcns(icon), /block length/);
  icon.writeUInt32BE(9, 12);
  assert.throws(() => stableIcns(icon), /block length/);
  assert.throws(() => stableIcns(icon.subarray(0, 12)), /header/);
});

test("repeated desktop preparation leaves generated icons untouched", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pitchary-icons-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await syncIcons(dir);
  const paths = ["32x32.png", "128x128.png", "128x128@2x.png", "icon.icns"].map(
    (name) => join(dir, name),
  );
  const originals = await Promise.all(paths.map((path) => readFile(path)));
  const stamp = new Date("2020-01-01T00:00:00Z");
  for (const path of paths) await utimes(path, stamp, stamp);
  await syncIcons(dir);
  for (const [index, path] of paths.entries()) {
    assert.deepEqual(await readFile(path), originals[index]);
    assert.equal((await stat(path)).mtimeMs, stamp.getTime());
  }
});
