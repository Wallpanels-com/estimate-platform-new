// Isolated browser check. All data is synthetic, even on an authenticated machine.
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = new URL(process.env.QA_ORIGIN || "http://127.0.0.1:5248");
assert(["localhost", "127.0.0.1"].includes(origin.hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  for (const [width, reducedMotion] of [
    [1440, "no-preference"],
    [390, "no-preference"],
    [320, "no-preference"],
    [1280, "reduce"],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      reducedMotion,
    });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const send = (json) => route.fulfill({ json });
      const path = url.pathname.slice("/api/v1".length);
      if (path === "/auth/me")
        return send({
          id: "test",
          name: "Test",
          role: "admin",
          is_active: true,
          studio_enabled: true,
          workspace_preview_enabled: true,
          hr_preview_pilot: true,
          hr_preview_sections: ["overview", "employees"],
          estimate_mode: "create",
          page_access:
            width === 320
              ? ["estimates", "trash", "price_book"]
              : ["estimates"],
          onboarding_completed: true,
        });
      if (path === "/estimates")
        return send(
          Array.from({ length: 101 }, (_, i) => ({
            id: String(i),
            title: "Test",
            client_name: "Client",
            type: i % 2 ? "final" : "pre",
            updated_at: "2026-01-01T00:00:00Z",
            final_total: "1234",
          })),
        );
      if (path.startsWith("/hr-preview/"))
        return send({
          section: path.split("/").pop(),
          state: "ready",
          schema_version: 1,
          mode: "snapshot",
          rows: [],
          columns: [],
          sources: [],
          notices: [],
          metrics: [
            { label: "Активные сотрудники", value: 125 },
            { label: "На паузе", value: 0 },
          ],
        });
      return send([]);
    });
    await page.addInitScript(() => {
      localStorage.setItem("wallpanels.token", "test");
      localStorage.setItem("wallpanels.ui-language", "ru");
      window.arrivals = [];
      window.framesSeen = [];
      document.addEventListener("animationstart", (e) => {
        if (e.animationName === "studio-arrive")
          window.arrivals.push(e.target.className);
      });
      new MutationObserver((entries) => {
        for (const { target } of entries) {
          if (
            !target.matches(
              ".estimate-pulse button:first-child data[data-frame]",
            )
          )
            continue;
          window.framesSeen.push([
            target.dataset.frame,
            target.innerText,
            target.offsetWidth,
            getComputedStyle(target, "::after").content,
          ]);
        }
      }).observe(document, {
        subtree: true,
        attributes: true,
        attributeFilter: ["data-frame"],
      });
    });
    const reduced = reducedMotion === "reduce";
    const settled = async () =>
      page.waitForFunction(
        () =>
          !document.querySelector(".studio-kpi-count[data-frame]") &&
          !document
            .getAnimations()
            .some((a) => a.animationName === "studio-arrive"),
      );
    await page.goto(origin.origin);
    const counter = page.locator(".estimate-pulse button:first-child data");
    await counter.waitFor();
    const trigger = page.locator(".new-estimate-menu > button");
    await trigger.press("ArrowDown");
    const item = page.getByRole("menuitem").first();
    await item.waitFor();
    assert(
      await item.evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return (
          x >= 0 &&
          x + width <= innerWidth &&
          el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
        );
      }),
    );
    await page.keyboard.press("Escape");
    assert(
      await trigger.evaluate(
        (el) =>
          el === document.activeElement && el.scrollWidth <= el.clientWidth + 1,
      ),
    );
    await settled();
    const frames = await page.evaluate(() => window.framesSeen);
    assert.equal(await counter.innerText(), "101");
    if (reduced) assert.equal(frames.length, 0);
    else {
      assert(frames.some(([n]) => Number(n) > 0 && Number(n) < 101));
      assert(
        frames.every(
          ([, text, , content]) => text === "101" && content !== "none",
        ),
      );
      assert.equal(new Set(frames.map((f) => f[2])).size, 1);
      assert.deepEqual(
        await page
          .locator(".estimate-pulse button")
          .evaluateAll((nodes) =>
            nodes.map((n) => getComputedStyle(n).animationDelay),
          ),
        ["0s", "0.035s", "0.07s"],
      );
    }
    // Exercise the actual compiled transitions, including the native backdrop.
    await page.evaluate(() => {
      window.dialogMotion = [];
      document.addEventListener("transitionrun", (event) => {
        if (!event.target.matches("dialog")) return;
        window.dialogMotion.push([
          !!event.target.dataset.closing,
          event.propertyName,
          event.pseudoElement,
        ]);
      });
    });
    await trigger.press("ArrowDown");
    await item.press("Enter");
    const dialog = page.locator("dialog.modal");
    await dialog.waitFor();
    await dialog.evaluate(async (el) => {
      getComputedStyle(el).opacity;
      await Promise.all(el.getAnimations().map((a) => a.finished));
    });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert(await trigger.evaluate((el) => el === document.activeElement));
    const motion = await page.evaluate(() => window.dialogMotion);
    if (reduced) assert.deepEqual(motion, []);
    else {
      for (const closing of [false, true]) {
        const props = motion
          .filter(([exit]) => exit === closing)
          .map(([, prop, pseudo]) => pseudo + prop);
        for (const expected of ["opacity", "translate", "::backdropopacity"])
          assert(props.includes(expected), JSON.stringify({ closing, motion }));
      }
    }
    // Reopen from the keyboard before the exit timer expires. The other
    // estimate type must not inherit unsaved fields from the first form.
    await trigger.press("ArrowDown");
    await item.press("Enter");
    await dialog.locator('[name="client_name"]').fill("Discard me");
    await page.keyboard.press("Escape");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    const nextForm = page.locator("dialog[open]");
    await nextForm.waitFor();
    assert.equal(await nextForm.locator('[name="client_name"]').inputValue(), "");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    const before = await page.evaluate(() => window.arrivals.length);
    await page.locator(".estimate-pulse button").nth(1).click();
    await page.waitForURL("**/*type=pre*");
    assert.equal(await page.evaluate(() => window.arrivals.length), before);
    const hr = page.locator('.studio-sections a[href="/hr-preview"]');
    await hr.click();
    const active = page.locator(".studio-kpis data").first();
    await active.waitFor();
    assert.equal(await active.innerText(), "125");
    const tab = (sub) =>
      page.locator('.design-tabs a[href="/hr-preview/' + sub + '"]');
    for (const sub of ["employees", "overview", "employees", "overview"]) {
      await tab(sub).evaluate((el) => el.click());
      await page.waitForURL("**/hr-preview/" + sub);
    }
    await active.waitFor();
    await settled();
    assert.equal(await active.innerText(), "125");
    assert.equal(await page.locator(".studio-kpis [data-frame]").count(), 0);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    assert.equal(
      await page.evaluate(() => window.arrivals.length === 0),
      reduced,
    );
    assert.deepEqual(errors, []);
    if (process.env.QA_OUT)
      await page.screenshot({
        path: process.env.QA_OUT + "/motion-" + width + ".png",
      });
    console.log(
      "Studio motion OK",
      width,
      reducedMotion,
      "frames",
      frames.length,
    );
    await page.close();
  }
} finally {
  await browser.close();
}
