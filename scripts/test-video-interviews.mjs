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
  blocks: [{ name: "Личный вклад", text: "Как организуете работу?" }],
  welcome: { name: "Начало", text: "Добро пожаловать!", video: true },
  videos: [true],
};
const lib = "/hr/video-interviews";
const errors = [];
try {
  for (const [width, height] of [
    [1320, 880],
    [1280, 600],
    [390, 740],
    [320, 635],
  ]) {
    if (process.argv.includes("--desktop") && width < 1024) continue;
    const context = await browser.newContext({
      viewport: { width, height },
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    const preview = width === 1320 || width === 320;
    let transientFailures = width === 1320 ? 2 : 0;
    let current;
    let answer,
      prompt,
      mime,
      viewed = false;
    let granted = false,
      saved = false,
      delivered = 0;
    page.setDefaultTimeout(10000);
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
    let edited;
    let deleted = 0;
    let shared = false;
    const completed = () => ({
      answered: 1,
      questions: session.questions,
      invited_at,
      clips: ["answer"],
      revision: 2,
      viewer: shared ? "guest" : undefined,
      viewer_indefinite: shared,
    });
    let inactive = true;
    const invited_at = "2026-12-15T12:00:00.012343Z";
    const mock = async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const path = url.pathname.slice("/api/v1".length);
      const reply = (json) => route.fulfill({ json });
      if (req.method() === "DELETE" && path === lib + "/sessions/practice") {
        assert.equal(url.searchParams.get("revision"), "3");
        assert.equal(url.searchParams.get("invited_at"), invited_at);
        inactive = false;
        return route.fulfill({ status: 204 });
      }
      if (req.method() === "DELETE" && path === lib + "/sessions/candidate") {
        assert.equal(url.searchParams.get("revision"), "2");
        assert.equal(url.searchParams.get("invited_at"), invited_at);
        deleted++;
        answer = undefined;
        return route.fulfill({ status: 204 });
      }
      if (req.method() === "DELETE" && path === lib + "/i") {
        assert.equal(
          url.searchParams.get("revision"),
          String(current.revision),
        );
        current = undefined;
        return route.fulfill({ status: 204 });
      }
      if (req.method() === "POST") {
        if (path === lib + "/practice")
          return reply({ invite: "synthetic", until: "2027-01-01" });
        if (path.startsWith(lib + "/clips/") && path.endsWith("/transcript")) {
          const body = req.postDataJSON();
          assert.equal(body.revision, 0);
          edited = body.lines[0];
          return reply({});
        }
        if (path === "/hr/candidates/candidate/interview/reviewed") {
          viewed = true;
          return route.fulfill({ status: 204 });
        }
        if (path === lib) {
          const form = await new Response(req.postDataBuffer(), {
            headers: { "Content-Type": req.headers()["content-type"] },
          }).formData();
          const manifest = JSON.parse(form.get("manifest"));
          const file = form.get("clip0");
          if (file) {
            assert.ok(file.size > 1024);
            assert.equal(manifest.transcribe, true);
            prompt = file;
            manifest.prompts[0].clip = "clip" + manifest.revision;
          }
          assert.equal(manifest.revision, current?.revision ?? 0);
          current = {
            ...manifest,
            id: "i",
            revision: manifest.revision + 1,
            sent: 2,
            completed: 1,
            created_at: "2026-10-01",
          };
          if (!manifest.draft && !current.title) current.title = job.name;
          saved = !manifest.draft && !!current.prompts[0].clip;
          return reply(current);
        }
        if (path === "/hr/candidates/candidate/interview") {
          const { action } = req.postDataJSON();
          if (action === "share" || action === "revoke_viewer") {
            assert(answer);
            shared = action === "share";
            return reply(completed());
          }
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
          granted =
            req.headers()["x-interview-consent"] === "video-v2-until-revoked";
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
      if (path === "/auth/me" && transientFailures > 0) {
        transientFailures--;
        return route.fulfill({ status: 502, body: "Gateway restarting" });
      }
      if (path === "/auth/me")
        return reply({
          id:
            req.headers()["authorization"] === "Bearer colleague"
              ? "colleague"
              : "owner",
          owner_preview:
            preview && req.headers()["authorization"] !== "Bearer colleague",
          hr_preview_pilot: true,
          is_active: true,
          role:
            req.headers()["authorization"] === "Bearer colleague"
              ? "user"
              : "admin",
          name: "Demo",
          workspace_preview_enabled: true,
          studio_enabled: true,
          estimate_mode: "create",
          can_manage_access:
            req.headers()["authorization"] !== "Bearer colleague",
          hr_preview_sections: ["overview", "recruitment", "employees"],
          employee_pilot_enabled: true,
          employee_sections: ["tasks"],
          page_access: ["estimates", "hr_workspace", "hr_preview_recruitment"],
          onboarding_completed: true,
        });
      if (path === "/hr/vacancies")
        return reply([job, { ...job, id: "j2", name: "QA Engineer" }]);
      if (path === lib) return reply(current ? [current] : []);
      if (path.startsWith(lib + "/questions/"))
        return route.fulfill({
          body: Buffer.from(await prompt.arrayBuffer()),
          contentType: prompt.type,
        });
      if (path.startsWith(lib + "/clips/clip"))
        return reply({
          state: "ready",
          transcript: {
            language: "ru",
            revision: edited ? 1 : 0,
            segments: [
              { start: 0, end: 0.6, text: edited || "Расскажите о себе" },
              { start: 0.6, end: 1.2, text: "и вашем опыте." },
            ],
          },
          summary: {
            points: [
              {
                start: 0,
                ru: "Опыт работы",
                en: "Experience",
                quote: "о себе",
              },
            ],
          },
        });
      if (path === lib + "/badge")
        return reply({ pending: answer && !viewed ? 1 : 0 });
      if (path === "/hr/candidates/practice/interview")
        return reply({
          answered: 0,
          questions: ["Как организуете работу?"],
          invited_at,
          revision: 3,
          invitation: {
            title: "Ваш проект",
            description: "Hidden description",
            instructions: "Hidden instructions",
            prompts: [
              {
                name: "Личный вклад",
                text: "Как организуете работу?",
                seconds: 20,
                practice: true,
              },
            ],
          },
        });
      if (path === "/interviews") {
        if (req.headers()["x-interview"] === "guest")
          return reply({
            role: "viewer",
            name: "QA Applicant",
            vacancy: job.name,
            questions: ["First", "Next"],
            answered: 2,
          });
        return reply({
          ...session,
          recording_policy: "video-v2-until-revoked",
        });
      }
      if (path === "/interviews/0" || path === "/interviews/1")
        return route.fulfill({ body: answer, contentType: mime });
      if (path === lib + "/sessions/candidate/candidate") {
        assert.equal(url.searchParams.get("invited_at"), invited_at);
        return reply({
          vacancy: job.name,
          candidate: {
            id: "candidate",
            vacancy_id: job.id,
            name: "QA Applicant",
            email: "candidate@example.test",
            phone: "+380000000000",
            answers: {},
            source: "Manual",
            status: "new",
            channel: "work",
            notes: "",
            location: "",
            hidden: false,
            contact_flags: [],
            priority: false,
            version: 1,
            score: 0,
            updated_at: invited_at,
            created_at: invited_at,
            evidence: [],
            coverage: 0,
          },
        });
      }
      if (path === "/hr/candidates/candidate/ai")
        return reply({ enabled: false });
      if (path === "/hr/candidates/candidate/files")
        return reply([
          {
            id: "cv",
            name: "Resume QA.pdf",
            size: 1200,
            resume: true,
            created_at: invited_at,
          },
        ]);
      if (
        path === "/interviews/questions/-1" ||
        (path === "/interviews/questions/0" && granted)
      )
        return route.fulfill({
          body: Buffer.from(await prompt.arrayBuffer()),
          contentType: prompt.type,
        });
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
      if (path === lib + "/sessions" && deleted)
        return reply({ items: [], more: false });
      if (path === lib + "/sessions")
        return reply({
          items: [
            {
              id: "candidate",
              name: "QA Applicant",
              vacancy: job.name,
              title: session.title,
              invited_at,
              can_delete: req.headers()["authorization"] !== "Bearer colleague",
              revision: 2,
              answered: 1,
              total: 1,
              completed_at: new Date().toISOString(),
            },
            ...(inactive
              ? [
                  {
                    id: "practice",
                    name: "QA Recruiter",
                    vacancy: "Пробное интервью",
                    title: "Ваш проект",
                    practice: true,
                    answered: 0,
                    total: 1,
                    revision: 3,
                    invited_at,
                    can_delete: true,
                  },
                ]
              : []),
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
        return reply(completed());
      if (path === "/hr/candidates/candidate/interview")
        return reply({ questions: [], answered: 0, revision: 0 });
      return reply([]);
    };
    await page.route("**/*", mock);
    const btn = (name) => page.getByRole("button", { name, exact: true });
    // Playwright click can silently scroll a clipped target into view. Check
    // actual hit testing and clipping before using it.
    const exposed = async (target) => {
      await target.waitFor();
      const state = await target.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const body = el.closest(".modal-body")?.getBoundingClientRect();
        const hit = document.elementFromPoint(
          r.left + r.width / 2,
          r.top + r.height / 2,
        );
        return {
          label: el.getAttribute("aria-label") || el.textContent,
          visible:
            r.top >= (body?.top ?? 0) - 1 &&
            r.bottom <= (body?.bottom ?? innerHeight) + 1 &&
            r.left >= 0 &&
            r.right <= innerWidth &&
            el.contains(hit),
          bounds: [r.top, r.bottom, body?.top, body?.bottom],
        };
      });
      assert(state.visible, JSON.stringify(state));
    };
    const camera = page.locator("video.iv-camera");
    const videoFrames = async (video) => {
      await exposed(video);
      await video.evaluate(async (el) => {
        if (!el.srcObject) {
          el.muted = true;
          await el.play();
        }
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(
            () => reject(Error("No decoded frame")),
            4000,
          );
          el.requestVideoFrameCallback(() => {
            clearTimeout(timeout);
            if (!el.videoWidth || !el.videoHeight) reject(Error("Empty video"));
            else resolve();
          });
        });
        if (!el.srcObject) el.pause();
      });
    };
    const startCamera = async (staff) => {
      await exposed(btn(staff ? "Проверить камеру и микрофон" : "Ответить"));
      await btn(staff ? "Проверить камеру и микрофон" : "Ответить").click();
      await exposed(btn("Начать запись"));
      await videoFrames(camera);
    };
    const flow = async (staff, retake = false) => {
      if (staff) {
        await page.evaluate(() => {
          const media = navigator.mediaDevices;
          const get = media.getUserMedia;
          media.getUserMedia = async () => {
            media.getUserMedia = get;
            throw new DOMException("Permission denied", "NotAllowedError");
          };
        });
        await btn("Проверить камеру и микрофон").click();
        await exposed(page.getByText(/Проверьте доступ к камере/));
      }
      await startCamera(staff);
      await capture(staff ? "camera" : "public-camera");
      if (staff) {
        const stream = await camera.evaluateHandle((el) => el.srcObject);
        await btn("Закрыть камеру").click();
        const reopen = btn(retake ? "Перезаписать" : "Записать видео");
        await exposed(reopen);
        assert(
          await stream.evaluate((s) =>
            s.getTracks().every((t) => t.readyState === "ended"),
          ),
        );
        await stream.dispose();
        await reopen.click();
        await startCamera(staff);
      }
      const record = async () => {
        await btn("Начать запись").click();
        await exposed(btn("Остановить"));
        await page.waitForTimeout(1350);
        await btn("Остановить").click();
        await exposed(btn(staff ? "Использовать запись" : "Отправить ответ"));
        await videoFrames(page.locator(".iv-recorder video[controls]"));
      };
      await record();
      await btn("Перезаписать").click();
      await exposed(btn("Начать запись"));
      await videoFrames(camera);
      await record();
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
      assert.equal(transientFailures, 0);
      await btn("Приветствие").click();
      assert.equal(await page.locator(".iv-answer-limit").count(), 0);
      await page.getByLabel("Название блока").fill("Приветствие команды");
      await btn("Добавить блок").click();
      await page.getByLabel("Название блока").fill("Задача");
      await btn("Удалить блок").click();
      await btn("Вопрос").click();
      await page.getByLabel("Название блока").fill("Личный вклад");
      if (width !== 1280)
        await page.getByPlaceholder("Название интервью").fill(session.title);
      await page
        .locator('[aria-label="Текст блока 1"]')
        .fill(session.questions[0]);
      const menu = page.locator(".iv-answer-limit .choice-trigger");
      await menu.click();
      await page.getByRole("option", { name: "8 минут" }).waitFor();
      await capture("menu");
      await page.keyboard.press("Escape");
      assert(await menu.evaluate((el) => document.activeElement === el));
      await menu.press("Enter");
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      assert.equal((await menu.innerText()).trim(), "8 минут");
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
      const body = page.locator(".iv-dialog .modal-body");
      await body.hover();
      await page.mouse.wheel(0, 1600);
      await page.waitForFunction(() => {
        const el = document.querySelector(".iv-dialog .modal-body");
        return el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
      });
      await exposed(btn("Добавить блок"));
      await btn("Добавить блок").click();
      await exposed(page.locator('[aria-label="Текст блока 2"]'));
      await exposed(btn("Записать видео").last());
      assert.equal((await menu.innerText()).trim(), "3 минуты");
      await btn("Удалить блок").last().click();
      await exposed(btn("Записать видео"));
      await btn("Записать видео").click();
      await flow(true);
      await btn("Использовать запись").click();
      await btn("Посмотреть").or(btn("Свернуть")).first().waitFor();
      assert(current.draft && !current.active);
      await page.getByText("и вашем опыте.").click();
      await page.locator(".iv-analysis button[aria-current=time]").waitFor();
      await btn("Разбор").click();
      await page.getByText("Опыт работы").waitFor();
      await btn("Расшифровка").click();
      await capture("speech");
      await btn("Исправить текст").click();
      await page.getByLabel("Фраза 1").fill("Проверка");
      await page.locator(".iv-correct").getByText("Отмена").click();
      await btn("Исправить текст").click();
      await page.getByLabel("Фраза 1").fill("Расскажите о работе");
      assert.ok(await btn("Сохранить").isDisabled());
      await btn("Сохранить текст").click();
      await page.getByText("Расскажите о работе", { exact: true }).waitFor();
      await btn("Вставить в блок").click();
      assert.equal(
        await page.getByLabel("Текст блока 1").inputValue(),
        "Расскажите о работе и вашем опыте.",
      );
      await page.getByText(/Видео сохранено\./).waitFor({ state: "attached" });
      if (width === 1280) {
        await page.reload();
        await btn("Видео рекрутеров").click();
        await btn("Изменить").click();
        await btn("Перезаписать").waitFor();
      }
      await exposed(btn("Сохранить"));
      await exposed(btn("Сохранить и пригласить"));
      await btn("Сохранить и пригласить").click();
      await page.getByText("QA Applicant").waitFor();
      await page.keyboard.press("Escape");
      await btn("Интервью").click();
      await btn("Пригласить").waitFor();
      assert(saved);
      await capture("library");
      await verify();
      await page.reload();
      await btn("Видео рекрутеров").click();
      await btn("Посмотреть запись").click();
      await page.waitForFunction(
        () => document.querySelector(".iv-takes video")?.readyState >= 1,
      );
      await videoFrames(page.locator(".iv-takes video"));
      await capture("recordings");
      await verify();
      await btn("Изменить").click();
      await btn("Перезаписать").click();
      await btn("Проверить камеру и микрофон").waitFor();
      if (width === 1320) {
        const prev = current.prompts[0].clip;
        await flow(true, true);
        await page.getByText(/после сохранения интервью/).waitFor();
        await btn("Использовать запись").click();
        await page
          .getByText(/заменить запись и запустить расшифровку/)
          .waitFor();
        await btn("Сохранить").click();
        await btn("Посмотреть запись").waitFor();
        assert.notEqual(current.prompts[0].clip, prev);
      } else {
        await btn("Закрыть камеру").click();
        await btn("Отмена").click();
      }
      await page.reload();
      await btn("Интервью").click();
      await btn("Пригласить").click();
      await page.getByText("QA Applicant").click();
      await btn("Создать ссылку").waitFor();
      await capture("invite");
      await verify();
      await btn("Создать ссылку").click();
      await btn("Отправить по почте").click();
      await page
        .locator(".mail-compose")
        .getByText(/i#synthetic/)
        .first()
        .waitFor();
      await capture("email");
      await verify();
      await page.goto(origin.origin + "/i#synthetic");
      const consent = btn("Продолжить");
      await page.getByText("Добро пожаловать!").waitFor();
      await videoFrames(page.locator(".iv-portal article .iv-playback video"));
      await consent.waitFor();
      assert(await consent.isDisabled());
      await capture("consent");
      await verify();
      await page.getByRole("checkbox").check();
      await consent.click();
      await btn("Проверить камеру и микрофон").click();
      await videoFrames(camera);
      await btn("Перейти к вопросам").click();
      await page.getByText("Личный вклад").waitFor();
      await videoFrames(page.locator(".iv-portal article .iv-playback video"));
      await btn("Ответить").scrollIntoViewIfNeeded();
      await flow(false);
      await btn("Отправить ответ").click();
      await page.getByText(/Ответ не отправлен/).waitFor();
      await btn("Отправить ответ").click();
      await page.getByText("Спасибо за интервью!").waitFor();
      assert.equal(delivered, 2);
      await page.goto(origin.origin + "/hr-preview/video-interviews");
      assert.equal(await page.locator(".iv-unread").innerText(), "1");
      await btn("Приглашения и ответы").click();
      await page.getByText("QA Recruiter").click();
      await btn("Удалить приглашение").waitFor();
      assert.equal(
        await page
          .locator("dialog")
          .getByText(/Hidden (description|instructions)/)
          .count(),
        0,
      );
      assert.equal(
        await page
          .locator("dialog")
          .getByText("Заменить своими вопросами")
          .count(),
        0,
      );
      await verify();
      await capture("inactive");
      await btn("Удалить приглашение").click();
      await btn("Удалить для всех").click();
      await page
        .locator(".iv-session-row")
        .getByText("QA Recruiter")
        .waitFor({ state: "detached" });
      await page.waitForFunction(() => !document.querySelector("dialog"));
      assert.equal(inactive, false);
      await btn("Пробное интервью").click();
      await btn("Получить ссылку").click();
      const openPractice = page.getByRole("link", { name: "Открыть интервью" });
      await openPractice.waitFor();
      assert.equal(
        await openPractice.getAttribute("href"),
        origin.origin + (preview ? "/i#demo" : "/i#synthetic"),
      );
      await exposed(openPractice);
      if (width <= 390) {
        const a = await openPractice.boundingBox(),
          b = await btn("Скопировать").boundingBox();
        assert.ok(a.y >= b.y + b.height && Math.abs(a.width - b.width) < 2);
      }
      await capture("practice");
      await page.keyboard.press("Escape");
      const openAnswers = () => btn("Открыть интервью — QA Applicant").click();
      const person = btn("Открыть карточку — QA Applicant");
      await person.click();
      await page.getByText("Resume QA.pdf").first().waitFor();
      assert(!viewed);
      await capture("candidate");
      await page.keyboard.press("Escape");
      await page.locator("dialog").waitFor({ state: "detached" });
      await person.waitFor();
      await page.waitForFunction(() =>
        document.activeElement?.classList.contains("iv-person"),
      );
      assert(!viewed);
      await page.locator(".iv-session-row .iv-session").click();
      assert.equal(await page.locator(".iv-access [role=combobox]").count(), 0);
      await btn("Создать ссылку").click();
      await btn("Скопировать ссылку").waitFor();
      assert(shared);
      await verify();
      await btn("Отозвать ссылку").click();
      await btn("Создать ссылку").waitFor();
      assert(!shared);
      await btn("Смотреть").click();
      const stamp = page.getByText("Сначала планирую проект");
      await stamp.waitFor();
      assert(!viewed);
      const rate = page.getByRole("combobox", {
        name: "Скорость воспроизведения",
      });
      await rate.click();
      await page.getByRole("option", { name: "2×", exact: true }).waitFor();
      await verify();
      await capture("rates");
      await page.keyboard.press("Escape");
      assert(await rate.evaluate((e) => document.activeElement === e));
      await rate.press("Enter");
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () => document.querySelector(".iv-answer video")?.playbackRate === 2,
      );
      await page
        .getByText("Без входа в Estimate. Действует до отзыва.")
        .waitFor();
      assert(!viewed);

      await stamp.click();
      await page.locator(".iv-analysis button[aria-current=time]").waitFor();
      assert(viewed);
      await page.locator(".iv-unread").waitFor({ state: "hidden" });
      await capture("player");
      await btn("Удалить прохождение").click();
      await btn("Отмена").click();
      assert.equal(deleted, 0);
      await page.keyboard.press("Escape");
      const rowDelete = btn("Удалить прохождение QA Applicant");
      await rowDelete.waitFor();
      await verify();
      await rowDelete.click();
      await btn("Отмена").click();
      assert.equal(deleted, 0);

      const reviewer = await browser.newPage();
      await reviewer.addInitScript(() => {
        localStorage.setItem("wallpanels.token", "colleague");
        localStorage.setItem("wallpanels.ui-language", "ru");
      });
      await reviewer.route("**/*", mock);
      await reviewer.goto(origin.origin + "/hr-preview/video-interviews");
      await reviewer
        .getByRole("button", { name: "Приглашения и ответы" })
        .click();
      const colleagueButton = (name) =>
        reviewer.getByRole("button", { name, exact: true });
      await colleagueButton("Открыть карточку — QA Applicant").click();
      await reviewer.getByText("Resume QA.pdf").first().waitFor();
      await reviewer.keyboard.press("Escape");
      await reviewer.locator("dialog").waitFor({ state: "detached" });
      await colleagueButton("Открыть интервью — QA Applicant").click();
      await reviewer
        .getByText("Без входа в Estimate. Действует до отзыва.")
        .waitFor();
      assert.equal(await reviewer.locator(".iv-remove-session").count(), 0);
      await colleagueButton("Создать ссылку").click();
      await colleagueButton("Скопировать ссылку").waitFor();
      assert(shared);
      await colleagueButton("Смотреть").click();
      const colleagueRate = reviewer.getByRole("combobox", {
        name: "Скорость воспроизведения",
      });
      await colleagueRate.click();
      await reviewer
        .getByRole("option", { name: "1.25×", exact: true })
        .click();
      await reviewer.waitForFunction(
        () => document.querySelector(".iv-answer video")?.playbackRate === 1.25,
      );
      const guest = await page.context().newPage();
      await guest.route("**/*", mock);
      await guest.goto(origin.origin + "/i#guest");
      const watch = guest.getByRole("button", {
        name: "Смотреть",
        exact: true,
      });
      await watch.first().click();
      await guest.waitForFunction(
        () => document.querySelector(".iv-answer video")?.playbackRate === 2,
      );
      await guest.locator(".iv-speed button").click();
      await guest.getByRole("option", { name: "1.5×", exact: true }).click();
      await watch.last().click();
      await guest.waitForFunction(
        () =>
          document.querySelectorAll(".iv-answer")[1].querySelector("video")
            ?.playbackRate === 1.5,
      );
      await guest.close();
      await colleagueButton("Отозвать ссылку").click();
      await colleagueButton("Создать ссылку").waitFor();
      assert(!shared);
      if (width > 390) {
        await openAnswers();
        await btn("Удалить прохождение").click();
      } else await rowDelete.click();
      await btn("Удалить для всех").click();
      await page.getByText("Нет интервью для показа").waitFor();
      await reviewer
        .locator("dialog[open]")
        .waitFor({ state: "detached", timeout: 9000 });
      await reviewer.getByText("Нет интервью для показа").waitFor();
      await reviewer.close();
      assert.equal(deleted, 1);
      assert.ok(current);
      await btn("Пробное интервью").waitFor();
      await btn("Видео рекрутеров").click();
      await btn("Удалить запись").click();
      await btn("Отмена").click();
      await btn("Удалить запись").click();
      const peer = await browser.newPage({
        viewport: { width: 1200, height: 780 },
      });
      await peer.addInitScript(() => {
        localStorage.setItem("wallpanels.token", "colleague");
        localStorage.setItem("wallpanels.ui-language", "ru");
      });
      await peer.route("**/*", mock);
      await peer.goto(origin.origin + "/hr-preview/video-interviews");
      await peer.getByRole("button", { name: "Смотреть", exact: true }).click();
      await peer.locator("dialog .iv-analysis").waitFor();
      await btn("Удалить для всех").click();
      await peer
        .locator("dialog[open]")
        .waitFor({ state: "detached", timeout: 9000 });
      await peer.getByText("Пока нет интервью").waitFor();
      await peer.close();
      await page.getByText("Пока нет записей вопросов").waitFor();
      await page.reload();
      await btn("Видео рекрутеров").click();
      await page.getByText("Пока нет записей вопросов").waitFor();
      assert.equal(current, undefined);
      await verify();
      await context.close();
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
