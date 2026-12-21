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
    const jobs = Array.from({ length: 13 }, (_, i) => ({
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
              jobs: [],
            });
          else if (b.action === "move") {
            for (const f of layout.folders)
              f.jobs = f.jobs.filter((j) => j !== b.job);
            layout.folders.find((f) => f.id === b.folder).jobs.push(b.job);
          } else if (b.action === "rename")
            layout.folders.find((f) => f.id === b.folder).name = b.name;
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
    const save = async (name) => {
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
    await save("Продажи США");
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
    if (width > 600) {
      await job.dragTo(folder);
    } else {
      await button("Переместить · Project manager 1").click();
      await modal.locator(".vf-move .choice-trigger").click();
      await modal.getByRole("option", { name: "Проектный отдел" }).click();
    }
    await modal.locator("#vf-f1").locator(".vf-job").waitFor();
    await check(modal.locator(".vf-list"));
    await screenshot("list");
    if (width > 600) {
      await folder.dragTo(modal.locator(".vf-heading").first());
    } else await button("Выше · Проектный отдел").click();
    await modal
      .locator(".vf-heading")
      .first()
      .getByText("Проектный отдел", { exact: false })
      .waitFor();
    await button("Переименовать · Проектный отдел").click();
    await save("Проекты · Международное направление");
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
    await pick.press("ArrowDown");
    await menu.locator(".studio-choice-search").waitFor();
    await modal.page().locator(".vf-dialog").waitFor({ state: "detached" });
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await menu.locator(".vf-child").waitFor();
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
    await page.keyboard.press("Escape");
    await pick.click();
    await menu
      .getByRole("option", { name: /Project manager 1/ })
      .first()
      .waitFor();
    await check(page.locator("html"));
    assert.ok(attempts >= 2);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width, "ok");
  }
} finally {
  await browser.close();
}
