import { test, expect } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildApp } from "../../src/server/app.js";
import { openMCPDatabase } from "../../src/mcp/database.js";
import { createMCPTools } from "../../src/mcp/tools.js";
import { createMCPSession } from "../../src/mcp/transport.js";

test("persisted MCP calls flow through the real API into the activity table", async ({
  page,
}, testInfo) => {
  const folder = mkdtempSync(path.join(tmpdir(), "pitchary-mcp-browser-"));
  const filename = path.join(folder, "test.sqlite");
  let app, restricted, tools;
  try {
    app = await buildApp({ databasePath: filename });
    restricted = openMCPDatabase(filename);
    tools = createMCPTools(restricted);
    const session = createMCPSession(tools);
    const initialized = await session({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "browser-integration-test", version: "1" },
      },
    });
    expect(initialized.result.protocolVersion).toBe("2025-11-25");
    await session({ jsonrpc: "2.0", method: "notifications/initialized" });
    const name = `Persisted MCP service ${testInfo.project.name}`;
    const created = await session({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "pitchary_create_service", arguments: { name } },
    });
    expect(created.result.isError).toBe(false);
    const id = created.result.structuredContent.record.id;
    const listed = await session({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "pitchary_list_services", arguments: { search: name } },
    });
    expect(listed.result.isError).toBe(false);
    expect(listed.result.structuredContent.items[0].id).toBe(id);
    tools.close();
    tools = undefined;
    restricted.close();
    restricted = undefined;

    const origin = await app.listen({ host: "127.0.0.1", port: 0 });
    const response = await page.request.get(`${origin}/api/mcp-actions`);
    expect(response.status()).toBe(200);
    const saved = await response.json();
    expect(saved.total).toBe(2);
    expect(saved.items.map((entry) => entry.operation).sort()).toEqual([
      "read",
      "write",
    ]);
    for (const entry of saved.items) {
      expect(entry.status).toBe("success");
      expect(entry.entities).toEqual([{ type: "service", id, name }]);
    }

    await page.goto(`${origin}/#/mcp-activities`);
    const table = page.getByRole("table", {
      name: "MCP-Aktivitäten",
      exact: true,
    });
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await expect(table.getByText(name, { exact: true }).first()).toBeVisible();
    await expect(table.getByText(id, { exact: true }).first()).toBeVisible();
    await expect(
      table.getByText("Dienstleistung angelegt", { exact: true }),
    ).toBeVisible();
    await expect(
      table.getByText("Dienstleistungen gelesen", { exact: true }),
    ).toBeVisible();
    await page
      .getByLabel("Art des Aufrufs", { exact: true })
      .selectOption("write");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(table).toContainText("Dienstleistung angelegt");
    await page
      .getByLabel("Art des Aufrufs", { exact: true })
      .selectOption("read");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(table).toContainText("Dienstleistungen gelesen");
    await table.locator("summary").click();
    await expect(
      table.getByText("pitchary_list_services", { exact: true }),
    ).toBeVisible();
  } finally {
    tools?.close();
    restricted?.close();
    await app?.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
