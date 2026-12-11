import { test, expect } from "@playwright/test";

test("planned follow-ups show a date without a time and complete only through their own action", async ({
  page,
  request,
}, testInfo) => {
  const suffix = testInfo.project.name;
  const customerResponse = await request.post("/api/customers", {
    data: { name: `Follow-up medium ${suffix}` },
  });
  expect(customerResponse.status()).toBe(201);
  const customer = await customerResponse.json();
  const serviceResponse = await request.post("/api/services", {
    data: { name: `Follow-up pitch ${suffix}` },
  });
  expect(serviceResponse.status()).toBe(201);
  const service = await serviceResponse.json();
  const offerResponse = await request.post("/api/customer-services", {
    data: {
      customer_id: customer.id,
      service_id: service.id,
      current_offered_price_minor: 42000,
    },
  });
  expect(offerResponse.status()).toBe(201);
  const offer = await offerResponse.json();
  const pitchedResponse = await request.post(
    `/api/customer-services/${offer.id}/status`,
    { data: { status: "pitched" } },
  );
  expect(pitchedResponse.status()).toBe(200);
  const pitched = await pitchedResponse.json();
  const note = "Ask about the existing pitch <img src=x onerror=alert(1)>";
  const planResponse = await request.post(
    `/api/customer-services/${offer.id}/follow-ups`,
    { data: { due_at: "2026-01-21", note } },
  );
  expect(planResponse.status()).toBe(201);
  const plan = await planResponse.json();

  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`/#/relationships/${offer.id}`);
  const plans = page.getByRole("list", {
    name: "Geplante Follow-ups",
    exact: true,
  });
  await expect(plans).toBeVisible();
  await expect(plans.getByText(note, { exact: true })).toBeVisible();
  await expect(plans.locator('time[datetime="2026-01-21"]')).toBeVisible();
  await expect(plans.locator("time")).not.toContainText(/\d{1,2}:\d{2}/);
  await expect(plans.getByText("Geplant", { exact: true })).toBeVisible();
  await expect(page.locator(".timeline")).not.toContainText(note);
  await expect(page.locator(".timeline").getByRole("listitem")).toHaveCount(
    pitched.history.length + pitched.activities.length,
  );
  await expect(plans.locator("img")).toHaveCount(0);

  await page.reload();
  await expect(plans.getByText("Geplant", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 1000 });
  await expect(
    plans.getByRole("button", { name: "Follow-up erledigen", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("planned-follow-ups.png"),
    fullPage: true,
  });
  await plans
    .getByRole("button", { name: "Follow-up erledigen", exact: true })
    .click();
  await expect(plans.getByText(/^Erledigt am /)).toBeVisible();
  await expect(
    plans.getByRole("button", { name: "Follow-up erledigen", exact: true }),
  ).toHaveCount(0);

  const saved = await (
    await request.get(`/api/customer-services/${offer.id}`)
  ).json();
  expect(saved.planned_follow_ups[0].id).toBe(plan.id);
  expect(saved.planned_follow_ups[0].completed_at).not.toBeNull();
  expect(saved.planned_follow_ups[0].due_at).toBe("2026-01-21");
  expect(saved.status).toBe(pitched.status);
  expect(saved.history).toEqual(pitched.history);
  expect(saved.activities).toEqual(pitched.activities);
  expect(saved.current_offered_price_minor).toBe(
    pitched.current_offered_price_minor,
  );
  expect(saved.updated_at).toBe(pitched.updated_at);
  expect(errors).toEqual([]);
});
