import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
  ],
});
const origin = new URL(process.env.QA_ORIGIN || "http://127.0.0.1:5248").origin;
assert(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
try {
  for (const width of [1320, 390, 320]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 1320 ? 790 : 630 },
      serviceWorkers: "block",
    });
    const limits = [undefined, 240, 300, 480];
    const session = {
      role: "invite",
      vacancy: "Application",
      consent_required: true,
      questions: limits.map((x, i) => "Question " + i),
      answered: 0,
      title: "Знакомство",
      preview: true,
      blocks: limits.map((x, i) => ({
        name: "Вопрос " + (i + 1),
        text: "Какая ваша специализация?",
        answer_seconds: x,
      })),
      skipped: [],
    };
    const errors = [];
    let failed = false;
    p.setDefaultTimeout(5100);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.addInitScript(() => {
      localStorage.setItem("wallpanels.ui-language", "ru");
      window.mediaCount = 0;
      const g = navigator.mediaDevices.getUserMedia.bind(
        navigator.mediaDevices,
      );
      navigator.mediaDevices.getUserMedia = (...a) => {
        window.mediaCount++;
        return g(...a);
      };
    });
    await p.route("**/*", async (r) => {
      const path = new URL(r.request().url());
      if (path.origin !== origin) return r.abort();
      if (!path.pathname.startsWith("/api/")) return r.continue();
      const suffix = path.pathname.slice("/api/v1/interviews".length);
      if (path.pathname === "/api/v1/interviews/consent")
        return r.fulfill({ status: 204 });
      if (path.pathname === "/api/v1/interviews")
        return r.fulfill({ json: session });
      if (suffix === "/" + session.answered + "/skip") {
        if (!failed) {
          failed = true;
          return r.fulfill({ status: 503 });
        }
        assert.equal(r.request().postData(), null);
        session.skipped.push(session.answered++);
        return r.fulfill({ status: 201, json: session });
      }
      if (suffix === "/3" && session.answered === 3) {
        assert(r.request().postDataBuffer().length > 1024);
        session.answered++;
        return r.fulfill({ status: 201, json: session });
      }
      return r.fulfill({ status: 404 });
    });
    const btn = (name) => p.getByRole("button", { name, exact: true });
    const fit = async () =>
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      );
    await p.goto(origin + "/i#synthetic");
    await p.getByRole("checkbox").check();
    await btn("Продолжить").click();
    await btn("К вопросам без проверки").click();
    for (let i = 0; i < 4; i++) {
      const t = (limits[i] || 180) / 60;
      await p.getByText("Лимит · 0" + t + ":00").waitFor();
      await fit();
      if (i === 3 && width === 1320) break;
      await btn("Не знаю ответа").click();
      await btn("Пропустить вопрос").waitFor();
      if (i === 0) {
        await fit();
        if (process.env.QA_VIDEO_PATH)
          await p.screenshot({
            path: process.env.QA_VIDEO_PATH + "/skip" + width + ".png",
          });
        await p.keyboard.press("Escape");
        await btn("Не знаю ответа").click();
        await btn("Пропустить вопрос").click();
        await p.getByText(/Не удалось пропустить/).waitFor();
      }
      await btn("Пропустить вопрос").click();
    }
    assert.equal(await p.evaluate(() => window.mediaCount), 0);
    if (width === 1320) {
      await btn("Ответить").click();
      await btn("Начать запись").click();
      await p.locator(".iv-counter").waitFor();
      await p.waitForTimeout(1400);
      await p.evaluate(() => {
        const d = Date.now;
        Date.now = () => d() + 480000;
      });
      await btn("Отправить ответ").waitFor();
      await btn("Не знаю ответа").click();
      await p.getByText(/Черновик видео/).waitFor();
      await btn("Отмена").click();
      await btn("Отправить ответ").click();
    }
    await p.getByText("Спасибо за интервью!").waitFor();
    await fit();
    assert.equal(session.answered, 4);
    assert.equal(session.skipped.length, width === 1320 ? 3 : 4);
    session.role = "viewer";
    await p.reload();
    await p.locator(".iv-skipped").first().waitFor();
    assert.equal(
      await p.locator(".iv-skipped").count(),
      session.skipped.length,
    );
    assert.equal(await btn("Смотреть").count(), 4 - session.skipped.length);
    assert.deepEqual(errors, []);
    console.log("OK", width);
    await p.close();
  }
} finally {
  await browser.close();
}
