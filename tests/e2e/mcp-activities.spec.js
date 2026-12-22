import { resizeBeforeNavigation } from "./viewport.js";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const id = (number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const hostile = '<img src=x onerror="window.mcpInjected=true">';
const log = (index, values = {}) => ({
  id: id(index),
  created_at: "2026-12-11T09:05:06.000Z",
  tool_name: "pitchary_create_customer",
  operation: "write",
  status: "success",
  duration_ms: 12,
  entities: [
    { type: "customer", id: id(100 + index), name: `Test medium ${index}` },
  ],
  details: { action: "create_customer" },
  error_code: null,
  error_message: null,
  ...values,
});

const representative = [
  log(1, { entities: [{ type: "customer", id: id(101), name: hostile }] }),
  log(2, {
    tool_name: "pitchary_update_person",
    details: { action: "update_person", fields: ["phone", "position"] },
  }),
  log(3, {
    tool_name: "pitchary_archive_offers",
    status: "partial",
    entities: [
      { type: "offer", id: id(103) },
      { type: "offer", id: id(104) },
    ],
    details: {
      action: "archive_offers",
      counts: { total: 2, changed: 1, skipped: 1, unchanged: 0 },
      results: [
        { offer_id: id(103), outcome: "archived", reasons: [] },
        { offer_id: id(104), outcome: "skipped", reasons: ["open_follow_up"] },
      ],
    },
  }),
  log(4, {
    tool_name: "pitchary_archive_offers",
    status: "error",
    error_code: "batch_skipped",
    error_message: "No selected records could be changed.",
    details: {
      action: "archive_offers",
      counts: { total: 1, changed: 0, skipped: 1, unchanged: 0 },
      results: [
        { offer_id: id(104), outcome: "skipped", reasons: ["billing_missing"] },
      ],
    },
  }),
  log(5, {
    tool_name: "pitchary_archive_offers",
    status: "noop",
    details: {
      action: "archive_offers",
      counts: { total: 1, changed: 0, skipped: 0, unchanged: 1 },
      results: [
        { offer_id: id(105), outcome: "already_archived", reasons: [] },
      ],
    },
  }),
  log(6, {
    tool_name: "pitchary_list_customers",
    operation: "read",
    details: { action: "list_customers", counts: { returned: 1, total: 1 } },
  }),
  log(7, {
    tool_name: "future_tool",
    status: "error",
    error_code: "future_error",
    error_message: hostile,
    entities: [],
    details: { action: "tool_call" },
  }),
  log(8, {
    tool_name: "pitchary_add_offer_note",
    details: { action: "add_offer_note", record_id: id(508) },
  }),
  log(9, { tool_name: "future_tool", details: { action: "tool_call" } }),
];

async function checkTableScroll(page) {
  const region = page.locator(".mcp-activities-table");
  const pagination = page.locator("#main .oj-pagination");
  const filters = page.locator(".mcp-activity-filters");
  const column = region.locator("th").first();
  await page.evaluate(() => document.fonts.ready);
  await expect(region).toHaveCSS("overflow-y", "auto");
  await expect(pagination).toBeInViewport({ ratio: 0.99 });
  const top = async (node) => (await node.boundingBox()).y;
  const positions = () => Promise.all([filters, column, pagination].map(top));
  const before = await positions();
  await region.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  expect(await region.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await expect(region.locator("tbody tr").last()).toBeInViewport();
  const after = await positions();
  for (const [index, y] of after.entries())
    expect(Math.abs(y - before[index])).toBeLessThan(1);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollHeight - innerHeight,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  await region.evaluate((node) => {
    node.scrollTop = 0;
  });
}

test("MCP activity table filters, paginates, translates and safely discloses actual outcomes", async ({
  page,
}, testInfo) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const calls = [];
  let language = "de";
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { language } }),
  );
  const entries = [
    ...representative,
    ...Array.from({ length: 48 }, (_, index) => log(10 + index)),
  ];
  await page.route("**/api/mcp-actions?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    calls.push(Object.fromEntries(query));
    const selected = entries.filter(
      (entry) =>
        (!query.get("status") || entry.status === query.get("status")) &&
        (!query.get("operation") || entry.operation === query.get("operation")),
    );
    const limit = Number(query.get("limit"));
    const offset = Number(query.get("offset"));
    return route.fulfill({
      json: {
        items: selected.slice(offset, offset + limit),
        total: selected.length,
        limit,
        offset,
        next_offset: offset + limit < selected.length ? offset + limit : null,
      },
    });
  });
  await page.goto("/#/mcp-activities");
  await expect(
    page.getByRole("heading", { name: "MCP-Aktivitäten", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('.oj-sidebar-nav a[aria-current="page"]'),
  ).toHaveText("MCP-Aktivitäten");
  const table = page.getByRole("table", {
    name: "MCP-Aktivitäten",
    exact: true,
  });
  await expect(table.locator("tbody tr")).toHaveCount(50);
  await checkTableScroll(page);
  expect(calls[0]).toEqual({ limit: "50", offset: "0" });
  await expect(table.locator("thead th")).toHaveText([
    "Zeitpunkt",
    "Aktion",
    "Betroffener Datensatz",
    "Ergebnis",
    "Dauer",
    "Details",
  ]);
  await expect(table.locator("tbody tr").first()).toContainText("10:05:06");
  await expect(table.getByText(hostile, { exact: true }).first()).toBeVisible();
  await expect(
    table.getByText("Person bearbeitet: Telefon, Position", { exact: true }),
  ).toBeVisible();
  await expect(
    table.getByText("1 Angebot archiviert, 1 übersprungen", { exact: true }),
  ).toBeVisible();
  await expect(
    table.getByText("0 Angebote archiviert, 1 übersprungen", { exact: true }),
  ).toBeVisible();
  await expect(
    table.getByText("Keine Änderung: Angebot bereits archiviert", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    table.getByText("MCP-Aktion ausgeführt", { exact: true }),
  ).toBeVisible();
  const partial = table.locator("tbody tr").nth(2);
  await partial.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(partial.locator("details")).toHaveAttribute("open", "");
  await expect(
    partial.getByText("Offenes Follow-up vorhanden", { exact: true }),
  ).toBeVisible();
  await expect(
    partial.getByText("pitchary_archive_offers", { exact: true }),
  ).toBeVisible();
  await partial.locator("summary").press("Enter");
  const note = table.locator("tbody tr").nth(7);
  await note.locator("summary").click();
  await expect(note.getByText(id(508), { exact: true })).toBeVisible();
  await note.locator("summary").click();
  const failed = table.locator("tbody tr").nth(6);
  await failed.locator("summary").click();
  await expect(failed.getByText(hostile, { exact: true })).toBeVisible();
  await expect(page.locator("#main img, #main script")).toHaveCount(0);
  expect(await page.evaluate(() => window.mcpInjected)).toBeUndefined();
  await failed.locator("summary").click();
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.locator(".mcp-activities-table").evaluate((node) => {
    node.scrollTop = 0;
    node.scrollLeft = 0;
  });
  await page.screenshot({
    path: testInfo.outputPath("mcp-activities-desktop.png"),
    fullPage: false,
  });
  const next = page.getByRole("button", { name: "Nächste Seite", exact: true });
  await next.click();
  await expect(table.locator("tbody tr")).toHaveCount(7);
  await expect(
    page.getByText("Einträge 51–57 von 57", { exact: true }),
  ).toBeVisible();
  await expect(next).toBeDisabled();
  await expect(
    page.getByRole("region", { name: "MCP-Aktivitäten", exact: true }),
  ).toBeFocused();
  await page
    .getByRole("button", { name: "Vorherige Seite", exact: true })
    .click();
  await expect(table.locator("tbody tr")).toHaveCount(50);
  await page.getByLabel("Ergebnis", { exact: true }).selectOption("error");
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await page
    .getByLabel("Art des Aufrufs", { exact: true })
    .selectOption("read");
  await expect(
    page.getByText("Keine MCP-Aktivitäten für diese Filter gefunden.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(calls.at(-1)).toMatchObject({
    status: "error",
    operation: "read",
    offset: "0",
  });
  await page.getByLabel("Ergebnis", { exact: true }).selectOption("");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  const before = calls.length;
  await page
    .getByRole("button", { name: "Aktualisieren", exact: true })
    .click();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  expect(calls.length).toBe(before + 1);

  language = "en";
  await resizeBeforeNavigation(page, { width: 390, height: 900 });
  await page.reload();
  const englishTable = page.getByRole("table", {
    name: "MCP activities",
    exact: true,
  });
  await expect(englishTable.locator("tbody tr")).toHaveCount(50);
  await checkTableScroll(page);
  await expect(
    englishTable.getByText("Person edited: Phone, Position", { exact: true }),
  ).toBeVisible();
  await expect(
    englishTable.getByText("No change: offer already archived", {
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  const container = page.getByRole("region", {
    name: "MCP activities",
    exact: true,
  });
  expect(
    await container.evaluate((node) => node.scrollWidth > node.clientWidth),
  ).toBe(true);
  await container.focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => container.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(0);
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(() => container.evaluate((node) => node.scrollLeft))
    .toBe(0);
  await page.locator("#main").evaluate((node) => node.scrollIntoView());
  await page.screenshot({
    path: testInfo.outputPath("mcp-activities-narrow.png"),
    fullPage: false,
  });
  expect(errors).toEqual([]);
});

test("MCP activity loading, empty and error states allow retry", async ({
  page,
}, testInfo) => {
  let state = "loading";
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { language: "de" } }),
  );
  await page.route("**/api/mcp-actions?*", async (route) => {
    if (state === "loading") await pending;
    if (state === "error")
      return route.fulfill({
        status: 503,
        json: { error: { message: "Test error" } },
      });
    return route.fulfill({
      json: { items: [], total: 0, limit: 50, offset: 0, next_offset: null },
    });
  });
  await page.goto("/#/mcp-activities");
  await expect(
    page.getByText("MCP-Aktivitäten werden geladen …", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Aktualisieren", exact: true }),
  ).toBeDisabled();
  state = "empty";
  release();
  await expect(
    page.getByText("Noch keine MCP-Aktivitäten vorhanden.", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("mcp-activities-empty.png"),
    fullPage: false,
  });
  state = "error";
  await page
    .getByRole("button", { name: "Aktualisieren", exact: true })
    .click();
  await expect(page.getByRole("alert")).toHaveText(
    "MCP-Aktivitäten konnten nicht geladen werden.",
  );
  await page.screenshot({
    path: testInfo.outputPath("mcp-activities-error.png"),
    fullPage: false,
  });
  state = "empty";
  await page.getByRole("button", { name: "Erneut laden", exact: true }).click();
  await expect(
    page.getByText("Noch keine MCP-Aktivitäten vorhanden.", { exact: true }),
  ).toBeVisible();
});
