import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import { xrechnungProfile } from "./invoice-xml.js";

const vendor = path.resolve(import.meta.dirname, "../../vendor/xrechnung");
const bundles = new Map();
const levels = { error: "fatal", warning: "warning", information: "other" };

function verified(file, manifest) {
  const bytes = readFileSync(path.join(vendor, file));
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    manifest.files[file],
    file,
  );
  return bytes;
}

// Build the Rust CLI's format-2 bundle from the same scenarios KoSIT executes.
// The CLI requires a separate bundle for each XML schema.
function loadBundle(syntax) {
  const manifest = JSON.parse(
    readFileSync(path.join(vendor, "PITCHARY-MANIFEST.json")),
  );
  const files = new Map();
  assert.equal(manifest.configuration, xrechnungProfile.configuration);

  const parser = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
    parseTagValue: false,
  });
  const config = parser.parse(verified("scenarios.xml", manifest)).scenarios;
  const schema = { UBL: "ubl-2.1", CII: "cii-d16b" }[syntax];
  assert.ok(schema);
  const name = "xrechnung-" + syntax.toLowerCase();
  const lines = ["format = 2"];
  function fields(values) {
    for (const [key, value] of Object.entries(values))
      lines.push(key + " = " + JSON.stringify(value));
  }
  fields({
    name,
    title: "XRechnung " + syntax,
    version: xrechnungProfile.version,
    schema,
  });
  const scenarios = config.scenario.filter((s) =>
    s.validateWithXmlSchema.resource.location.startsWith(
      "resources/" + syntax.toLowerCase() + "/",
    ),
  );
  const stylesheets = new Map();
  const checksums = {};
  const rules = new Map();
  for (const scenario of scenarios) {
    for (const { resource } of [scenario.validateWithSchematron].flat()) {
      const file = resource.location;
      if (stylesheets.has(file)) continue;
      const filename = path.basename(file);
      const id = path.basename(file, "-validation.xsl");
      const version = { EN16931: "1.3.16", XRechnung: "2.6.0" }[
        id.split("-")[0]
      ];
      assert.ok(version);
      files.set(filename, verified(file, manifest));
      checksums[id] = manifest.files[file];
      stylesheets.set(file, id);
      lines.push("", "[[stylesheet]]");
      fields({
        name: id,
        path: filename,
        sha256: manifest.files[file],
        version,
        "unflagged-assert": "fatal",
      });
    }
  }
  assert.equal(stylesheets.size, 2);
  for (const scenario of scenarios) {
    const active = [scenario.validateWithSchematron]
      .flat()
      .map(({ resource }) => stylesheets.get(resource.location));
    rules.set(scenario.name, active);
    lines.push("", "[[scenario]]");
    fields({
      name: scenario.name,
      namespaces: scenario.namespace
        .map((n) => n["@_prefix"] + "=" + n["#text"])
        .join(" "),
      match: scenario.match,
      stylesheets: active.join(" "),
    });
    const overrides = Object.groupBy(
      [scenario.createReport.customLevel ?? []].flat(),
      (entry) => entry["@_level"],
    );
    for (const [level, entries] of Object.entries(overrides)) {
      assert.ok(Object.hasOwn(levels, level));
      fields({ [levels[level]]: entries.map((e) => e["#text"]).join(" ") });
    }
  }
  files.set("bundle.toml", lines.join("\n") + "\n");
  return { name, schema, files, rules, checksums };
}

export async function prepareBundle(directory, syntax) {
  if (!bundles.has(syntax)) bundles.set(syntax, loadBundle(syntax));
  const { name, schema, files, rules, checksums } = bundles.get(syntax);
  for (const [filename, content] of files)
    await writeFile(path.join(directory, filename), content, {
      mode: 0o600,
      flag: "wx",
    });
  return { name, schema, rules, checksums };
}
