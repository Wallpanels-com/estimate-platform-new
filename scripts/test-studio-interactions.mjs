import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const { origin, hostname } = new URL(
  process.env.QA_ORIGIN || "http://127.0.0.1:5646",
);
assert(["localhost", "127.0.0.1"].includes(hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  for (const width of [1400, 390, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: 860 },
      serviceWorkers: "block",
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.addInitScript(() => {
      localStorage.setItem("wallpanels.token", "synthetic");
      localStorage.setItem("wallpanels.ui-language", "ru");
    });
    const sections = [
      "overview",
      "employees",
      "leave",
      "recruitment",
      "documents",
    ];
    await page.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== origin) return r.abort();
      if (!u.pathname.startsWith("/api/v1/")) return r.continue();
      const path = u.pathname.slice(7);
      const reply = (json) => r.fulfill({ json });
      if (path === "/auth/me")
        return reply({
          id: "demo",
          owner_preview: true,
          hr_preview_pilot: true,
          is_active: true,
          role: "admin",
          email: "qa@example.test",
          name: "QA",
          workspace_preview_enabled: true,
          studio_enabled: true,
          hr_preview_sections: sections,
          page_access: [
            "hr_workspace",
            ...sections.map((s) => "hr_preview_" + s),
          ],
          onboarding_completed: true,
        });
      if (path.startsWith("/hr-preview/"))
        return reply({
          section: path.slice(12),
          rows: path.endsWith("/overview")
            ? ["Recruiter QA", "Employee QA"].map((name, id) => ({
                id: String(id),
                name,
                kind: "absence",
                type: "Отпуск",
                start_date: "2036-12-31",
                end_date: "2037-01-03",
              }))
            : [{ id: "qa", name: "QA employee", status: "Active" }],
          columns: [{ key: "name", label: "Сотрудник" }],
          metrics: [],
          sources: [],
          state: "ok",
          as_of: "2026-12-21",
          captured_at: new Date().toISOString(),
        });
      if (!path.startsWith("/employee-pilot/team")) return reply([]);
      return reply({
        requests: [],
        people: [],
        active_count: 0,
        pending_count: 0,
        count: 0,
      });
    });
    try {
      await page.goto(origin + "/hr-preview/overview");
      const rows = page.locator(".hrp-upcoming");
      await rows.first().waitFor();
      await page.waitForTimeout(400);
      for (const i of [0, 1, 0]) {
        const row = rows.nth(i);
        await row.hover();
        await page.waitForTimeout(240);
        assert.equal(await page.locator(".studio-row-tint").count(), 1);
        const item = await row.evaluate((el) => {
          const layer = el.parentElement.querySelector(".studio-row-tint");
          const a = el.getBoundingClientRect(),
            b = layer.getBoundingClientRect();
          return {
            background: getComputedStyle(el).backgroundColor,
            radius: getComputedStyle(layer).borderRadius,
            delta: Math.abs(a.top + 1 - b.top) + Math.abs(a.left - b.left),
            fits: document.documentElement.scrollWidth <= innerWidth,
          };
        });
        assert.equal(item.background, "rgba(0, 0, 0, 0)");
        assert.equal(item.radius, "12px");
        assert(item.delta < 2 && item.fits, JSON.stringify(item));
      }
      if (process.env.QA_OUT)
        await page.screenshot({
          path: process.env.QA_OUT + "/tint" + width + ".png",
        });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await rows.nth(1).hover();
      assert.equal(await page.locator(".studio-row-tint:visible").count(), 0);
      await page.goto(origin + "/hr-preview/employees");
      const search = page.locator(".hrp-search input").first();
      await search.click();
      await search.fill("QA");
      await page.waitForTimeout(250);
      const focus = await search.evaluate((el) =>
        [el, el.parentElement].map((e) => {
          const style = getComputedStyle(e);
          return [style.outlineStyle, style.boxShadow, style.borderColor];
        }),
      );
      for (const [outline, shadow] of focus) {
        assert.equal(outline, "none");
        assert.equal(shadow, "none");
      }
      assert.equal(focus[1][2], "rgb(119, 113, 107)");
      if (process.env.QA_OUT)
        await page.screenshot({
          path: process.env.QA_OUT + "/neutral" + width + ".png",
        });
      assert.deepEqual(errors, []);
      console.log("Single hover, reduced motion and neutral search OK", width);
    } catch (e) {
      console.error(
        errors,
        (await page.locator("body").innerText()).slice(-370),
      );
      throw e;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
