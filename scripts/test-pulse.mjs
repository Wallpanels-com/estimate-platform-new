// Run against a local build. All account and report data stays in this browser.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = process.env.QA_ORIGIN || "http://127.0.0.1:5197";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname));
const dir = process.env.QA_OUT || ".local/reports-ui";
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const p = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    timezoneId: "Europe/Kiev",
  });
  p.setDefaultTimeout(5000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(() => {
    localStorage.setItem("wallpanels.token", "fake");
    localStorage.setItem("wallpanels.ui-language", "ru");
  });
  const pending = [];
  const keys =
    "leads calls reached qualified booked messages design project lost cards checked missing skipped issues dialogs incoming waiting callback".split(
      " ",
    );
  await p.route("**/api/v1/**", async (r) => {
    const { pathname, searchParams: q } = new URL(r.request().url());
    if (pathname.endsWith("/auth/me"))
      return r.fulfill({
        json: {
          id: "a",
          email: "test@example.org",
          name: "QA",
          is_active: true,
          workspace_preview_enabled: true,
          studio_enabled: true,
          owner_preview: true,
          crm_reports_enabled: true,
          hr_preview_sections: [],
          employee_pilot_sections: [],
          page_access: ["estimates"],
        },
      });
    if (!pathname.endsWith("/crm-reports")) return r.fulfill({ json: {} });
    const first = q.get("first"),
      last = q.get("last"),
      single = first === last;
    const trend = {},
      hours = {},
      totals = {};
    // Sparse buckets, including a peak before the last 30 days and a real zero.
    const start =
      first === "1970-01-01"
        ? new Date(Date.parse(last) - 400 * 86400000).toISOString().slice(0, 10)
        : first;
    const today = new Date().toLocaleDateString("sv-SE", {
      timeZone: "America/New_York",
    });
    const partial = single && first === today;
    const asOfHour = Number(
      new Date(first + "T18:15:00Z").toLocaleTimeString("en-GB", {
        timeZone: "America/New_York",
        hour: "2-digit",
        hourCycle: "h23",
      }),
    );
    const n = single
      ? partial
        ? asOfHour + 1
        : 24
      : (Date.parse(last) - Date.parse(start)) / 86400000 + 1;
    for (let i = 0; i < n; i++) {
      if (i % 5 === 1) continue;
      const line = {};
      keys.forEach((k, j) => {
        const value = k === "lost" ? 0 : i === 0 ? 20 + j : ((j + 2) * i) % 11;
        if (q.has("person") && i > 2) return;
        line[k] = value;
        totals[k] = (totals[k] || 0) + value;
      });
      if (single) hours[i] = line;
      else
        trend[
          new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10)
        ] = line;
    }
    const asof = partial
      ? first + "T13:15:00-05:00"
      : new Date(Date.parse(last) + 30 * 3600000).toISOString();
    await new Promise((resolve) => pending.push(resolve));
    return r.fulfill({
      json: {
        meta: {
          asof,
          location: "qa",
          complete: true,
          errors: [],
          calendars: true,
          forms: true,
        },
        team: [{ id: "one", metrics: totals }],
        people: { one: "Alex Moore" },
        totals,
        hours,
        trend,
        pipelines: [],
        sources: [],
        stages: [],
        alerts: [],
      },
    });
  });
  const strip = p.locator(".cr-strip"),
    ghost = strip.locator(".pulse-ghost");
  const screenshot = async (name) =>
    p.screenshot({ path: dir + "/pulse-" + name + ".png" });
  const release = async () => {
    await ghost.first().waitFor();
    assert.equal(await ghost.count(), 6);
    for (let i = 0; i < 80 && !pending.length; i++) await p.waitForTimeout(25);
    assert.ok(pending.length);
    pending.splice(0).forEach((done) => done());
    await strip.locator("button:enabled").first().waitFor();
  };
  await p.goto(origin + "/crm-reports");
  await p.locator(".cr-page .pulse-metric").first().waitFor();
  const animation = () =>
    ghost.first().evaluate((e) => getComputedStyle(e, "::after").animationName);
  assert.equal(await animation(), "pulse-gleam");
  await screenshot("loading");
  await p.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await animation(), "none");
  await release();
  const paths = () =>
    strip
      .locator(".cr-spark path[stroke]")
      .evaluateAll((items) => items.map((el) => el.getAttribute("d")));
  const verify = async (n) => {
    const lines = await paths();
    assert.equal(lines.length, 6);
    for (const line of lines) assert.equal(line.split("C").length, n);
  };
  const ny = new Date().toLocaleDateString("sv-SE", {
    timeZone: "America/New_York",
  });
  await verify(
    Number(
      new Date(ny + "T18:15:00Z").toLocaleTimeString("en-GB", {
        timeZone: "America/New_York",
        hour: "2-digit",
        hourCycle: "h23",
      }),
    ) + 1,
  );
  await p.locator(".cr-refresh").click();
  await p.waitForFunction(() =>
    document.querySelector(".cr-refresh[aria-busy=true]"),
  );
  assert.equal(await ghost.count(), 0);
  for (let i = 0; i < 80 && !pending.length; i++) await p.waitForTimeout(25);
  assert.ok(pending.length);
  pending.splice(0).forEach((done) => done());
  await p.locator(".cr-refresh[aria-busy=false]").waitFor();
  for (const [j, count] of [
    [1, 24],
    [2, 7],
    [3, 30],
    [5, null],
  ]) {
    await p.locator(".cr-range button").nth(j).click();
    await release();
    if (count) await verify(count);
    else assert.ok((await paths())[0].split("C").length >= 14);
    if (j === 2) assert.match((await paths())[0], /^M3 3 C[^C]* 29 C/);
    if (j === 3) await screenshot("overview");
  }
  for (let j = 0; j < 5; j++) {
    await p.locator(".cr-tabs button").nth(j).click();
    const lines = await paths();
    assert.equal(lines.length, j < 2 ? 6 : 5);
    if (j === 2)
      assert.ok(
        lines
          .at(-1)
          .split(" C")
          .every((segment) => segment.endsWith(" 29")),
      );
  }
  await p.locator(".cr-tabs button").first().click();
  const before = (await paths())[0];
  await p.locator(".cr-selects .cr-multi .choice-trigger").first().click();
  const picker = p.locator(".cr-picker:visible");
  await picker.getByText("Alex Moore").first().click();
  await picker.locator(".cr-apply").click();
  await release();
  assert.notEqual((await paths())[0], before);
  await strip.locator(".cr-spark").first().hover();
  await strip.locator(".cr-spark b").first().waitFor();
  await p.mouse.move(0, 0);
  for (const width of [1280, 1024, 768, 390, 320]) {
    await p.setViewportSize({ width, height: 930 });
    await screenshot(width);
    assert.ok(
      await p.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll(".cr-strip button")].every(
            (e) => e.clientWidth >= e.scrollWidth - 1,
          ),
      ),
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    "Pulse loading, reduced motion, background refresh, periods, all five tabs and responsive layouts passed",
  );
} finally {
  await browser.close();
}
