import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async write([item]) {
          const blob = await item.getType("image/png");
          const reader = new FileReader();
          window.chartData = await new Promise((resolve) => {
            reader.onload = () => resolve(reader.result.split(",")[1]);
            reader.readAsDataURL(blob);
          });
        },
      },
    });

    localStorage.setItem("wallpanels.token", "fake");
    localStorage.setItem("wallpanels.ui-language", "ru");
  });
  let spike = false,
    cards = [];
  let record;
  const jobs = Array.from({ length: 12 }, (_, i) => ({
    id: "job" + i,
    count: [1382, 153, 7, 0][i] ?? i,
    name:
      [
        "Interior Architect",
        "Project Manager 2026",
        "Дизайнер интерьера",
        "Sales Manager",
      ][i] || "Architect " + i,
  }));
  const channels = ["work", "djinni", "target", "manual"];
  const stages = [
    "new",
    "review",
    "interview",
    "rejected",
    "screening",
    "call",
    "offer",
    "hired",
    "trial",
    "archived",
  ];
  const row = (key, i) => ({
    key,
    new: spike ? (i === 4 ? 1382 : 0) : [4, 12, 22, 19, 24, 18, 9][i % 7],
    sent: 3 + i,
    replied: 2 + i,
    processed: 4,
    waiting: 0,
    interviews: 1,
    "status:rejected": i === 2 ? 9 : 0,
    "status:screening": i === 3 ? 1 : 0,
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
            name_ru:
              [
                "Новый кандидат",
                "На рассмотрении",
                "Собеседование",
                "Отказ",
                "Скрининг",
              ][i] || key,
          })),
        );
      case "/hr/reports/cards":
        if (route.request().method() === "POST")
          cards = route.request().postDataJSON().stages;
        return send(cards);
      case "/hr/reports/boards":
        return send(
          record && record.vacancy_id === u.searchParams.get("vacancy")
            ? [record]
            : [],
        );
      case "/hr/reports/reviews":
        if (route.request().method() === "POST") {
          const data = route.request().postDataJSON();
          record = {
            ...data,
            version: data.version + 1,
            mine: true,
            author: "Tester",
          };
          return send({ version: record.version });
        }
        return send({ items: record ? [record] : [], more: false });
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
          reviews: record
            ? [{ source: record.source, quantity: record.quantity }]
            : [],
          totals: Object.fromEntries(
            [
              "new",
              "sent",
              "replied",
              "processed",
              "waiting",
              "interviews",
              "status:screening",
              "status:rejected",
            ].map((k) => [k, daily.reduce((s, r) => s + r[k], 0)]),
          ),
          daily,
          jobs,
          channels,
          vacancies: jobs.map((j, i) => row(j.id, i)),
          sources: channels.map(row),
          stages: stages.map((key, i) => ({ key, transitions: i + 1 })),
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
  const rejected = page
    .locator(".hrr-metrics button")
    .filter({ hasText: "Отказано" });
  await rejected.click();
  await page
    .locator(".hrr-series .hrr-legend span")
    .filter({ hasText: /Отказано.*9/ })
    .first()
    .waitFor();
  await rejected.click();
  const openLog = page.locator(".hrr-review-title button[aria-expanded]");
  for (const width of [1360, 390]) {
    await page.setViewportSize({ width, height: 780 });
    await page.getByRole("button", { name: "Внести итог" }).click();
    const editor = page.locator(".hrr-review-modal[open]");
    const vacancy = editor.getByRole("combobox", { name: "Вакансия" });
    await vacancy.press("ArrowDown");
    const search = editor.getByRole("searchbox");
    await search.waitFor();
    await page.waitForTimeout(200);
    const menu = await editor.locator(".choice-menu:visible").boundingBox();
    assert.ok(menu.x >= 0 && menu.x + menu.width <= width + 1);
    await shot("manual" + width);
    await search.press("Escape");
    await page.waitForFunction(() =>
      document.activeElement?.closest(".hrr-review-modal .choice-trigger"),
    );
    await vacancy.click();
    await search.fill("Project Manager");
    await search.press("Enter");
    await editor
      .getByRole("combobox", { name: "Площадка", exact: true })
      .click();
    await editor.getByRole("option", { name: "Djinni" }).click();
    await editor.getByLabel("Ваш итог за день").fill("20");
    await shot("review" + width);
    assert.ok(
      await editor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    if (width === 390) {
      await editor.getByRole("button", { name: "Заменить итог" }).waitFor();
      await editor.getByRole("button", { name: "Отмена" }).click();
    } else {
      await editor.getByRole("button", { name: "Сохранить" }).click();
      await page
        .locator(".hrr-review-row")
        .filter({ hasText: /Djinni.*20/ })
        .waitFor();
      assert.equal(record.source, "Djinni");
      assert.equal(record.vacancy_id, "job1");
      assert.equal(record.quantity, 20);
    }
    await editor.waitFor({ state: "hidden" });
    await openLog.scrollIntoViewIfNeeded();
    await shot("reviewLog" + width);
  }
  await page.getByRole("button", { name: /Исправить итог/ }).click();
  const revise = page.locator(".hrr-review-modal[open]");
  assert.ok(
    await revise.getByRole("combobox", { name: "Вакансия" }).isDisabled(),
  );
  await revise.getByLabel("Ваш итог за день").fill("19");
  await revise.getByRole("button", { name: "Сохранить" }).click();
  await openLog.filter({ hasText: "19" }).waitFor();
  assert.equal(record.version, 2);
  await openLog.click();
  await page.setViewportSize({ width: 1360, height: 850 });
  async function checkPNG(i, name) {
    const card = page.locator(".hrr .chart-export").nth(i);
    await page.evaluate(() => (window.chartData = null));
    await card.locator(".chart-copy").click();
    await page.waitForFunction(() => !!window.chartData);
    const data = Buffer.from(
      await page.evaluate(() => window.chartData),
      "base64",
    );
    const download = page.waitForEvent("download", { timeout: 15000 });
    await card.locator(".chart-save").click();
    const file = await download;
    if (process.env.QA_OUT)
      await file.saveAs(process.env.QA_OUT + "/" + name + ".png");
    assert.ok(
      data.length > 5000 && data.equals(await readFile(await file.path())),
      name,
    );
  }
  for (let i = 0; i < 4; i++) await checkPNG(i, "hr-" + i);
  const trigger = page.locator(".hrr-filters .choice-trigger");
  const menu = page.locator(".cr-picker:visible");
  for (const [i, param] of ["vacancy", "channel", "stage"].entries()) {
    await trigger.nth(i).click();
    await menu.waitFor();
    if (!i) {
      const options = menu.getByRole("option");
      assert.match(await options.first().innerText(), /Interior Architect/);
      assert.match(await options.nth(1).innerText(), /Project Manager/);
      assert.equal(
        new Set(
          await menu
            .locator(".rc-count")
            .evaluateAll((ns) => ns.map((n) => n.offsetWidth)),
        ).size,
        1,
      );
      await shot("vacancies");
      await page.keyboard.press("Tab");
      const list = menu.getByRole("listbox");
      assert.ok(await list.evaluate((el) => document.activeElement === el));
      await page.keyboard.press("Home");
      await page.keyboard.press("Space");
      assert.equal(await options.first().getAttribute("aria-selected"), "true");
      await page.keyboard.press("Enter");
      assert.equal(
        await options.first().getAttribute("aria-selected"),
        "false",
      );
      await page.keyboard.press("Escape");
      assert.ok(
        await trigger.nth(i).evaluate((el) => document.activeElement === el),
      );
      await trigger.nth(i).press("ArrowDown");
      await menu.waitFor();
    }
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
  await checkPNG(1, "expanded");
  for (const width of [1440, 1280, 1024, 768, 390]) {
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
    await trigger.first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(130);
    await trigger.first().press("ArrowDown");
    await menu.waitFor();
    const box = await menu.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1);
    await menu.getByRole("searchbox").fill("Interior");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() =>
      document.activeElement?.classList.contains("choice-trigger"),
    );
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
  const plus = page.getByRole("combobox", { name: "Добавить статус" });
  const pencil = page.getByRole("button", { name: "Изменить карточки" });
  const extra = page
    .locator(".hrr-metrics button")
    .filter({ hasText: "Скрининг" });
  for (const width of [390, 1360]) {
    await page.setViewportSize({ width, height: 780 });
    await plus.press("Enter");
    const search = page.locator(".hrr-add input[type=search]");
    await search.waitFor();
    await page.waitForTimeout(250);
    const a = await plus.boundingBox(),
      b = await pencil.boundingBox();
    const menu = await page.locator(".hrr-add .choice-menu").boundingBox();
    assert.ok(
      a.y + a.height <= b.y &&
        Math.abs(a.x + a.width / 2 - b.x - b.width / 2) < 2,
    );
    assert.ok(menu.x >= 0 && menu.x + menu.width < a.x);
    const y = (a.y + b.y + b.height - menu.height) / 2;
    assert.ok(
      Math.abs(menu.y - Math.max(12, Math.min(780 - menu.height - 12, y))) < 3,
      JSON.stringify({ a, b, menu }),
    );
    await shot("add" + width);
    const box = await search.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width);
    await search.press("Escape");
    await page.waitForFunction(() =>
      document.activeElement?.closest(".hrr-add"),
    );
    await plus.click();
    await search.fill("Скрин");
    await page.locator(".hrr-add [role=option]").getByText("Скрининг").click();
    await extra.waitFor();
    assert.equal(await extra.locator("b").innerText(), "1");
    assert.equal(await extra.getAttribute("aria-pressed"), "true");
    assert.deepEqual(cards, ["screening"]);
    await checkPNG(0, "hr-screening-" + width);
    await page.reload();
    await extra.waitFor();
    await pencil.click();
    const remove = page.locator(".hrr-remove");
    await remove.waitFor();
    assert.equal(await remove.count(), 1);
    await shot("edit" + width);
    await remove.click();
    await extra.waitFor({ state: "detached" });
    assert.deepEqual(cards, []);
    assert.equal(await page.locator(".hrr-metrics button").count(), 7);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  const pickMetrics = async (n) => {
    const cards = page.locator(".hrr-metrics button");
    for (let k = 0; k < 7; k++) {
      const card = cards.nth(k);
      if (((await card.getAttribute("aria-pressed")) === "true") !== k < n)
        await card.click();
    }
  };
  spike = true;
  await page.reload();
  await page.locator(".hrr-plot").nth(1).waitFor();
  await checkPNG(0, "peak");
  for (const [index, n] of [
    [0, 1],
    [2, 2],
    [3, 6],
    [1, 7],
  ]) {
    await page.locator(".hrr-period button").nth(index).click();
    await page.locator(".hrr-plot").first().waitFor();
    await pickMetrics(n);
    await checkPNG(0, "hr-metrics-" + n);
  }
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
