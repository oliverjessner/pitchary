import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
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
  const paths = [
    "32x32.png",
    "128x128.png",
    "128x128@2x.png",
    "icon.icns",
    "icon.png",
    "icon.ico",
  ].map((name) => join(dir, name));
  const originals = await Promise.all(paths.map((path) => readFile(path)));
  const source = new URL("../public/assets/logo.svg", import.meta.url);
  const { data: pixels, info } = await sharp(await readFile(source))
    .ensureAlpha()
    .extractChannel("alpha")
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let y = 0; y < info.height; y++) {
    const yEdge = Math.min(y, info.height - y - 1);
    const margin = yEdge < 224 ? 224 : 1;
    assert.equal(
      pixels
        .subarray(y * info.width + margin, (y + 1) * info.width - margin)
        .every((alpha) => alpha === 255),
      true,
      "Unexpected transparency at row " + y,
    );
  }
  // Measure the tile across both center lines, allowing for antialiased edges.
  for (const [index, size] of [32, 128, 256].entries()) {
    const { data: alpha, info } = await sharp(originals[index])
      .extractChannel("alpha")
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(info.width, size);
    assert.equal(info.height, size);
    const inset = Math.round((size * 0.19) / 2);
    for (let i = 0; i < size; i++) {
      const inside = i >= inset && i < size - inset;
      assert.equal(alpha[(size / 2) * size + i] >= 128, inside);
      assert.equal(alpha[i * size + size / 2] >= 128, inside);
    }
  }
  const stamp = new Date("2020-01-01T00:00:00Z");
  for (const path of paths) await utimes(path, stamp, stamp);
  await syncIcons(dir);
  for (const [index, path] of paths.entries()) {
    assert.deepEqual(await readFile(path), originals[index]);
    assert.equal((await stat(path)).mtimeMs, stamp.getTime());
  }
});
