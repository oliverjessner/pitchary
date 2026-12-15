#!/usr/bin/env node
// Run only as a stand-in executable, copied into a temporary test directory.
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";

const root = dirname(process.argv[1]);
const args = process.argv.slice(2);
const emit = (event) => console.log(JSON.stringify(event));
if (args.includes("--help")) {
  console.log(
    "--ignore-user-config --ephemeral --output-schema --strict-config --json",
  );
} else if (args.includes("login") && args.includes("status")) {
  console.error("Private CLI login details");
  process.exitCode = existsSync(join(root, "logged-out")) ? 1 : 0;
} else {
  const { document } = JSON.parse(readFileSync(0, "utf8"));
  const schema = JSON.parse(
    readFileSync(args[args.indexOf("--output-schema") + 1], "utf8"),
  );
  appendFileSync(
    join(root, "calls"),
    JSON.stringify({
      args,
      document,
      schema,
      cwd: process.cwd(),
      secrets: Boolean(
        process.env.OPENAI_API_KEY ||
        process.env.CODEX_API_KEY ||
        process.env.OPENAI_BASE_URL,
      ),
    }) + "\n",
  );
  console.error("Private CLI error details");
  if (document === "fail") process.exit(1);
  if (document === "block")
    await new Promise((resolve) => setTimeout(resolve, 30000));
  if (document === "oversized") console.log(".".repeat(1024 * 1024));
  if (document === "tool")
    emit({ type: "item.started", item: { type: "command_execution" } });
  const data = {
    invoice_number: "CLI-001",
    invoice_date: "2026-03-03",
    due_date: null,
    counterparty_name: "Supplier",
    total_amount: "-100.29",
    currency: "EUR",
    tax_amount: null,
    net_amount: null,
    tags: ["SaaS"],
    extraction_notes: "",
    confidence_score: 0.9,
  };
  if (document === "extra") data.unexpected = "Private field";
  if (document === "bad") data.invoice_number = 1;
  emit({
    type: "item.completed",
    item: { type: "agent_message", text: JSON.stringify(data) },
  });
  if (document !== "partial") emit({ type: "turn.completed" });
}
