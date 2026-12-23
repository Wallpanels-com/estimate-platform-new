// Local build only. All records, capsules, and file bytes are synthetic.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = new URL(process.env.QA_ORIGIN || "http://127.0.0.1:5248");
assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const fields = [
  { key: "english", label: "Английский" },
  { key: "skills", label: "Навыки и инструменты" },
  { key: "field_format", label: "Формат работы" },
];
const experience =
  "Графічний дизайнер\nз 09.2025 по 11.2026 (1 рік 3 місяці)\nСтудія, Київ\nВізуальна концепція, робота з фотографами, дизайн публікацій.\nМонтаж відео.\nДизайнер\nз 03.2024 по 08.2025 (1 рік 6 місяців)\nАгенція, Харків\nСтворення ілюстрацій для соціальних мереж.\nІлюстратор\nз 05.2023 по 06.2024 (1 рік 2 місяці)\nЖурнал, Львів";
const text =
  "Досвід роботи\n" +
  experience +
  "\nЗнання і навички\nFigma, Photoshop, Illustrator";
const person = {
  id: "applicant",
  vacancy_id: "v0",
  name: "Анна Коваль",
  phone: "+380 00 000 00 00",
  email: "anna@example.test",
  location: "Київ",
  source: "https://www.work.ua/employer/my/applicants/123/?jobId=123",
  channel: "work",
  answers: {
    "Years of experience": experience,
    Skills: "Figma, Illustrator, Photoshop",
    "English level": "B2",
    "Образование и курсы":
      "Університет\nДизайн\nВища, з 2018 по 2022 (4 роки)\nMotion Design\n2023",
    "Исходная анкета": text,
    "О себе":
      "Створюю графіку для соціальних мереж.\nПрацюю з українськими командами.",
    Ссылки: "https://example.test/portfolio",
  },
  intake_fields: fields,
  status: "new",
  extra_statuses: [],
  score: null,
  evidence: [],
  notes: "",
  contact_flags: [],
  version: 1,
  updated_at: new Date().toISOString(),
};
const review = {
  summary:
    "Ведёт проекты для социальных сетей от работы с фотографами до оформления публикаций. Работала в студии и агентстве.",
  experience: "3 г. 7 мес. · Графічний дизайнер · Дизайнер · Ілюстратор",
  strengths: [
    {
      text: "Готовит визуальные материалы для социальных сетей.",
      answer: "Створення ілюстрацій для соціальних мереж.",
      question: "CV · 1",
    },
  ],
  gaps: [
    {
      text: "Какие проекты вела самостоятельно?",
      answer: "Робота з фотографами",
      question: "CV · 2",
    },
  ],
};
const dir = ".local/cv-checks";
await mkdir(dir, { recursive: true });
try {
  const seed = await browser.newPage();
  await seed.setContent(
    "<style>body{font:18px sans-serif;margin:64px}h1{font-size:32px}</style><h1>Анна Коваль</h1><p>Графічний дизайнер</p><p>Figma, Illustrator, Photoshop</p>",
  );
  const pdf = await seed.pdf();
  await seed.close();
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    const captures = async (name) => {
      if (process.env.CV_SHOTS)
        await page.screenshot({
          path: dir + "/" + name + width + ".png",
          animations: "disabled",
        });
      const overflow = await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll(
            "dialog[open],.rc-profile-scroll,.modal-body",
          ),
        ]
          .filter((el) => el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
      );
      assert.deepEqual(
        overflow,
        [],
        name + " overflow " + JSON.stringify(overflow),
      );
    };
    page.setDefaultTimeout(6500);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") console.log(m.text().slice(0, 490));
    });
    let writes = 0,
      accountCalls = 0;
    await page.route("**/*", (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const path = url.pathname.slice(7);
      const reply = (json) => route.fulfill({ json });
      if (path === "/candidate-view")
        return reply({
          ...person,
          vacancy: "SMM",
          profile: { skills: person.answers.Skills },
          filename: "Резюме.pdf",
          text,
          review,
          expires: new Date(Date.now() + 3600000).toISOString(),
        });
      if (
        path === "/candidate-view/resume" ||
        path === "/hr/candidate-files/test/preview"
      )
        return route.fulfill({ body: pdf, contentType: "application/pdf" });
      if (path === "/auth/me") {
        accountCalls++;
        return reply({
          id: "one",
          role: "admin",
          name: "QA",
          is_active: true,
          studio_enabled: true,
          workspace_preview_enabled: true,
          can_manage_access: true,
          hr_preview_sections: ["overview", "recruitment", "employees"],
          page_access: ["estimates"],
          onboarding_completed: true,
        });
      }
      if (path === "/hr/vacancies")
        return reply([
          {
            id: "v0",
            name: "SMM",
            count: 1,
            archived: false,
            updated_at: person.updated_at,
            intake_fields: fields,
          },
        ]);
      if (
        path === "/hr/vacancies/v0/intake-fields" &&
        req.method() === "PATCH"
      ) {
        writes++;
        return reply(req.postDataJSON().fields);
      }
      if (req.method() !== "GET") return route.abort();
      if (path.endsWith("/candidates"))
        return reply({
          items: [person],
          page: 1,
          total: 1,
          counts: { all: 1 },
        });
      if (path.endsWith("/files"))
        return reply([
          {
            id: "test",
            name: "Коваль Анна Резюме.pdf",
            size: 120504,
            resume: true,
          },
        ]);
      if (path.endsWith("/ai"))
        return reply({
          enabled: true,
          review: {
            content: { ...review, message_uk: "Hello" },
            message_draft: "Hello",
            stale: false,
          },
        });
      if (path.endsWith("/feed"))
        return reply({ cursor: "a", feeds: {}, enabled: false });
      if (path.endsWith("/google"))
        return reply({ google_connected: true, inbox: true });
      return reply([]);
    });
    try {
      await page.goto(origin.origin + "/candidate-view#" + "a".repeat(96));
      await page.locator(".cv-sheet").first().waitFor();
      await page
        .locator(".cv-text-layer span")
        .first()
        .waitFor({ state: "attached" });
      assert.equal(accountCalls, 0);
      assert.equal(
        await page.locator(".language-switch, img, [download]").count(),
        0,
      );
      await captures("guest");
      await page.getByRole("button", { name: "Увеличить" }).click();
      await page.getByText("125%").waitFor();
      await captures("zoom");
      await page.addInitScript(() => {
        localStorage.setItem("wallpanels.token", "test");
        localStorage.setItem("wallpanels.ui-language", "ru");
      });
      await page.goto(origin.origin + "/hr-preview/recruitment");
      await page.locator(".hr-name").first().click();
      await page
        .locator(".cv-actions button[aria-label^=Просмотреть]")
        .first()
        .click();
      await page
        .locator("dialog.cv-reader .cv-text-layer span")
        .first()
        .waitFor({ state: "attached" });
      await captures("preview");
      await page.keyboard.press("Escape");
      await page.locator("dialog.cv-reader").waitFor({ state: "detached" });
      const timeline = page.locator("#hr-ai-panel .cv-timeline");
      await timeline.waitFor();
      assert.equal(await page.locator(".cv-tenure").innerText(), "3 г. 7 мес.");
      assert.equal(await timeline.locator(".cv-position").count(), 2);
      assert.match(await timeline.innerText(), /09.2025 — 11.2026/);
      await timeline.locator(".cv-duties summary").press("Enter");
      assert.match(await timeline.innerText(), /Монтаж відео/);
      await timeline.locator(".cv-more").click();
      assert.equal(await timeline.locator(".cv-position").count(), 3);
      await timeline.scrollIntoViewIfNeeded();
      await captures("timeline");
      await timeline.locator(".cv-more").click();
      const eye = page
        .locator(".cv-actions button[aria-label^=Просмотреть]")
        .first();
      await eye.focus();
      await page.keyboard.press("Enter");
      await page.locator("dialog.cv-reader .cv-sheet").first().waitFor();
      await page.keyboard.press("Escape");
      await page.locator("dialog.cv-reader").waitFor({ state: "detached" });
      assert.ok(await eye.evaluate((el) => el === document.activeElement));
      assert.equal(
        await page.locator(".cv-actions button[aria-label^=Скачать]").count(),
        1,
      );

      assert.equal(
        await page.locator("#hr-application-panel .co-entry").count(),
        0,
      );
      await page.locator('[aria-controls="hr-application-panel"]').click();
      await captures("application");
      assert.equal(await page.locator(".cv-library:visible").count(), 0);
      assert.equal(
        await page.locator(".cv-info :is(button,input,textarea)").count(),
        0,
      );
      assert.ok(
        await page.locator("#hr-card-edit textarea[name=notes]").isEditable(),
      );
      const jobs = page.locator(".cv-job");
      assert.equal(await jobs.count(), 3);
      assert.equal(
        await jobs.locator("summary strong").first().innerText(),
        "Студія",
      );
      await jobs.first().locator("summary").press("Enter");
      assert.match(await jobs.first().innerText(), /Монтаж відео/);
      await page.locator(".cv-info").first().scrollIntoViewIfNeeded();
      await captures("experience");
      await page.locator(".cv-long summary").first().click();
      await page.locator(".cv-study").scrollIntoViewIfNeeded();
      assert.equal(await page.locator(".cv-study > div").count(), 2);
      await captures("answers");
      await page.locator(".cv-original > summary").click();
      await page
        .locator(".cv-original .cv-sheet")
        .first()
        .scrollIntoViewIfNeeded();
      await page
        .locator(".cv-original .cv-text-layer span")
        .first()
        .waitFor({ state: "attached" });
      await page.locator(".cv-original .cv-unfilled summary").click();
      await page.locator(".cv-original .cv-prose").scrollIntoViewIfNeeded();
      await captures("original");
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", { name: /Добавить кандидата/ })
        .first()
        .click();
      const dialog = page.locator("dialog.hr-create-candidate");
      await dialog.locator('input[name="name"]').fill("QA Draft");
      await dialog.locator('input[type="file"]').first().setInputFiles({
        name: "test.pdf",
        mimeType: "application/pdf",
        buffer: pdf,
      });
      await dialog.getByText("Настроить поля").click();
      await dialog
        .getByRole("button", { name: "Переименовать Английский" })
        .click();
      await dialog.getByLabel("Название поля").fill("Язык");
      await captures("configure");
      await dialog.getByRole("button", { name: "Опустить Язык" }).click();
      await dialog
        .getByRole("button", { name: "Скрыть Формат работы" })
        .click();
      await dialog.getByText("Сохранить поля").click();
      await dialog.getByText("Настроить поля").waitFor();
      assert.equal(writes, 1);
      assert.equal(
        await dialog.locator('[name="name"]').inputValue(),
        "QA Draft",
      );
      assert.equal(
        await dialog.locator(".cv-picker span").innerText(),
        "test.pdf",
      );
      assert.deepEqual(
        await dialog
          .locator(".cv-form-layout input")
          .evaluateAll((els) => els.map((el) => el.name)),
        ["skills", "english"],
      );
      await captures("added");
      await dialog.getByText("Настроить поля").click();
      await dialog.locator(".cv-config-more summary").click();
      await dialog
        .getByRole("button", { name: "Формат работы", exact: true })
        .click();
      await dialog.getByRole("button", { name: "Добавить поле" }).click();
      await dialog.getByLabel("Название поля").fill("Язык");
      assert.ok(await dialog.getByText("Сохранить поля").isDisabled());
      await dialog.getByText("Отмена", { exact: true }).click();
      assert.equal(writes, 1);
      assert.equal(await dialog.locator(".cv-form-layout input").count(), 2);
      assert.equal(await dialog.locator("input[type=file]:visible").count(), 0);
      assert.deepEqual(errors, []);
      console.log("Candidate and guest reader passed", width);
    } catch (e) {
      console.log(errors);
      await page.screenshot({ path: dir + "/error.png" });
      throw e;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
