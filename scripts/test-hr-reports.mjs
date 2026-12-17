import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = new URL(process.env.QA_ORIGIN || "http://127.0.0.1:5248");
assert.ok(["127.0.0.1", "localhost"].includes(origin.hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 850 },
  });
  const errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    localStorage.setItem("wallpanels.token", "fake");
    localStorage.setItem("wallpanels.ui-language", "ru");
  });
  const jobs = Array.from({ length: 12 }, (_, i) => ({
    id: "job" + i,
    name:
      [
        "Interior Architect",
        "Project Manager 2026",
        "Дизайнер интерьера",
        "Sales Manager",
      ][i] || "Architect " + i,
  }));
  const channels = ["work", "djinni", "target", "manual"];
  const stages = ["new", "review", "interview", "rejected"];
  const row = (key, i) => ({
    key,
    new: [4, 12, 22, 19, 24, 18, 9][i % 7],
    sent: 3 + i,
    replied: 2 + i,
    processed: 4,
    waiting: 0,
    interviews: 1,
  });
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== origin.origin) return route.abort();
    if (!u.pathname.startsWith("/api/")) return route.continue();
    const send = (json) => route.fulfill({ json });
    switch (u.pathname.slice("/api/v1".length)) {
      case "/auth/me":
        return send({
          id: "hr",
          name: "HR",
          email: "example@example.test",
          is_active: true,
          role: "user",
          owner_preview: false,
          hr_preview_pilot: true,
          workspace_preview_enabled: true,
          studio_enabled: true,
          hr_preview_sections: ["recruitment"],
          employee_pilot_enabled: true,
          employee_sections: ["tasks"],
          assignments_enabled: true,
          page_access: [
            "hr_workspace",
            "hr_preview_recruitment",
            "employee_pilot",
            "employee_pilot_tasks",
          ],
          onboarding_completed: true,
        });
      case "/employee-pilot":
        return send({
          revision: 1,
          profile: { display_name: "" },
          requests: [],
          tasks: [],
          documents: [],
          onboarding: [],
          activity: [],
        });
      case "/employee-pilot/assignments":
        return send({ people: [{ name: "Ana", id: "a" }], tasks: [] });
      case "/hr/statuses":
        return send(
          stages.map((key, i) => ({
            key,
            name_en: key,
            name_ru: [
              "Новый кандидат",
              "На рассмотрении",
              "Собеседование",
              "Отказ",
            ][i],
          })),
        );
      case "/hr/reports": {
        requests.push(u.searchParams);
        const start = Date.parse(u.searchParams.get("start")),
          end = Date.parse(u.searchParams.get("end"));
        const daily = Array.from(
          { length: (end - start) / 86400000 + 1 },
          (_, i) =>
            row(new Date(start + i * 86400000).toISOString().slice(0, 10), i),
        );
        return send({
          totals: row("total", 4),
          daily,
          jobs,
          channels,
          vacancies: jobs.map((j, i) => row(j.id, i)),
          sources: channels.map(row),
          stages: stages.map(row),
        });
      }
      default:
        return send([]);
    }
  });
  const shot = async (name) => {
    if (process.env.QA_OUT)
      await page.screenshot({
        path: process.env.QA_OUT + "/" + name + ".png",
        animations: "disabled",
        fullPage: name === "report",
      });
  };
  await page.goto(origin.origin + "/hr-preview/reports");
  await page.locator(".hrr-plot circle").first().waitFor();
  await shot("report");
  const trigger = page.locator(".hrr-filters .choice-trigger");
  const menu = page.locator(".cr-picker:visible");
  for (const [i, param] of ["vacancy", "channel", "stage"].entries()) {
    await trigger.nth(i).click();
    await menu.waitFor();
    if (i === 1) assert.equal(await menu.locator("img").count(), 3);
    if (i === 2)
      assert.ok((await menu.locator('[role="option"] svg').count()) >= 4);
    await menu.getByRole("option").first().click();
    await menu.getByRole("option").nth(1).click();
    await menu.locator(".cr-apply").click();
    await page.locator(".hrr-plot").waitFor();
    assert.equal(requests.at(-1).getAll(param).length, 2);
  }
  await page.locator(".hrr-filters .hrr-more").click();
  await page.locator(".hrr-plot").waitFor();
  assert.equal(
    await page.locator(".hrr-filters [data-filtered=true]").count(),
    0,
  );
  assert.equal(
    await page
      .locator(".hrr-grid .hrr-panel")
      .first()
      .locator(".hrr-row")
      .count(),
    5,
  );
  await page.locator(".hrr-grid .hrr-more").first().click();
  assert.equal(
    await page
      .locator(".hrr-grid .hrr-panel")
      .first()
      .locator(".hrr-row")
      .count(),
    12,
  );
  for (const width of [1360, 1024, 390]) {
    await page.setViewportSize({ width, height: 730 });
    await page.waitForTimeout(150);
    const dims = await page.evaluate(() => {
      const c = document
        .querySelector(".hrr-plot circle")
        .getBoundingClientRect();
      return [c.width, c.height, document.documentElement.scrollWidth];
    });
    assert.ok(Math.abs(dims[0] - dims[1]) < 0.1 && dims[0] > 0);
    assert.ok(dims[2] <= width);
    await trigger.nth(1).scrollIntoViewIfNeeded();
    await page.waitForTimeout(120);
    await trigger.nth(1).press("ArrowDown");
    await menu.waitFor();
    await page.waitForTimeout(200);
    assert.equal(
      await menu
        .locator(".cr-apply")
        .evaluate((el) => getComputedStyle(el).borderRadius),
      "18px",
    );
    assert.ok(
      await menu
        .getByRole("option")
        .first()
        .evaluate(
          (el) =>
            el.querySelector("img").getBoundingClientRect().x -
              el.getBoundingClientRect().x <
            60,
        ),
    );
    await shot("filters" + width);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() =>
      document.activeElement?.classList.contains("choice-trigger"),
    );
  }
  await page.setViewportSize({ width: 1360, height: 700 });
  await page.goto(origin.origin + "/employee-pilot/tasks");
  for (const label of ["Новая задача", "Поручить задачу"]) {
    if (label.startsWith("Поручить"))
      await page.getByText("Поручено коллегам").first().click();
    await page
      .locator('[data-stage="todo"] .kb-create')
      .getByText(label)
      .click();
    const modal = page.locator("dialog[open]");
    const name = modal.locator("input:not([type=file])").first();
    await name.fill("Проверка отмены");
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      modal.locator(".task-pick").click(),
    ]);
    await chooser
      .element()
      .evaluate((el) =>
        el.dispatchEvent(new Event("cancel", { bubbles: true })),
      );
    assert.ok(await modal.isVisible());
    assert.equal(await name.inputValue(), "Проверка отмены");
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
  }
  assert.deepEqual(errors, []);
  console.log("HR reports and file cancellation OK");
} finally {
  await browser.close();
}
