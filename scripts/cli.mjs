import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { openMCPDatabase } from "../src/mcp/database.js";
import { createMCPTools } from "../src/mcp/tools.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: "boolean", short: "h" },
    version: { type: "boolean", short: "V" },
    database: { type: "string" },
  },
});
if (values.version) {
  console.log(
    JSON.parse(readFileSync(new URL("../package.json", import.meta.url)))
      .version,
  );
} else if (values.help || !positionals.length) {
  console.log(
    "Usage: npm run cli -- --database /absolute/path/pitchary.sqlite list | <read-only-tool> [JSON]",
  );
} else {
  const [name, raw = "{}", ...extra] = positionals;
  if (extra.length) throw new Error("Provide one JSON arguments object.");
  const db = openMCPDatabase(values.database ?? process.env.DATABASE_PATH);
  let tools;
  try {
    tools = createMCPTools(db);
    const available = tools
      .list()
      .filter((tool) => tool.annotations.readOnlyHint);
    if (name === "list") console.log(JSON.stringify(available, null, 2));
    else {
      if (!available.some((tool) => tool.name === name))
        throw new Error("Unknown or non-read-only tool.");
      const result = await tools.call(name, JSON.parse(raw));
      console.log(JSON.stringify(result.structuredContent, null, 2));
      if (result.isError) process.exitCode = 1;
    }
  } finally {
    tools?.close();
    db.close();
  }
}
