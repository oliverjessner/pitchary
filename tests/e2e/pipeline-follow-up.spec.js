import { test, expect } from "@playwright/test";

test("the Follow-up badge appears only after five full days in Open, even without reloading", async ({
  page,
  request,
}, testInfo) => {
  const now = new Date("2026-12-16T12:00:00Z");
  await page.clock.install({ time: new Date(now.getTime() - 60000) });
  await page.clock.pauseAt(now);
  const sample = (
    await (await request.get("/api/customer-services")).json()
  ).find((r) => r.status === "open");
  const since = "2026-12-11T12:00:00.000Z";
  const row = {
    ...sample,
    created_at: "2026-01-01T10:00:00.000Z",
    updated_at: now.toISOString(),
    status_since: since,
  };
  const older = { ...row, status_since: "2026-12-11T11:59:59.999Z" };
  await page.route("**/api/customer-services?*", (route) => {
    const archived =
      new URL(route.request().url()).searchParams.get("archived") === "true";
    return route.fulfill({
      json: archived
        ? [
            {
              ...older,
              archived_at: now.toISOString(),
              service_name: "Archived",
            },
          ]
        : [
            { ...older, service_name: "Earlier" },
            { ...row, service_name: "Exactly five" },
            {
              ...row,
              service_name: "Recent",
              status_since: "2026-12-16T11:59:00Z",
            },
            { ...older, service_name: "Pitched", status: "pitched" },
          ],
    });
  });
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/#/pipeline");
  await page.locator("[data-oj-sidebar-toggle]").click();
  const badge = (label) =>
    page
      .locator(".offer-card")
      .filter({ hasText: label })
      .getByText("Follow-up", { exact: true });
  await expect(badge("Earlier")).toBeVisible();
  for (const label of ["Exactly five", "Recent", "Pitched"])
    await expect(badge(label)).toBeHidden();
  await page.clock.runFor(1);
  await expect(badge("Exactly five")).toBeVisible();
  await expect(badge("Recent")).toBeHidden();
  await expect(badge("Pitched")).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("open-follow-up.png") });
  await page.getByLabel("Ansicht", { exact: true }).selectOption("true");
  await expect(page.getByText("Archived", { exact: true })).toBeVisible();
  await expect(badge("Archived")).toBeHidden();
});
