// Local-only document navigation and editor checks. No server writes.
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = new URL(process.env.QA_ORIGIN || "http://127.0.0.1:5248").origin;
assert(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const doc = {
  id: "Offer",
  family: "Offer",
  title: "Offer Letter & Service Terms",
  category: "Offer",
  revision: 1,
  status: "template",
  history: [],
  sizes: [
    [595, 842],
    [595, 842],
  ],
  fields: [
    "date",
    "name",
    "role",
    "role",
    "start",
    "trialUSD",
    "monthlyUSD",
    "signature",
  ].map((key, i) => ({
    key,
    x: 100,
    y: 700 - i * 45,
    width: 100,
    maxWidth: key === "name" ? 415 : undefined,
    height: 12,
    page: key === "signature" ? 2 : 1,
  })),
};
const pageErrors = [];
try {
  for (const width of [1336, 650, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 780 },
      serviceWorkers: "block",
    });
    const shot = async (name) => {
      if (!process.env.QA_CORPORATE_PATH) return;
      await page.waitForTimeout(250);
      await page.screenshot({
        path: process.env.QA_CORPORATE_PATH + "/" + name + width + ".png",
      });
    };
    let input, plan;
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => {
      pageErrors.push(e.message);
      console.error(e.stack);
    });
    await page.addInitScript(() => {
      localStorage.setItem("wallpanels.token", "synthetic");
      localStorage.setItem("wallpanels.ui-language", "ru");
    });
    await page.route("**/*", async (r) => {
      const url = new URL(r.request().url());
      if (url.origin !== origin) return r.abort();
      if (!url.pathname.startsWith("/api/")) return r.continue();
      const path = url.pathname.slice("/api/v1".length);
      const reply = (json) => r.fulfill({ json });
      if (path.includes("/preview/")) {
        const values = r.request().postDataJSON().values;
        assert.equal(values.trialUSD, "1000.50");
        return r.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595 842"><text x="100" y="90">Offer Letter • QA Person</text></svg>',
        });
      }
      if (path === "/employee-pilot/team")
        return reply({
          requests: [],
          people: [{ id: "qa", name: "Олена QA", steps: [], documents: [] }],
        });
      if (r.request().method() !== "GET") {
        if (path === "/employee-pilot/onboarding") {
          plan = r.request().postDataJSON();
          return reply({ count: plan.steps.length });
        }
        if (path === "/corporate/hr/prepare") {
          input = r.request().postDataJSON();
          return reply([
            {
              ...doc,
              id: "review",
              status: "draft",
              name: "QA Person",
              email: "qa@example.test",
            },
          ]);
        }
        pageErrors.push("Unexpected write " + path);
        return r.abort();
      }
      if (path === "/auth/me")
        return reply({
          id: "demo",
          owner_preview: true,
          hr_preview_pilot: true,
          is_active: true,
          role: "admin",
          email: "qa@example.test",
          name: "Demo",
          workspace_preview_enabled: true,
          studio_enabled: true,
          estimate_mode: "create",
          can_manage_access: true,
          hr_preview_sections: [
            "overview",
            "documents",
            "employees",
            "onboarding",
          ],
          employee_pilot_enabled: true,
          employee_sections: ["documents", "overview"],
          page_access: [
            "estimates",
            "hr_workspace",
            "hr_preview_documents",
            "employee_pilot",
            "employee_pilot_documents",
          ],
          onboarding_completed: true,
        });
      if (path === "/hr-preview/documents" || path === "/hr-preview/onboarding")
        return reply({
          section: path.slice(12),
          rows: [],
          metrics: [],
          columns: [],
          sources: [],
          state: "ok",
          can_view_staff_files: true,
        });
      if (path === "/corporate/hr/portraits")
        return reply({
          u: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
        });
      if (path === "/corporate/hr/list")
        return reply({
          items: [doc],
          people: [
            {
              id: "u",
              name: "QA Person",
              email: "qa@example.test",
              start: "18.12.2026",
              role: "Architect",
            },
            ...Array.from({ length: 10 }, (_, index) => ({
              id: "p" + index,
              name: "Casey Test " + index,
              email: "user" + index + "@example.test",
              start: "",
              role: "",
            })),
          ],
        });
      if (path === "/corporate/mine/list")
        return reply({ items: [], people: [] });
      if (path === "/corporate/hr/item/Offer") return reply(doc);
      if (path.includes("/page/"))
        return r.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595 842"><text x="100" y="90">Offer Letter</text></svg>',
        });
      if (path === "/employee-pilot")
        return reply({
          revision: 1,
          profile: { display_name: "QA" },
          tasks: [],
          requests: [],
          documents: [
            { id: "one", title: "Памятка для чтения" },
            {
              id: "two",
              title: "Памятка из архива",
              acknowledged_at: "2026-12-16",
            },
          ],
        });
      return reply({ count: 0, requests: [], people: [], tasks: [] });
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    try {
      await page.goto(origin + "/hr-preview/documents");
      await button("Корпоративные документы").click();
      await page.getByText("Подготовить комплект").waitFor();
      await shot("templates");
      await page.locator(".co-row .co-open").click();
      const trigger = page.locator("dialog .co-recipients .choice-trigger");
      await trigger.press("Enter");
      await page
        .locator("dialog .co-recipients [role=option] .co-portrait img")
        .first()
        .waitFor();
      assert.equal(
        await page
          .locator("dialog .co-portrait:not(:has(img))")
          .first()
          .innerText(),
        "CT",
      );
      await shot("recipients");
      await page.keyboard.press("Escape");
      assert(await trigger.evaluate((el) => el === document.activeElement));
      await page.locator("dialog [data-box='1']").click();
      assert.equal(
        await page.evaluate(() => document.activeElement.id),
        "co-name",
      );
      const nameBox = page.locator("dialog [data-box='1']");
      const before = await nameBox.boundingBox();
      await page
        .locator("dialog #co-name")
        .fill("Dmytro Test Long Employee Full Name");
      assert((await nameBox.boundingBox()).width > before.width);
      await shot("long");

      await page.locator("dialog [data-box='2']").click();
      assert.equal(
        await page.evaluate(() => document.activeElement.id),
        "co-role",
      );
      assert(await button("Подготовить и проверить").isDisabled());
      await trigger.click();
      await page
        .locator("dialog .co-recipients input[type=search]")
        .fill("qa person");
      await page.keyboard.press("Enter");
      await trigger.locator("img").waitFor();
      await page.locator("dialog #co-name").fill("");
      await page.locator("dialog #co-role").fill("");
      await button("Дата оффера").click();
      await button("Очистить").click();
      await button("Начало работы").click();
      await button("Очистить").click();
      assert(await button("Подготовить и проверить").isEnabled());
      await shot("fill");
      await button("Подготовить и проверить").click();
      await button("Изменить данные").waitFor();
      assert.deepEqual(input.values, {});
      await button("Изменить данные").click();
      await trigger.click();
      await page.getByRole("option", { name: "Выберите сотрудника" }).click();
      await page.keyboard.press("Escape");
      await page.locator("dialog").waitFor({ state: "detached" });
      await page.getByLabel("В комплект Offer").click();
      await page.locator("#co-role").waitFor();
      await page.locator(".co-recipients .choice-trigger").click();
      await page.getByRole("option", { name: /QA Person/ }).click();
      assert.equal(await page.locator("#co-role").inputValue(), "Architect");
      assert.match(await page.locator("#co-start").innerText(), /18.12.2026/);
      await button("Дата оффера").click();
      await page.locator(".rdp-day_button").first().waitFor();
      await page.keyboard.press("Escape");
      assert.equal(
        await page.evaluate(() => document.activeElement.id),
        "co-date",
      );
      await page.locator("#co-trialUSD").fill("1000,50");
      await page.locator("#co-monthlyUSD").fill("1200");
      await shot("packet");
      await page.locator(".co-row .co-open").click();
      await page.locator("dialog .co-paper img").waitFor();
      assert.equal(
        await page.locator("dialog #co-trialUSD").inputValue(),
        "1 000.50",
      );
      await button("Предпросмотр").click();
      await page.locator("dialog .co-paper img").waitFor();
      await button("Заполнить").click();
      await button("Редактировать шаблон").click();
      await page.locator(".co-placement.co-columns").waitFor();
      await shot("editor");
      const align = await page
        .locator(".co-placement:not(.co-columns)")
        .evaluateAll((rows) =>
          rows.map((el) =>
            Array.from(el.children, (x) => x.getBoundingClientRect().x),
          ),
        );
      assert.equal(align.length, 7);
      for (const row of align) assert.deepEqual(row, align[0]);
      const box = page.locator('[data-box="0"]');
      await box.focus();
      const x = await box.evaluate((el) => el.style.left);
      await page.keyboard.press("ArrowRight");
      assert.notEqual(await box.evaluate((el) => el.style.left), x);
      await button("Отменить").click();
      assert.equal(await box.evaluate((el) => el.style.left), x);
      if (width > 900) {
        const rect = await box.boundingBox();
        await page.mouse.move(rect.x + 5, rect.y + 3);
        await page.mouse.down();
        await page.mouse.move(rect.x + 39, rect.y + 20, { steps: 6 });
        await page.mouse.up();
        assert.notEqual(await box.evaluate((el) => el.style.left), x);
        assert.equal(
          await page.locator(".co-placement:not(.co-columns)").count(),
          7,
        );
        await button("Отменить").click();
      }
      const choice = page.locator("dialog .co-fields .choice button").first();
      await choice.click();
      await shot("fields");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Escape");
      await page.locator("dialog[open]").waitFor();
      assert(await choice.evaluate((el) => document.activeElement === el));
      assert(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector("dialog").scrollWidth <=
              document.querySelector("dialog").clientWidth,
        ),
      );
      await button("Отменить правки").click();
      await page.keyboard.press("Escape");
      await page.locator("dialog").waitFor({ state: "detached" });
      await button("Подготовить и проверить").click();
      await page.getByText("Назначить на подпись", { exact: false }).waitFor();
      assert.equal(input.values.start, "2026-12-18");
      assert.equal(input.values.trialUSD, "1000.50");
      await button("Изменить данные").click();
      assert.equal(
        await page.locator("dialog #co-role").inputValue(),
        "Architect",
      );
      await page.locator("dialog #co-role").fill("QA Engineer");
      await button("Подготовить и проверить").click();
      await button("Изменить данные").waitFor();
      assert.equal(input.values.role, "QA Engineer");
      assert.deepEqual(input.recipients, ["u"]);
      await page.keyboard.press("Escape");
      await button("Сотрудники Майами").click();
      await page.waitForURL("**/documents?office=miami");
      await page.goto(origin + "/hr-preview/onboarding");
      await page.locator(".hrp-workspace").waitFor();
      assert.equal(await page.locator(".co-entry").count(), 0);
      await button("Назначить адаптацию").click();
      const picker = page.locator(".hs-plan .choice button").first();
      await picker.click();
      await page.keyboard.press("Escape");
      assert(await picker.evaluate((el) => el === document.activeElement));
      await picker.click();
      await page.getByRole("option", { name: "Олена QA" }).click();
      await page
        .getByLabel("Шаг 1", { exact: true })
        .fill("Встреча с командой");
      await button("Добавить шаг").click();
      await page
        .getByLabel("Шаг 2", { exact: true })
        .fill("Знакомство с проектом");
      await shot("plan");
      assert(
        await page
          .locator("dialog[open]")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      await button("Назначить").click();
      await page.locator("dialog[open]").waitFor({ state: "hidden" });
      assert.equal(plan.account, "qa");
      assert.equal(plan.steps.length, 2);
      await page.goto(origin + "/employee-pilot/documents");
      await page.getByText("Памятка для чтения").waitFor();
      const guide = page.locator(".ep-document-row").first();
      await guide.hover();
      await page
        .locator(".ep-documents .studio-row-tint")
        .waitFor({ state: "attached" });
      assert(
        await page
          .locator(".studio-row-tint")
          .evaluate((el) => getComputedStyle(el).pointerEvents === "none"),
      );
      await shot("guides");
      await page.getByText("На подпись", { exact: false }).first().click();
      await page
        .getByText("Нет документов, которые нужно подписать.")
        .waitFor();
      assert.equal(await page.locator(".corp input[type=search]").count(), 0);
      await page.getByText("Мои документы", { exact: false }).first().click();
      await page.getByText("Памятка из архива").waitFor();
      console.log("Document UI OK", width);
    } catch (e) {
      console.error(
        page.url(),
        (await page.locator("body").innerText()).slice(0, 1000),
      );
      await shot("error");
      throw e;
    } finally {
      await page.close();
    }
  }
  assert.deepEqual(pageErrors, []);
} finally {
  await browser.close();
}
