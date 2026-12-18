// Run against a loopback build. Browser never receives or sends real HR data.
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = new URL(process.env.QA_ORIGIN || "http://127.0.0.1:5457");
assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const policy = {
  published: true,
  fixed: "14",
  hourly: "14",
  sick: "5",
  hourly_sick: "0",
  monthly: "1.17",
  wait: 6,
  month_limit: null,
  consecutive: 10,
  short_notice: 3,
  medium_notice: 14,
  long_notice: 30,
  certificate: 3,
  half_days: false,
  enabled: ["annual", "unpaid", "sick", "other"],
  weekends: [5, 6],
  holidays: ["2027-01-01"],
  notes: "",
};
const person = {
  id: "synthetic",
  name: "Александра Соловьёва",
  version: 1,
  terms: {
    contract: "fixed",
    hired: "2024-02-05",
    vacation: null,
    sick: null,
    monthly: null,
    wait: null,
    vacation_delta: "0",
    sick_delta: "0",
    paid: null,
    holidays_paid: null,
    agreement: "",
  },
  balance: {
    annual: {
      total: 14,
      used: 3,
      planned: 2,
      left: 9,
      available: 4.36,
      excess: 0,
    },
    sick: { total: 5, used: 2, planned: 0, left: 3, available: 3, excess: 0 },
    eligible: "2024-08-05",
    earned: 9.36,
    monthly: 1.17,
    paid: true,
    holidays_paid: true,
  },
};
const team = { policy, people: [person], history: [], version: 1 };
try {
  for (const width of [1360, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    let update,
      owner = true,
      operator = false,
      policyRequests = 0;
    page.setDefaultTimeout(6500);
    page.on("pageerror", (e) => {
      console.error(e.stack);
      errors.push(e.message);
    });
    await page.addInitScript(() => {
      localStorage.setItem("wallpanels.token", "fake");
      localStorage.setItem("wallpanels.ui-language", "ru");
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const path = url.pathname.slice("/api/v1".length);
      const send = (json) => route.fulfill({ json });
      if (path === "/auth/me")
        return send({
          id: person.id,
          owner_preview: owner,
          hr_preview_pilot: operator,
          email: "synthetic@example.test",
          is_active: true,
          role: "admin",
          name: "Сотрудник",
          workspace_preview_enabled: true,
          studio_enabled: true,
          estimate_mode: "create",
          can_manage_access: owner,
          hr_preview_sections: ["leave"],
          employee_pilot_enabled: true,
          employee_sections: ["leave"],
          page_access: [
            "hr_workspace",
            "hr_preview_leave",
            "employee_pilot",
            "employee_pilot_leave",
          ],
          onboarding_completed: true,
        });
      if (path === "/employee-pilot")
        return send({
          revision: 2,
          profile: { display_name: "" },
          requests: [],
          tasks: [],
          documents: [],
          onboarding: [],
          activity: [],
        });
      if (path === "/employee-pilot/team")
        return send({
          requests: [],
          people: [],
          pending_count: 0,
          active_count: 1,
        });
      if (path.startsWith("/employee-pilot/leave-policy")) policyRequests++;
      if (path === "/employee-pilot/leave-policy/team") return send(team);
      if (path === "/employee-pilot/leave-policy") {
        if (req.method() === "PUT") {
          update = req.postDataJSON();
          return send({ version: 2 });
        }
        return send({ ...person, year: 2027, policy });
      }
      if (path === "/hr-preview/leave")
        return send({
          section: "leave",
          schema_version: 1,
          mode: "snapshot",
          summary: "Test",
          captured_at: new Date().toISOString(),
          as_of: "2027-07-03",
          state: "ready",
          notices: [],
          metrics: [],
          sources: [],
          columns: [],
          rows: [],
        });
      return send([]);
    });
    async function check(name) {
      if (process.env.QA_OUT)
        await page.screenshot({
          animations: "disabled",
          path: process.env.QA_OUT + "/leave" + name + width + ".png",
        });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        name + " overflow",
      );
    }
    await page.goto(origin.origin + "/hr-preview/leave");
    await page.locator(".lp-title").click();
    await page.locator("button.lp-line").waitFor();
    await check("HR");
    const year = page.locator(".lp-year button").first();
    await year.press("Enter");
    await page.locator(".lp-year [role=option]").first().waitFor();
    await page.keyboard.press("ArrowDown");
    await check("Menu");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() =>
      document.activeElement?.closest(".lp-year"),
    );
    await page.locator(".lp-action").first().click();
    await page.locator(".lp-form").waitFor();
    await check("Rules");
    await page
      .locator(".lp-form")
      .getByText(/для всей команды/)
      .waitFor();
    await page.locator(".lp-form textarea").last().fill("Team policy test");
    await page.getByRole("button", { name: "Сохранить для команды" }).click();
    await page.locator(".lp-form").waitFor({ state: "hidden" });
    assert.equal(update.person, null);
    assert.equal(update.data.published, true);
    await page.locator("button.lp-line").click();
    await page.locator(".lp-form").waitFor();
    await check("Terms");
    await page.locator(".lp-form textarea").last().fill("Test change");
    await page.locator(".lp-form button[type=submit]").first().click();
    await page.locator(".lp-form").waitFor({ state: "hidden" });
    assert.equal(update.person, person.id);
    assert.equal(update.version, 1);
    await page.goto(origin.origin + "/employee-pilot/leave");
    await page.locator(".lp-totals").waitFor();
    await check("Self");
    owner = false;

    await page.goto(origin.origin + "/hr-preview/leave");
    await page.locator("h1").first().waitFor();
    assert.equal(await page.locator(".lp-team").count(), 0);
    await page.goto(origin.origin + "/employee-pilot/leave");
    await page.locator(".ep-metrics").waitFor();
    await page.locator(".lp-totals").waitFor();

    operator = true;
    team.policy = { ...policy, published: false };
    await page.goto(origin.origin + "/hr-preview/leave");
    await page.locator(".lp-title").click();
    await page.getByRole("button", { name: "Настроить правила" }).click();
    await page.locator(".lp-form").waitFor();
    await check("Operator");
    await page
      .locator(".lp-form textarea")
      .last()
      .fill("Team policy publication test");
    await page.getByRole("button", { name: "Применить для команды" }).click();
    await page.locator(".lp-form").waitFor({ state: "hidden" });
    assert.equal(update.person, null);
    assert.equal(update.data.published, true);
    team.policy = policy;
    await page.goto(origin.origin + "/employee-pilot/leave");
    await page.locator(".ep-metrics").waitFor();
    await page.locator(".lp-totals").waitFor();
    assert.deepEqual(errors, []);
    await page.close();
    console.log("Leave policy OK at", width);
  }
} finally {
  await browser.close();
}
