// Local production build, isolated transport. No live sessions, CRM traffic or emails.
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = new URL(process.env.QA_ORIGIN || "http://127.0.0.1:5248");
assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const person = {
  id: "applicant",
  name: "Morgan Fields",
  email: "candidate@example.test",
  phone: "",
  vacancy_id: "v0",
  answers: {},
  channel: "manual",
  source: "Manual",
  extra_statuses: [],
  status: "new",
  notes: "",
  version: 1,
  contact_flags: [],
  score: null,
  evidence: [],
  updated_at: new Date().toISOString(),
};
const jobs = Array.from({ length: 11 }, (_, i) => ({
  id: "v" + i,
  name: i ? "Position " + i : "Interior Architect",
  count: i ? 0 : 1,
  archived: false,
  updated_at: person.updated_at,
}));
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 920 } });
    page.setDefaultTimeout(5200);
    let owner = true,
      seen = false;
    const errors = [],
      writes = [],
      requests = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem("wallpanels.token", "local-test");
      localStorage.setItem("wallpanels.ui-language", "ru");
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const path = url.pathname.slice("/api/v1".length);
      requests.push(path);
      const respond = (json) => route.fulfill({ json });
      if (req.method() !== "GET") {
        writes.push([req.method(), path]);
        if (path === "/hr/recruitment/mail/applicant/seen/m1") {
          seen = true;
          return respond({ seen });
        }
        return route.abort();
      }
      if (path === "/auth/me")
        return respond({
          id: owner ? "one" : "two",
          is_active: true,
          role: "admin",
          name: "Person",
          workspace_preview_enabled: true,
          studio_enabled: owner,
          can_manage_access: true,
          hr_preview_sections: ["overview", "recruitment"],
          page_access: ["estimates"],
          onboarding_completed: true,
        });
      if (path === "/hr/vacancies") return respond(jobs);
      if (path.endsWith("/candidates"))
        return respond({
          items: [person],
          total: 1,
          counts: { all: 1 },
          page: 1,
          limit: 50,
        });
      if (path.endsWith("/feed")) return respond({ cursor: "", feeds: {} });
      if (path.endsWith("/reply-counts"))
        return respond(
          seen
            ? []
            : [
                {
                  candidate: person.id,
                  name: person.name,
                  vacancy: "v0",
                  count: 1,
                },
              ],
        );
      if (path.endsWith("/replies/applicant")) return respond(person);
      if (path.endsWith("/mail/applicant"))
        return respond({
          sender: "hr@example.test",
          inbox: true,
          connected: true,
          items: [],
          replies: [
            {
              id: "m1",
              state: "received",
              subject: "Reply",
              body: "I can join",
              actor: person.email,
              recipient: "hr@example.test",
              created_at: person.updated_at,
              seen,
            },
          ],
        });
      return respond([]);
    });
    const go = () => page.goto(origin.origin + "/hr-preview/recruitment");
    const el = (s) => page.locator(s).first();
    const key = (k) => page.keyboard.press(k);
    await go();
    await el(".studio-reply").waitFor();
    assert.equal(await el(".studio-reply").innerText(), "1");
    const vacancy = el(".rc-vacancies .choice-trigger");
    await vacancy.press("ArrowDown");
    await el(".studio-choice-search").fill("Architect");
    assert.equal(
      await page.locator(".choice-menu:popover-open [role=option]").count(),
      1,
    );
    await key("Escape");
    assert.ok(await vacancy.evaluate((e) => document.activeElement === e));
    await el(".rc-vacancy-actions button").click();
    await el(".studio-vacancy").evaluate(async (d) => {
      await Promise.allSettled(d.getAnimations().map((a) => a.finished));
    });
    const rect = await el(".studio-vacancy").boundingBox();
    for (const source of ["Google Sheets", "Excel", "Вручную"]) {
      await page
        .locator(".rc-source button")
        .filter({ hasText: source })
        .first()
        .click();
      assert.deepEqual(await el(".studio-vacancy").boundingBox(), rect);
    }
    await el(".rc-rules summary").click();
    await el(".rc-rules-body input").waitFor();
    await key("Escape");
    await el(".studio-vacancy").waitFor({ state: "hidden" });
    if (width > 700) {
      await el(".rc-unread .choice-trigger").click();
      await page.getByRole("option", { name: /Morgan/ }).click();
    } else await el(".studio-reply").click();
    await el(".studio-envelope").waitFor();
    assert.deepEqual(writes, []);
    await el(".studio-envelope").click();
    await el(".studio-reply").waitFor({ state: "detached" });
    assert.deepEqual(writes, [
      ["POST", "/hr/recruitment/mail/applicant/seen/m1"],
    ]);
    await page.getByRole("button", { name: "Новое письмо" }).click();
    await el(".rc-mail input[type=file]").waitFor();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
      0,
    );
    await key("Escape");
    await page.reload();
    await el(".hr-name").waitFor();
    assert.equal(await page.locator(".studio-reply").count(), 0);
    owner = false;
    requests.length = 0;
    // Switch the session in-place, like a sign-in in another tab.
    await page.evaluate(() => {
      localStorage.setItem("wallpanels.token", "second-test-account");
      window.dispatchEvent(
        new StorageEvent("storage", { key: "wallpanels.token" }),
      );
    });
    await el(".app-nav").waitFor();
    await el(".hr-name").waitFor();
    assert.equal(
      await page
        .locator("[data-portal-design],.studio-head,.studio-reply")
        .count(),
      0,
    );
    assert.ok(!requests.includes("/hr/recruitment/reply-counts"));
    assert.equal(writes.length, 1);
    assert.deepEqual(errors, []);
    console.log(
      "Studio scope, vacancy, keyboard, inbox and composer passed",
      width,
    );
    await page.close();
  }
} finally {
  await browser.close();
}
