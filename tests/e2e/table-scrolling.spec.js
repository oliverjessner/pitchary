import { test, expect } from "@playwright/test";

const records = Array.from({ length: 48 }, (_, index) => ({
  id: String(index),
  name: "Eintrag " + index,
  created_at: "2026-12-01T10:00:00Z",
  tags: [],
  customer_id: "company",
  customer_name: "Firma",
  customer_tags: [],
  customer_type: "lead",
}));

async function checkScroll(page, region) {
  const filters = page.locator("#main > :is(.filters, .finance-filters)");
  const column = region.locator("thead th").first();
  await expect(region).toHaveCSS("overflow-y", "auto");
  await expect(filters).toBeInViewport({ ratio: 0.99 });
  const top = async (item) => (await item.boundingBox()).y;
  const headerTop = await top(column);
  const filterTop = await top(filters);
  await region.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  expect(await region.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await expect(region.locator("tbody tr").last()).toBeInViewport();
  expect(Math.abs((await top(column)) - headerTop)).toBeLessThan(1);
  expect(await top(filters)).toBe(filterTop);
  const layout = await page.locator("#main").evaluate((main) => ({
    pageOverflow: document.documentElement.scrollHeight - innerHeight,
    mainOverflow: main.scrollHeight - main.clientHeight,
    widthOverflow: document.documentElement.scrollWidth - innerWidth,
    bottom: innerHeight - main.lastElementChild.getBoundingClientRect().bottom,
    padding: parseFloat(getComputedStyle(main).paddingBottom),
  }));
  expect(layout.pageOverflow).toBeLessThanOrEqual(1);
  expect(layout.mainOverflow).toBeLessThanOrEqual(1);
  expect(layout.widthOverflow).toBeLessThanOrEqual(1);
  expect(layout.bottom).toBeCloseTo(layout.padding, 0);
}

const views = ["customers", "employees", "services", "revenue", "payable"];
for (const view of views) {
  test(`${view} scrolls inside the table and keeps controls visible`, async ({
    page,
  }) => {
    const invoices = view === "revenue" || view === "payable";
    if (invoices) {
      await page.clock.install();
      await page.route("**/api/finance/invoices?*", (route) =>
        route.fulfill({
          json: {
            items: records.map(({ id }) => ({
              id,
              category: view,
              invoice_number: "R-" + id,
              invoice_date: "2026-12-01",
              counterparty_name: "Firma " + id,
              status: "open",
              total_amount_minor: 10000,
              currency: "EUR",
            })),
          },
        }),
      );
      await page.route("**/api/finance/creation/drafts*", (route) =>
        route.fulfill({
          json: records.map(({ id, name }) => ({ id, subject: name })),
        }),
      );
    } else {
      await page.route(`**/api/${view}?*`, (route) =>
        route.fulfill({ json: records }),
      );
    }
    const path = invoices ? "invoices?category=" + view : view;
    await page.goto("/#/" + path);
    const region = page.locator(".table-results > .oj-table-container");
    await expect(region.locator("tbody tr")).toHaveCount(records.length);
    await page.evaluate(() => document.fonts.ready);
    await checkScroll(page, region);
    if (invoices) {
      const before = await region.evaluate((node) => node.scrollTop);
      const oldTable = await region.elementHandle();
      await page.clock.fastForward(10001);
      await page.waitForFunction((node) => !node.isConnected, oldTable);
      expect(await region.evaluate((node) => node.scrollTop)).toBe(before);
    }
    await page.setViewportSize({ width: 360, height: 560 });
    await expect(page.locator("[data-oj-sidebar-toggle]")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await checkScroll(page, region);
    if (view === "revenue") {
      const drafts = page.locator(".invoice-drafts");
      await expect(drafts).toBeInViewport({ ratio: 0.99 });
      await drafts.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      await expect(drafts.locator("tbody tr").last()).toBeInViewport();
    }
  });
}
