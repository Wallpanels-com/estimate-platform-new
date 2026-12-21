// Isolated recruitment layout. No real users, mail or candidate data.
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = new URL(process.env.QA_ORIGIN || "http://127.0.0.1:5248").origin;
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 820 } });
    page.setDefaultTimeout(4800);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem("wallpanels.token", "synthetic");
      localStorage.setItem("wallpanels.ui-language", "ru");
    });
    const jobs = Array.from({ length: 52 }, (_, i) => ({
      id: "j" + i,
      name: i ? "Project manager " + i : "Architect",
      count: i,
      archived: false,
    }));
    const layout = { revision: 0, root: [], folders: [] };
    let attempts = 0;
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const path = url.pathname.replace("/api/v1/", "");
      const respond = (json) => route.fulfill({ json });
      if (path === "auth/me")
        return respond({
          id: "hr",
          name: "HR",
          is_active: true,
          role: "admin",
          studio_enabled: true,
          workspace_preview_enabled: true,
          hr_preview_pilot: true,
          hr_preview_sections: ["recruitment"],
          onboarding_completed: true,
          page_access: ["hr_workspace", "hr_preview_recruitment"],
        });
      if (path === "hr/recruitment/vacancy-folders") {
        if (req.method() === "POST") {
          const b = req.postDataJSON();
          assert.equal(layout.revision, b.revision);
          if (b.action === "create")
            layout.folders.push({
              id: "f" + layout.revision,
              name: b.name,
              icon: b.icon,
              jobs: [],
            });
          else if (b.action === "move") {
            for (const f of layout.folders)
              f.jobs = f.jobs.filter((j) => j !== b.job);
            if (b.folder)
              layout.folders.find((f) => f.id === b.folder).jobs.push(b.job);
          } else if (b.action === "rename")
            Object.assign(
              layout.folders.find((f) => f.id === b.folder),
              { name: b.name, icon: b.icon },
            );
          else if (b.action === "remove")
            layout.folders = layout.folders.filter((f) => f.id !== b.folder);
          else if (b.action === "reorder") layout.folders.reverse();
          else assert.fail("Unknown command");
          layout.revision++;
        }
        return respond(layout);
      }
      if (req.method() !== "GET") return route.abort();
      if (path === "hr/vacancies") return respond(jobs);
      if (path.endsWith("/feed"))
        return respond({
          enabled: false,
          cursor: "a",
          revision: "0",
          feeds: {},
        });
      if (path.endsWith("/candidates")) {
        if (attempts++ === 0)
          return route.fulfill({
            status: 503,
            json: { detail: "Synthetic outage" },
          });
        return respond({
          items: [],
          total: 0,
          counts: { all: 0 },
          page: 1,
          limit: 50,
        });
      }
      return respond([]);
    });
    const pick = page.locator(".rc-vacancies .choice-trigger");
    const menu = page.locator(".rc-vacancies .choice-menu:popover-open");
    const modal = page.locator(".vf-dialog[open]");
    const button = (name) => page.getByRole("button", { name, exact: true });
    const checkFocus = async (input) => {
      await input.focus();
      await page.waitForFunction(
        (e) => {
          const style = getComputedStyle(e);
          return (
            document.activeElement === e &&
            style.borderColor === "rgb(119, 113, 107)" &&
            style.outlineStyle === "none" &&
            style.boxShadow === "none"
          );
        },
        await input.elementHandle(),
      );
    };
    const save = async (name) => {
      await checkFocus(modal.locator(".vf-edit input"));
      await modal.locator(".vf-edit input").fill(name);
      await button("Сохранить").click();
      await modal.locator(".vf-edit").waitFor({ state: "hidden" });
    };
    const check = async (node) =>
      assert(
        await node.evaluate(
          (e) =>
            e.scrollWidth <= e.clientWidth + 1 &&
            e.getBoundingClientRect().right <= innerWidth + 1,
        ),
      );
    const screenshot = async (name) => {
      if (process.env.QA_OUT)
        await page.screenshot({
          path: process.env.QA_OUT + "/folders-" + width + "-" + name + ".png",
        });
    };
    const recovered = page.waitForResponse(
      (response) =>
        response.url().includes("/hr/vacancies/j0/candidates?") &&
        response.status() === 200,
    );
    await page.goto(origin + "/hr-preview/recruitment");
    await recovered;
    assert.equal(attempts, 2);
    await pick.click();
    await menu.locator(".choice-create").click();
    await button("Флаг").click();
    await screenshot("icons");
    await save("Продажи США");
    assert.equal(layout.folders[0].icon, "flag");
    await checkFocus(modal.locator(".vf-controls input"));
    await modal.locator(".vf-controls .button").click();
    await save("Проектный отдел");
    await check(modal);
    const job = modal
      .locator(".vf-job")
      .filter({ hasText: "Project manager 1" })
      .first();
    const folder = modal
      .locator(".vf-heading")
      .filter({ hasText: "Проектный отдел" });
    const drag = async (from, to, hold) => {
      await from.scrollIntoViewIfNeeded();
      const a = await from.boundingBox();
      await page.mouse.move(a.x + 28, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(a.x + 45, a.y + a.height / 2, { steps: 4 });
      await modal.locator(".vf-ghost").waitFor();
      if (hold) await hold();
      const b = await to.boundingBox();
      await page.mouse.move(b.x + 38, b.y + b.height / 2, { steps: 15 });
      await page.waitForFunction(
        (e) => {
          if (e.dataset.drop !== "true") return false;
          const style = getComputedStyle(e);
          return (
            style.backgroundColor === "rgb(232, 232, 232)" &&
            (style.boxShadow === "none" ||
              style.boxShadow.includes("rgb(153, 153, 153)"))
          );
        },
        await to.elementHandle(),
      );
      await screenshot("drag-" + (await from.getAttribute("class")));
      await page.mouse.up();
    };
    if (width > 600) {
      const lane = modal.locator(".vf-lane").first();
      const usa = modal.locator("#vf-f0 .vf-heading");
      await drag(modal.locator("#vf-job-j0"), modal.locator("#vf-job-j2"));
      await drag(modal.locator("#vf-job-j51"), usa, async () => {
        const max = await lane.evaluate((el) => el.scrollTop);
        assert(max > 1600);
        const rect = await lane.boundingBox();
        await page.mouse.move(rect.x + 68, rect.y + 9, { steps: 10 });
        await page.waitForFunction(
          (max) => document.querySelector(".vf-lane").scrollTop < max - 100,
          max,
          { timeout: 1400 },
        );
      });
      await modal.locator("#vf-f0 #vf-job-j51").waitFor();
      await screenshot("before");
      await drag(job, folder);
    } else {
      await button("Переместить · Project manager 1").click();
      await modal.locator(".vf-move .choice-trigger").click();
      await modal.getByRole("option", { name: "Проектный отдел" }).click();
    }
    await modal.locator("#vf-f1").locator(".vf-job").waitFor();
    await check(modal.locator(".vf-list"));
    await screenshot("list");
    if (width > 600) {
      await drag(folder, modal.locator(".vf-heading").first());
    } else await button("Выше · Проектный отдел").click();
    await modal
      .locator(".vf-heading")
      .first()
      .getByText("Проектный отдел", { exact: false })
      .waitFor();
    await button("Переименовать · Проектный отдел").click();
    await button("Мир").click();
    await save("Проекты · Международное направление");
    assert.equal(layout.folders[0].icon, "globe");
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
    await pick.press("ArrowDown");
    await menu.locator(".studio-choice-search").waitFor();
    await modal.page().locator(".vf-dialog").waitFor({ state: "detached" });
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await menu.locator(".vf-child").waitFor();
    await menu
      .locator(".vf-folder .lucide-globe-2, .vf-folder .lucide-earth")
      .first()
      .waitFor();
    await check(menu);
    await check(menu.locator("[role=listbox]"));
    await screenshot("menu");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await menu.waitFor({ state: "hidden" });
    assert.match(await pick.innerText(), /Project manager 1/);
    await pick.click();
    await menu.locator(".vf-folder").first().click();
    await menu.locator(".vf-child").waitFor({ state: "hidden" });
    await menu.locator("input").fill("manager 1");
    await menu.locator(".vf-child").waitFor();
    await page.keyboard.press("Escape");
    assert(await pick.evaluate((e) => document.activeElement === e));
    await button("Список вакансий").click();
    await button("Удалить папку · Проекты · Международное направление").click();
    await button("Удалить папку").click();
    await modal.locator(".vf-confirm").waitFor({ state: "hidden" });
    await modal.locator(".vf-lane").first().locator("#vf-job-j1").waitFor();
    assert.equal(await modal.locator("#vf-job-j1").count(), 1);
    assert.equal(await modal.locator(".vf-job").count(), jobs.length);
    await page.keyboard.press("Escape");
    await pick.click();
    await menu
      .getByRole("option", { name: /Project manager 1/ })
      .first()
      .waitFor();
    if (width === 1440) {
      layout.folders.push(
        ...Array.from({ length: 22 }, (_, i) => ({
          id: "many" + i,
          name: "Office " + i,
          jobs: [],
        })),
      );
      await page.reload();
      await button("Список вакансий").click();
      const right = modal.locator(".vf-lane").last();
      await modal.locator("#vf-many21").scrollIntoViewIfNeeded();
      const destination = modal.locator("#vf-f0 .vf-heading");
      await drag(modal.locator("#vf-job-j49"), destination, async () => {
        assert(await right.evaluate((el) => el.scrollTop > 600));
        const rect = await right.boundingBox();
        await page.mouse.move(rect.x + 70, rect.y + 11, { steps: 10 });
        await page.waitForFunction(
          () => document.querySelectorAll(".vf-lane")[1].scrollTop < 5,
          null,
          { timeout: 3000 },
        );
      });
      await modal.locator("#vf-f0 #vf-job-j49").waitFor();
      await check(right);
    }
    await check(page.locator("html"));
    assert.ok(attempts >= 2);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width, "ok");
  }
} finally {
  await browser.close();
}
