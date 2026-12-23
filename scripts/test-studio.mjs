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
  phone: "+1 212 555 0158",
  vacancy_id: "v0",
  answers: {},
  channel: "manual",
  source: "Manual",
  extra_statuses: [],
  status: "new",
  notes: "",
  version: 1,
  contact_flags: ["phone_plus7", "email_ru"],
  score: null,
  evidence: [],
  updated_at: new Date().toISOString(),
};
const jobs = Array.from({ length: 11 }, (_, i) => ({
  id: "v" + i,
  name: i ? "Position " + i : "Interior Architect",
  count: [1, 38, 1420][i] ?? 0,
  archived: false,
  updated_at: person.updated_at,
}));
try {
  const login = await browser.newPage();
  login.setDefaultTimeout(5000);
  let submits = 0;
  await login.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin.origin) return route.abort();
    if (url.pathname === "/api/v1/auth/settings")
      return route.fulfill({ json: { self_registration: true } });
    if (url.pathname === "/api/v1/auth/login") {
      submits++;
      await new Promise((resolve) => setTimeout(resolve, 350));
      return route.fulfill({
        status: 401,
        json: { detail: "Invalid credentials" },
      });
    }
    return url.pathname.startsWith("/api/") ? route.abort() : route.continue();
  });
  await login.goto(origin.origin + "/login");
  await login.getByRole("button", { name: "Русский" }).click();
  await login.fill("#entry-login", "test");
  await login.fill("#entry-password", "fixture");
  await login.getByRole("button", { name: "Показать пароль" }).click();
  assert.equal(await login.getAttribute("#entry-password", "type"), "text");
  await login.getByRole("button", { name: "Скрыть пароль" }).click();
  await login.locator("#entry-password").press("Enter");
  await login.locator("#entry-password").press("Enter");
  await login.getByText("Проверьте логин и пароль.").waitFor();
  assert.equal(submits, 1);
  await login.getByRole("button", { name: "English" }).click();
  assert.equal(await login.inputValue("#entry-login"), "test");
  for (const width of [320, 390, 768, 1024, 1440]) {
    await login.setViewportSize({ width, height: 780 });
    assert(
      await login.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await login.goto(origin.origin + "/register");
  assert.equal(
    await login.locator("#entry-password").getAttribute("minlength"),
    "12",
  );
  await login.close();
  for (const width of [1440, 1280, 1024, 768, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 920 } });
    page.setDefaultTimeout(5200);
    let registerState;
    let first = false,
      sent = null,
      cv = null,
      updated = false;
    const review = () => ({
      enabled: true,
      review: {
        resume: updated,
        content: {
          summary: updated ? "Чертежи в AutoCAD." : "Уровень B2.",
          summary_sources: updated
            ? [
                {
                  text: "Чертежи в AutoCAD.",
                  question: "CV · 1",
                  answer: "Interior architect working with AutoCAD.",
                },
              ]
            : [],
          strengths: [
            {
              text: "Опыт работы в команде.",
              question: "Как проходили проекты?",
              answer: "В команде из пяти специалистов.",
            },
          ],
          experience: "",
          gaps: [
            {
              text: "Только удалённая работа.",
              question: "Предпочтения по формату работы?",
              answer: "Рассматриваю только удалённую работу.",
            },
          ],
          message_uk: "Hello",
        },
        message_draft: "Hello",
        created_at: person.updated_at,
        updated_at: person.updated_at,
        created_by: "QA",
        stale: false,
      },
    });
    let feedChanged = false;
    let pilot = false,
      owner = true,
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
        if (first && req.method() === "POST") {
          if (path === "/hr/recruitment/mail/applicant") {
            sent = {
              ...req.postDataJSON(),
              state: "sent",
              created_at: new Date().toISOString(),
              id: "first",
              actor: "QA",
            };
            return respond(sent);
          }
          if (path === "/hr/candidates/applicant/files") {
            cv = { id: "file-one", name: "Test.txt", size: 44, resume: false };
            return respond(cv);
          }
          if (
            path === "/hr/candidates/applicant/ai" &&
            cv &&
            req.postDataJSON().resume_id === cv.id
          ) {
            cv.resume = updated = true;
            return respond(review());
          }
        }
        if (
          path === "/operations/hr-preview-check" &&
          req.postDataJSON().section === "employees"
        )
          return respond({ running: false });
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
          studio_enabled: true,
          estimate_mode: pilot ? "view" : "create",
          can_manage_access: owner && !registerState,
          hr_preview_pilot: !!registerState,
          owner_preview: false,
          hr_preview_sections: ["overview", "recruitment", "employees"],
          employee_pilot_enabled: true,
          employee_sections: ["tasks"],
          page_access: ["estimates"],
          onboarding_completed: true,
        });
      if (path === "/estimates/managers")
        return respond(
          [
            "Alex Vega",
            "Dana Lee",
            "Paul Hill",
            "Jane May",
            "John King",
            "New Manager",
            "Mary Razumna",
            "Anthony Philipson",
          ].map((name, i) => ({ id: String(i), name })),
        );
      if (path === "/estimates/managers/photos") return respond({});
      if (path === "/estimates/e0")
        return respond({
          id: "e0",
          title: "Project 0",
          type: "final",
          updated_at: person.updated_at,
          final_total: "1200",
          zones: [
            {
              id: "z",
              label: "Kitchen",
              subtotal: "1200",
              line_items: [],
              images: [],
            },
          ],
          line_items: [],
        });
      if (path === "/estimates") {
        const names = [
          "Alex Vega",
          "Dana Lee",
          "Mary Razumna",
          "Paul Hill",
          "Jane May",
          "Anthony Philipson",
          "Chris Allen",
          "John King",
        ];
        return respond(
          [...names, names[0], null].map((name, i) => ({
            id: "e" + i,
            created_by: name,
            updated_by: names[1 - i] ?? "Editor Only",
            title: "Project " + i,
            client_name: "Customer",
            type: i === names.length ? "pre" : "final",
            updated_at: person.updated_at,
            final_total: "1200",
          })),
        );
      }
      if (path === "/hr-preview/employees")
        return respond({
          section: "employees",
          roster_sync: registerState,
          schema_version: 1,
          mode: "snapshot",
          summary: "Test",
          captured_at: person.updated_at,
          as_of: person.updated_at,
          state: "ready",
          notices: [],
          metrics: [],
          sources: [
            {
              id: "src",
              title: "Employees",
              url: "https://docs.google.com/spreadsheets/d/synthetic/edit",
              tabs: [],
              state: "stale",
              error_code: "access",
              error: "Google требует входа",
              last_success_at: "2026-12-11T11:00:00Z",
            },
          ],
          columns: [
            "name",
            "title",
            "department",
            "status",
            "phone",
            "email",
            "location",
            "start_date",
          ].map((key) => ({ key, label: key, type: "text" })),
          rows: [
            {
              id: "staff-one",
              staff_key: "test",
              name: "Test Person",
              title: "Architect",
              department: "Design",
              status: "active",
              email: "staff@example.test",
              phone: person.phone,
              location: "New York",
              start_date: "2023-05-05",
              source_id: "src",
              source_tab: "Roster",
              source_row: 2,
            },
          ],
        });
      if (path === "/hr/candidates/applicant/ai") return respond(review());
      if (path === "/hr/candidates/applicant/files")
        return respond(
          cv
            ? [
                cv,
                {
                  id: "file-two",
                  name: "Portfolio-" + "project".repeat(20) + ".pdf",
                  size: 6321,
                },
                { id: "file-three", name: "Image.jpg", size: 2178 },
              ]
            : [],
        );
      if (first && path.endsWith("/mail/applicant"))
        return respond({
          sender: "hr@example.test",
          inbox: true,
          connected: true,
          items: sent ? [sent] : [],
          replies: [],
          template: { revision: 1, body: "Welcome", subject: "Invitation" },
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
      if (path.endsWith("/feed"))
        return respond({
          cursor: feedChanged ? "b" : "a",
          revision: feedChanged ? "2" : "1",
          enabled: width === 1440 && !feedChanged,
          feeds: {},
        });
      if (path.endsWith("/recruitment/google"))
        return respond({
          oauth_ready: true,
          google_connected: true,
          inbox: true,
        });
      if (path.endsWith("/reply-counts"))
        return respond(
          seen
            ? []
            : [
                {
                  candidate: person.id,
                  name: person.name + " | Дизайн інтер’єру Київ",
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
          can_reconnect: true,
          items: [
            {
              id: "sent",
              state: "sent",
              body: "Welcome",
              subject: "Invitation",
              created_at: "2020-01-01T00:00:00Z",
              actor: "HR",
              recipient: person.email,
            },
          ],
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
    // Two authors edit each other's estimates. Editors and anonymous rows
    // must not inflate the count or appear as authors in Studio.
    await page.goto(origin.origin + "/?page=2");
    const authors = async (count) => {
      await page.waitForFunction(
        (n) => document.querySelectorAll(".estimate-row").length === n,
        count,
      );
      return page.locator(".estimate-row .studio-author").allTextContents();
    };
    const avatar = (name) => page.getByRole("button", { name, exact: true });
    await avatar("Alex Vega").waitFor();
    assert.equal(await avatar("Alex Vega").locator("small").innerText(), "2");
    assert.equal(await avatar("Dana Lee").locator("small").innerText(), "1");
    assert.equal(await page.locator(".studio-all-people").count(), 0);
    assert.equal(await page.locator(".person-filter").count(), 8);
    assert.equal(
      await avatar("Anthony Philipson").locator("b").innerText(),
      "AP",
    );
    for (const viewport of width >= 768
      ? [1100, 1321, width]
      : [320, 375, 430, 601, 768, 390]) {
      await page.setViewportSize({ width: viewport, height: 920 });
      if (viewport <= 430) {
        const buttons = page.locator(".person-filter");
        assert(
          await buttons.evaluateAll((nodes) =>
            nodes.every((el) => {
              const { width, height } = el.getBoundingClientRect();
              return width >= 44 && Math.abs(width - height) < 1;
            }),
          ),
          `Manager avatars must stay round and tappable at ${viewport}px`,
        );
        assert(
          await el(".register-toolbar input").evaluate(
            (input) => parseFloat(getComputedStyle(input).fontSize) >= 16,
          ),
          "Do not trigger iPhone zoom when focusing search",
        );
      }
      const overlapping = await page.evaluate(() => {
        const boxes = Array.from(
          document.querySelectorAll(
            ".register-people button,.register-toolbar > .search-field",
          ),
          (el) => el.getBoundingClientRect(),
        );
        return boxes.some(
          (a, i) =>
            a.left < 0 ||
            a.right > innerWidth ||
            boxes
              .slice(i + 1)
              .some(
                (b) =>
                  a.left < b.right &&
                  b.left < a.right &&
                  a.top < b.bottom &&
                  b.top < a.bottom,
              ),
        );
      });
      assert.equal(
        overlapping,
        false,
        `Manager filters overlap at ${viewport}px`,
      );
    }
    for (const name of ["Mary Razumna", "Anthony Philipson"]) {
      await avatar(name).click();
      await page.waitForSelector(
        `.person-filter[aria-label="${name}"][aria-pressed="true"]`,
      );
      assert.deepEqual(await authors(1), [name]);
    }
    await el(".people-reset").click();
    await authors(10);
    assert.equal(await avatar("New Manager").locator("small").innerText(), "0");
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
      0,
    );
    await avatar("Alex Vega").click();
    assert.deepEqual(await authors(2), ["Alex Vega", "Alex Vega"]);
    assert.ok(!new URL(page.url()).searchParams.has("page"));
    await el(".estimate-pulse button:nth-child(2)").click();
    assert.deepEqual(await authors(1), ["Alex Vega"]);
    assert.equal(await avatar("Alex Vega").locator("small").innerText(), "1");
    await el(".estimate-pulse button:first-child").click();
    await authors(2);
    await avatar("Dana Lee").click();
    assert.deepEqual(await authors(1), ["Dana Lee"]);
    await el(".people-reset").click();
    assert.equal((await authors(10)).length, 10);
    await avatar("John King").click();
    assert.deepEqual(await authors(1), ["John King"]);
    await avatar("John King").click();
    await authors(10);
    assert.equal(
      await el(".studio-sections a").getAttribute("href"),
      "/employee-pilot",
    );
    assert.ok(!requests.includes("/employee-pilot"));
    await go();
    await el(".studio-reply").waitFor();
    assert.equal(await el(".studio-reply").innerText(), "1");
    if (width === 390) {
      await page.setViewportSize({ width: 320, height: 640 });
      const pager = el(".hr-pagination");
      await pager.waitFor();
      assert(
        await pager.evaluate(
          (node) =>
            node.getBoundingClientRect().top >=
            document.querySelector(".hr-toolbar").getBoundingClientRect().bottom,
        ),
        "Recruitment pagination must not cover the filters on a short screen",
      );
      await page.setViewportSize({ width, height: 920 });
    }
    if (width === 1440) {
      // A manual update on another account must refresh the visible board
      // without waiting for the 20 / 30 second periodic refetches.
      await page.waitForResponse((response) =>
        response.url().includes("/hr/recruitment/feed?after=a"),
      );
      const reload = ["/hr/vacancies", "/hr/vacancies/v0/candidates"].map(
        (path) =>
          page.waitForResponse(
            (response) => new URL(response.url()).pathname === "/api/v1" + path,
          ),
      );
      feedChanged = true;
      await Promise.all(reload);
    }
    const capture = async (name) => {
      await page.waitForFunction(() => document.fonts.status === "loaded");
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
        0,
        name,
      );
      if (process.env.STUDIO_SHOTS)
        await page.screenshot({
          animations: "disabled",
          path:
            (process.env.STUDIO_SHOTS_DIR || "/tmp") +
            "/qa" +
            name +
            width +
            ".png",
        });
    };
    await el("tr[data-has-reply] .studio-reply").waitFor();
    await page.waitForFunction(
      () =>
        getComputedStyle(
          document.querySelector("tr[data-has-reply] td:nth-child(2)"),
        ).backgroundColor === "rgb(239, 250, 244)",
    );
    const badges =
      '.studio-head a[href="/hr-preview"] .studio-count,.design-tabs a[href="/hr-preview/recruitment"] .studio-count';
    assert.deepEqual(await page.locator(badges).allTextContents(), ["1", "1"]);
    const notice = el(".rc-unread .choice-trigger");
    await notice.press("ArrowDown");
    await el(".studio-notifications .choice-menu:popover-open").waitFor();
    assert.equal(
      await page.locator(".studio-notifications [role=option]").count(),
      1,
    );
    assert.equal(
      await page.locator(".candidate-contact-line .contact-symbol").count(),
      2,
    );
    await capture("menu");
    const option = el(".studio-notifications [role=option]");
    assert.ok(
      await option.evaluate(
        (e) =>
          e.scrollWidth <= e.clientWidth &&
          e.getBoundingClientRect().right <= innerWidth,
      ),
    );

    await key("Escape");
    assert.ok(await notice.evaluate((e) => document.activeElement === e));
    await page.getByRole("button", { name: "Почта HR" }).click();
    await el(".mailbox-grid").waitFor();
    await capture("settings");
    await key("Escape");
    const vacancy = el(".rc-vacancies .choice-trigger");
    await vacancy.press("ArrowDown");
    await el(".studio-choice-search").waitFor();
    await capture("vacancies");
    const countGrid = await page
      .locator(".choice-menu:popover-open [role=option] .rc-count")
      .evaluateAll((nodes) =>
        nodes.slice(0, 3).map((n) => {
          const { width, height, x } = n.getBoundingClientRect();
          return [width, height, x];
        }),
      );
    assert.equal(countGrid.length, 3);
    assert.equal(
      new Set(countGrid.map((row) => JSON.stringify(row))).size,
      1,
      JSON.stringify(countGrid),
    );
    const jobSearch = el(".studio-choice-search");
    const vacanciesList = page.locator(".rc-vacancies [role=listbox]");
    await jobSearch.fill("No such vacancy");
    await key("Enter");
    assert.ok(await jobSearch.evaluate((e) => document.activeElement === e));
    assert.equal(await jobSearch.getAttribute("aria-activedescendant"), null);
    await jobSearch.fill("");
    await key("Tab");
    assert.ok(
      await vacanciesList.evaluate((e) => document.activeElement === e),
    );
    await key("End");
    assert.equal(
      await vacanciesList
        .locator('[role="option"]')
        .last()
        .getAttribute("data-active"),
      "true",
    );
    assert.ok(await vacanciesList.evaluate((list) => list.scrollTop > 0));
    await key("Shift+Tab");
    assert.ok(await jobSearch.evaluate((e) => document.activeElement === e));
    await jobSearch.fill("Architect");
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
    await el(".mail-read").waitFor();
    assert.deepEqual(await page.locator(".mail-subject").allTextContents(), [
      "Invitation",
      "Reply",
    ]);
    assert.equal(
      await el(".mail-compose input:not([type=file])").inputValue(),
      "Re: Reply",
    );
    await el(".rc-mail .ProseMirror").waitFor();
    await capture("conversation");
    assert.ok(
      await el(".mail-conversation").evaluate(
        (e) => e.scrollWidth <= e.clientWidth,
      ),
    );
    await el(".mail-attachments .button").scrollIntoViewIfNeeded();
    await capture("compose");
    assert.deepEqual(writes, []);
    await el(".mail-read").click();
    await el(".studio-reply").waitFor({ state: "detached" });
    assert.deepEqual(writes, [
      ["POST", "/hr/recruitment/mail/applicant/seen/m1"],
    ]);
    assert.equal(await page.locator(badges).count(), 0);
    await el(".rc-mail input[type=file]").setInputFiles({
      name: "test.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("test"),
    });
    await el(".mail-attachments .mail-file").click();
    assert.equal(await page.locator(".mail-attachments .mail-file").count(), 0);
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
    if (width === 1440 || width === 768) {
      first = true;
      await el(".hr-name").click();
      await page.getByRole("tab", { name: /Разбор/ }).click();
      await el(".rc-summary").waitFor();
      await el(".cv-library-bar input[accept]").setInputFiles({
        name: "Test.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Interior architect working with AutoCAD."),
      });
      await page
        .getByText("Чертежи в AutoCAD.", { exact: true })
        .first()
        .waitFor();
      await el(".cv-evidence summary").click();
      await el(".cv-evidence blockquote").waitFor();
      assert.equal(
        await el(".cv-evidence .review-source small").innerText(),
        "Цитата из резюме",
      );
      for (const area of [".review-strengths", ".review-limits"]) {
        const disclosure = el(area + " .candidate-answer summary");
        await disclosure.press("Enter");
        await el(area + " .review-source blockquote").waitFor();
        assert.deepEqual(
          await page.locator(area + " .review-source small").allTextContents(),
          ["Вопрос", "Ответ кандидата"],
        );
      }
      assert(
        await el(".rc-profile").evaluate(
          (d) => !d.scrollTop && d.scrollWidth <= d.clientWidth,
        ),
      );
      await capture("cv");
      await page.getByRole("tab", { name: /Анкета/ }).click();
      await el(".hr-contact-flags").waitFor();
      assert.equal(await page.locator(".cv-library .cv-file").count(), 3);
      assert(
        await el(".rc-profile-scroll").evaluate((panel) => {
          const files = panel.querySelector(".cv-library");
          const alert = panel.querySelector(".hr-contact-flags");
          return (
            panel.scrollWidth <= panel.clientWidth &&
            alert.getBoundingClientRect().top -
              files.getBoundingClientRect().bottom >=
              12
          );
        }),
      );
      await capture("application");
      await page.getByRole("tab", { name: /Почта/ }).click();
      await page
        .getByRole("button", { name: "Отправить", exact: true })
        .click();
      await el("[data-just-sent]").waitFor();
      await page.waitForFunction(
        () =>
          document.querySelector(".mail-compose input")?.value ===
          "Re: Invitation",
      );
      await capture("first");
      assert.equal(await page.locator(".mail-entry").count(), 1);
      assert.equal(sent.body, "Welcome");
      await key("Escape");
      first = false;
    }
    await page.goto(origin.origin + "/hr-preview/employees");
    await page.getByText("Test Person", { exact: true }).first().waitFor();
    assert.equal(await page.locator(".roster-sync, .hrp-asof").count(), 0);
    await capture("employees");
    await page.getByRole("button", { name: "Добавить сотрудника" }).click();
    const statusField = el(".roster-editor .choice-trigger");
    await statusField.focus();
    await key("Enter");
    await page.locator('.roster-editor [role="listbox"]').waitFor();
    await capture("staff-choice");
    await key("Escape");
    await page.waitForFunction(() =>
      document.activeElement?.matches(".roster-editor .choice-trigger"),
    );
    await key("Escape");
    await page.locator(".roster-editor").waitFor({ state: "detached" });
    registerState = {
      connected: false,
      available: true,
      fresh: false,
      reason: "access",
      last: "2026-12-11T11:00:00Z",
    };
    await page.reload();
    await page.getByText("Google Sheets не подключены").waitFor();
    await page
      .getByRole("button", { name: "Подключить Google Sheets" })
      .waitFor();
    for (const path of ["video-interviews", "reports"]) {
      await page
        .locator(`.design-tabs a[href="/hr-preview/${path}"]`)
        .waitFor();
    }
    await capture("roster");
    registerState = {
      connected: true,
      available: true,
      fresh: true,
      last: new Date().toISOString(),
    };
    await page.reload();
    await page.locator('.roster-sync[data-fresh="true"]').waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "Подключить Google Sheets" })
        .count(),
      0,
    );
    await page.getByText("Test Person", { exact: true }).first().click();
    await el(".staff-sheet[open]").waitFor();
    await capture("staff");
    await key("Escape");
    await go();
    await el(".hr-name").waitFor();
    registerState = undefined;
    owner = false;
    requests.length = 0;
    // Switch the session in-place, like a sign-in in another tab.
    await page.evaluate(() => {
      localStorage.setItem("wallpanels.token", "second-test-account");
      window.dispatchEvent(
        new StorageEvent("storage", { key: "wallpanels.token" }),
      );
    });
    await el(".studio-head").waitFor();
    await el(".hr-name").waitFor();
    await page.waitForFunction(
      () => !document.querySelector(".studio-head a[href='/users']"),
    );
    assert.equal(await page.locator(".studio-reply").count(), 0);
    assert.ok(requests.includes("/hr/recruitment/reply-counts"));
    assert.equal(
      await page.getByRole("button", { name: "Почта HR" }).count(),
      0,
    );
    pilot = true;
    await page.goto(origin.origin);
    await avatar("Alex Vega").waitFor();
    assert.equal(
      await page
        .locator(
          ".row-actions button,.studio-head a[href='/users'], .studio-head a[href='/crm-reports']",
        )
        .count(),
      0,
    );
    assert.equal(
      await page.getByText("Новая смета", { exact: true }).count(),
      0,
    );
    await el('a[href="/estimates/e0"]').click();
    await el(".estimate-viewer section").waitFor();
    assert.equal(
      await page
        .locator(".estimate-viewer input,.estimate-viewer button")
        .count(),
      0,
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
      0,
    );
    assert.deepEqual(writes, [
      ["POST", "/hr/recruitment/mail/applicant/seen/m1"],
    ]);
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
