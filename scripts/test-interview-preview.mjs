import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = new URL(process.env.QA_ORIGIN || "http://127.0.0.1:5248").origin;
assert(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  for (const [width, height, user] of [
    [1440, 900, "owner"],
    [1280, 600, "owner"],
    [800, 700, "owner"],
    [390, 844, "owner"],
    [320, 620, "owner"],
    [1024, 768, "hr"],
    [420, 780, "guest"],
    [375, 690, "expired"],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      serviceWorkers: "block",
      reducedMotion: width === 320 ? "reduce" : "no-preference",
    });
    page.setDefaultTimeout(5500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let regular = false,
      previews = 0,
      interview = 0,
      consent = 0;
    await page.addInitScript((user) => {
      if (user !== "guest")
        localStorage.setItem("wallpanels.token", "synthetic");
      localStorage.setItem("wallpanels.ui-language", "ru");
    }, user);
    await page.route("**/*", async (r) => {
      const req = r.request(),
        url = new URL(req.url());
      if (url.origin !== origin) return r.abort();
      if (!url.pathname.startsWith("/api/")) return r.continue();
      const path = url.pathname.slice("/api/v1".length);
      if (path === "/auth/me")
        return r.fulfill({
          json: {
            id: user,
            is_active: true,
            role: "admin",
            owner_preview: user !== "hr",
            hr_preview_pilot: true,
            workspace_preview_enabled: true,
            studio_enabled: true,
            onboarding_completed: true,
            page_access: ["hr_preview_recruitment"],
          },
        });
      if (path === "/hr/video-interviews/practice/preview") {
        previews++;
        assert.equal(req.headers().authorization, "Bearer synthetic");
        if (user === "expired") return r.fulfill({ status: 404 });
        return r.fulfill({ json: { invite: "private" } });
      }
      if (path === "/interviews") {
        interview++;
        assert.equal(
          req.headers()["x-interview"],
          regular ? "regular" : "private",
        );
        return r.fulfill({
          json: {
            role: "invite",
            consent_required: true,
            questions: ["Ваш проект"],
            title: "Ваш проект",
            vacancy: "Пробное интервью",
            videos: [true],
            blocks: [
              {
                name: "Личный вклад",
                text: "Расскажите о проекте.",
                answer_seconds: 180,
              },
            ],
            answered: 0,
            preview: true,
          },
        });
      }
      if (path === "/interviews/consent") {
        consent++;
        assert.equal(req.headers()["x-interview-consent"], "video-v1");
        return r.fulfill({ status: 204 });
      }
      return r.fulfill({ status: 404 });
    });
    const fit = async () =>
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    await page.goto(origin + "/i#demo");
    if (user === "owner") {
      await page.locator(".practice-welcome").waitFor();
      await page.evaluate(() => document.fonts.ready);
      await fit();
      if (process.env.QA_VIDEO_PATH)
        await page.screenshot({
          path: process.env.QA_VIDEO_PATH + "/demo" + width + ".png",
          fullPage: true,
        });
      assert.equal(consent, 0);
      assert(previews >= 1);
      assert(interview >= 1);
      assert(
        await page.getByRole("button", { name: "Продолжить" }).isDisabled(),
      );
      await page.locator("summary").click();
      await page.getByText(/Groq/).waitFor();
      await fit();
      await page.locator("summary").press("Enter");
      await page.getByRole("button", { name: "English" }).click();
      await page.getByText("Continue", { exact: true }).waitFor();
      await fit();
      await page.getByRole("button", { name: "Русский" }).click();
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Продолжить" }).click();
      await page.getByText("Проверка камеры и звука").waitFor();
      assert.equal(consent, 1);
      await fit();
      regular = true;
      const previous = interview;
      await page.goto(origin + "/i#regular");
      await page.locator(".iv-policy").waitFor();
      assert.equal(await page.locator(".practice-welcome").count(), 0);
      assert(interview > previous);
    } else {
      await page
        .getByText(
          user === "expired"
            ? /Получите новую ссылку/
            : /Откройте ссылку в браузере/,
        )
        .waitFor();
      assert(user === "expired" ? previews > 0 : previews === 0);
      assert.equal(interview, 0);
    }
    assert.deepEqual(errors, []);
    console.log("Preview OK", user, width);
    await page.close();
  }
} finally {
  await browser.close();
}
