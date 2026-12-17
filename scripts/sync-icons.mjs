import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = fileURLToPath(new URL("../", import.meta.url));

// Tauri emits the same representations in arbitrary order. Pin the layout of
// the tracked icon, keeping the legacy RGB images next to their alpha masks.
const layout = [
  "il32",
  "l8mk",
  "is32",
  "s8mk",
  "ic07",
  "ic13",
  "ic11",
  "ic09",
  "ic10",
  "ic08",
  "ic14",
  "ic12",
];

export function stableIcns(bytes) {
  if (
    bytes.length < 8 ||
    bytes.toString("latin1", 0, 4) !== "icns" ||
    bytes.readUInt32BE(4) !== bytes.length
  )
    throw new Error("Invalid ICNS header");
  const blocks = [];
  for (let offset = 8; offset < bytes.length;) {
    if (offset + 8 > bytes.length) throw new Error("Truncated ICNS block");
    const length = bytes.readUInt32BE(offset + 4);
    if (length < 8 || offset + length > bytes.length)
      throw new Error("Invalid ICNS block length");
    const type = bytes.toString("latin1", offset, offset + 4);
    const rank = layout.indexOf(type);
    blocks.push({
      rank: rank < 0 ? layout.length : rank,
      bytes: bytes.subarray(offset, offset + length),
    });
    offset += length;
  }
  blocks.sort((a, b) => a.rank - b.rank || Buffer.compare(a.bytes, b.bytes));
  return Buffer.concat([
    bytes.subarray(0, 8),
    ...blocks.map((block) => block.bytes),
  ]);
}

export async function syncIcons(destination = join(root, "src-tauri/icons")) {
  const stage = await mkdtemp(join(tmpdir(), "tauri-icons-"));
  try {
    const png = join(stage, "source.png");
    // Leave room around the Dock tile while keeping the in-app SVG full size.
    const canvas = 1024;
    const inset = Math.round((canvas * (1 - 0.81)) / 2);
    const tile = canvas - 2 * inset;
    await sharp(join(root, "public/favicon.svg"))
      .resize(tile, tile, { fit: "contain", background: "transparent" })
      .extend({
        top: inset,
        bottom: inset,
        left: inset,
        right: inset,
        background: "transparent",
      })
      .png()
      .toFile(png);
    execFileSync(
      process.execPath,
      [
        join(root, "node_modules/@tauri-apps/cli/tauri.js"),
        "icon",
        png,
        "--output",
        stage,
      ],
      { cwd: root, stdio: "pipe" },
    );
    await mkdir(destination, { recursive: true });
    for (const name of [
      "32x32.png",
      "128x128.png",
      "128x128@2x.png",
      "icon.icns",
    ]) {
      const generated = await readFile(join(stage, name));
      const next = name === "icon.icns" ? stableIcns(generated) : generated;
      const target = join(destination, name);
      try {
        if (next.equals(await readFile(target))) continue;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      await writeFile(target, next);
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) await syncIcons();
