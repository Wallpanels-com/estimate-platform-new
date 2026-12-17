// Isolated UI test. Synthetic camera/microphone, loopback only, all API routes intercepted.
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = new URL(process.env.QA_ORIGIN || "http://127.0.0.1:5248");
assert(["localhost", "127.0.0.1"].includes(origin.hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
  ],
});
const job = { id: "j", name: "Interior Architect", archived: false };
const session = {
  role: "invite",
  consent_required: true,
  title: "Знакомство с командой",
  vacancy: job.name,
  questions: ["Как организуете работу?"],
  answered: 0,
  preview: true,
  videos: [false],
};
const lib = "/hr/video-interviews";
const errors = [];
try {
  for (const width of [1320, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 880 },
      serviceWorkers: "block",
    });
    let answer,
      mime,
      viewed = false;
    let granted = false,
      saved = false,
      delivered = 0;
    page.setDefaultTimeout(4500);
    const capture = async (name) => {
      if (process.env.QA_VIDEO_PATH) await page.waitForTimeout(425);
      if (process.env.QA_VIDEO_PATH)
        await page.screenshot({
          path: process.env.QA_VIDEO_PATH + "/" + name + width + ".png",
        });
    };
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.on("dialog", (d) => d.accept());
    await page.addInitScript(() => {
      localStorage.setItem("wallpanels.token", "synthetic");
      localStorage.setItem("wallpanels.ui-language", "ru");
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const path = url.pathname.slice("/api/v1".length);
      const reply = (json) => route.fulfill({ json });
      if (req.method() === "POST") {
        if (path === "/hr/candidates/candidate/interview/reviewed") {
          viewed = true;
          return route.fulfill({ status: 204 });
        }
        if (path === lib) {
          saved = req.postDataBuffer().length > 2000;
          return reply({});
        }
        if (path === "/hr/candidates/candidate/interview") {
          assert.equal(req.postDataJSON().template_id, "i");
          return reply({
            questions: session.questions,
            answered: 0,
            revision: 1,
            template_id: "i",
            invite: "synthetic",
            invite_until: new Date(Date.now() + 86400000).toISOString(),
          });
        }
        if (path === "/interviews/consent") {
          granted = req.headers()["x-interview-consent"] === "video-v1";
          return route.fulfill({ status: 204 });
        }
        if (path === "/interviews/0" && granted) {
          answer = req.postDataBuffer();
          mime = req.headers()["content-type"];
          delivered++;
          if (delivered === 1) return route.fulfill({ status: 503 });
          return reply({ ...session, answered: 1 });
        }
        errors.push("Unexpected write " + path);
        return route.abort();
      }
      if (path === "/hr/recruitment/mail/candidate")
        return reply({
          sender: "hr@example.test",
          inbox: true,
          connected: true,
          items: [],
          replies: [],
          template: { revision: 1, body: "Welcome", subject: "Invitation" },
        });
      if (path === "/auth/me")
        return reply({
          id: "owner",
          owner_preview: true,
          is_active: true,
          role: "admin",
          name: "Demo",
          workspace_preview_enabled: true,
          studio_enabled: true,
          estimate_mode: "create",
          can_manage_access: true,
          hr_preview_sections: ["overview", "recruitment", "employees"],
          employee_pilot_enabled: true,
          employee_sections: ["tasks"],
          page_access: ["estimates", "hr_preview_recruitment"],
          onboarding_completed: true,
        });
      if (path === "/hr/vacancies")
        return reply([job, { ...job, id: "j2", name: "QA Engineer" }]);
      if (path === lib)
        return reply(
          saved
            ? [
                {
                  ...session,
                  id: "i",
                  revision: 1,
                  vacancy_id: "j",
                  active: true,
                  prompts: [{ text: session.questions[0], seconds: 2 }],
                  sent: 2,
                  completed: 1,
                  created_at: "2026-10-01",
                },
              ]
            : [],
        );
      if (path === lib + "/badge") return reply({ pending: 0 });
      if (path === "/interviews") return reply(session);
      if (path === "/hr/vacancies/j/candidates")
        return reply({
          items: [
            {
              id: "candidate",
              name: "QA Applicant",
              email: "candidate@example.test",
            },
          ],
        });
      if (path === lib + "/sessions")
        return reply({
          items: [
            {
              id: "candidate",
              name: "QA Applicant",
              vacancy: job.name,
              title: session.title,
              answered: 1,
              total: 1,
              completed_at: new Date().toISOString(),
            },
          ],
          more: false,
        });
      if (path === "/hr/candidates/candidate/interview/0")
        return route.fulfill({ body: answer, contentType: mime });
      if (path === lib + "/clips/answer")
        return reply({
          state: "ready",
          transcript: {
            language: "ru",
            segments: [{ start: 0.15, text: "Сначала планирую проект" }],
          },
        });
      if (path === "/hr/candidates/candidate/interview" && answer)
        return reply({
          answered: 1,
          questions: session.questions,
          clips: ["answer"],
          revision: 2,
        });
      if (path === "/hr/candidates/candidate/interview")
        return reply({ questions: [], answered: 0, revision: 0 });
      return reply([]);
    });
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const flow = async () => {
      await btn("Проверить камеру и микрофон").click();
      await btn("Начать запись").click();
      await btn("Остановить").waitFor();
      await page.waitForTimeout(1350);
      await btn("Остановить").click();
    };
    const verify = async () =>
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
      );
    try {
      await page.goto(origin.origin + "/hr-preview/video-interviews");
      await btn("Создать интервью").click();
      await page.getByPlaceholder("Название интервью").fill(session.title);
      await page.locator('[aria-label="Вопрос 1"]').fill(session.questions[0]);
      await capture("editor");
      await verify();
      const control = page.locator(".iv-fields [role=combobox]").first();
      if (await control.count()) {
        await control.click();
        await page.getByRole("option", { name: "QA Engineer" }).waitFor();
        await capture("dropdown");
        await page.keyboard.press("Escape");
        assert(await control.evaluate((el) => document.activeElement === el));
      }
      await btn("Записать видео").click();
      await flow();
      await btn("Использовать запись").click();
      await btn("Сохранить").click();
      await btn("Пригласить").waitFor();
      assert(saved);
      await capture("library");
      await verify();
      await btn("Пригласить").click();
      await page.getByText("QA Applicant").click();
      await btn("Создать ссылку").waitFor();
      await capture("invite");
      await verify();
      await btn("Создать ссылку").click();
      await btn("Отправить по почте").click();
      await page
        .locator(".mail-compose")
        .getByText(/interview#synthetic/)
        .first()
        .waitFor();
      await capture("email");
      await verify();
      await page.goto(origin.origin + "/interview#synthetic");
      const consent = btn("Перейти к вопросам");
      await consent.waitFor();
      assert(await consent.isDisabled());
      await capture("consent");
      await verify();
      await page.getByRole("checkbox").check();
      await consent.click();
      await flow();
      await btn("Отправить ответ").click();
      await page.getByText(/Ответ не отправлен/).waitFor();
      await btn("Отправить ответ").click();
      await page.getByText("Спасибо за интервью!").waitFor();
      assert.equal(delivered, 2);
      await page.goto(origin.origin + "/hr-preview/video-interviews");
      await btn("Прохождение").click();
      await page.getByText("QA Applicant").click();
      await btn("Смотреть").click();
      const stamp = page.getByText("Сначала планирую проект");
      await stamp.waitFor();
      assert(!viewed);
      await stamp.click();
      await page.locator(".iv-analysis button[aria-current=time]").waitFor();
      assert(viewed);
      await capture("player");
      await verify();
      await page.close();
      console.log("Public recording + library OK", width);
    } catch (err) {
      await capture("failure");
      console.log(
        await page
          .locator("body")
          .innerText()
          .then((x) => x.slice(-500)),
      );
      throw err;
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
