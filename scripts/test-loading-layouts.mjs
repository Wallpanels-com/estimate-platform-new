// Local production build only. Hold the bundle, auth, then API responses independently.
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = process.env.QA_ORIGIN || "http://127.0.0.1:5197";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const errors = [];
const user = {
  id: "a",
  email: "qa@example.org",
  name: "QA",
  is_active: true,
  studio_enabled: true,
  workspace_preview_enabled: true,
  employee_pilot_enabled: true,
  employee_sections: ["overview", "tasks"],
  hr_preview_sections: ["overview"],
  payments_enabled: true,
  page_access: ["payments", "estimates", "trash", "price_book"],
};
const managers = Array.from({ length: 6 }, (_, i) => ({
  id: String(i),
  name: "Name " + i,
}));
const projects = Array.from({ length: 8 }, (_, i) => ({
  title: "Project " + i,
  client_name: "Client",
  created_by: "Name 1",
  status: "draft",
  type: "pre",
  updated_at: "2026-10-11T13:33:00Z",
  final_total: "2500",
  id: String(i),
}));
async function pageFor(width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(5500);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem("wallpanels.token", "fake");
    localStorage.setItem("wallpanels.ui-language", "ru");
  });
  return page;
}
async function fits(p, where) {
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    where + " has horizontal overflow",
  );
}
const bounds = (p, selectors) =>
  p.evaluate(
    (sel) =>
      sel.map((s) => {
        const { x, y, width, height } = document
          .querySelector(s)
          .getBoundingClientRect();
        return [x, y, width, height];
      }),
    selectors,
  );
function aligned(before, after, tolerance, context) {
  for (const [i, values] of before.entries())
    for (const [j, v] of values.entries())
      assert.ok(
        Math.abs(v - after[i][j]) <= tolerance,
        context + ": " + values + " -> " + after[i],
      );
}
try {
  for (const width of [320, 390, 768, 1024, 1440]) {
    const p = await pageFor(width);
    const js = Promise.withResolvers(),
      auth = Promise.withResolvers(),
      data = Promise.withResolvers();
    const requests = [];
    await p.route("**/assets/index-*.js", async (r) => {
      await js.promise;
      await r.continue();
    });
    await p.route("**/api/v1/**", async (r) => {
      const path = new URL(r.request().url()).pathname.split("/api/v1")[1];
      requests.push(path);
      if (path === "/auth/me") {
        await auth.promise;
        return r.fulfill({ json: user });
      }
      if (path === "/estimates" || path === "/estimates/managers") {
        await data.promise;
        return r.fulfill({ json: path === "/estimates" ? projects : managers });
      }
      return r.fulfill({ json: {} });
    });
    await p.goto(origin, { waitUntil: "commit" });
    await p.waitForSelector(".sk-register");
    await fits(p, "First paint " + width);
    const early = [
      ".sk-cards",
      ".sk-search",
      ".sk-register .sk-cells:nth-child(2)",
    ];
    const first = await bounds(p, early);
    const me = p.waitForRequest("**/auth/me");
    js.resolve();
    await me;
    aligned(first, await bounds(p, early), 1, "Authentication " + width);
    assert.ok(!requests.includes("/estimates"));
    auth.resolve();
    await p.waitForSelector(".sk-estimates");
    await p.evaluate(() => document.fonts.ready);
    const elements = [
      ".estimate-pulse",
      ".search-field",
      ".estimate-row",
      ".register-people",
      ".person-filter",
      ".estimate-register .estimate-name",
      ".estimate-row .badge",
    ];
    const waiting = await bounds(p, elements);
    assert.equal(await p.locator(".sk-counter").count(), 3);
    assert.equal(await p.locator(".sk-avatar").count(), 6);
    assert.equal(
      await p
        .locator(".sk-counter")
        .first()
        .evaluate((el) => getComputedStyle(el).animationName),
      "pulse-gleam",
    );
    await p.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await p
        .locator(".sk-counter")
        .first()
        .evaluate((el) => getComputedStyle(el).animationName),
      "none",
    );
    await fits(p, "Waiting " + width);
    data.resolve();
    await p.waitForSelector("article.estimate-row");
    await p.waitForSelector(".person-filter:not([disabled])");
    await p.waitForSelector(".sk-mark", { state: "detached" });
    const ready = await bounds(p, elements);
    aligned(waiting, ready, 2, "Estimates " + width);
    aligned(first.slice(0, 1), ready.slice(0, 1), 2, "First cards " + width);
    await fits(p, "Ready " + width);
    for (const url of ["/estimates", "/estimates/managers"])
      assert.equal(requests.filter((k) => k === url).length, 1);
    console.log("Estimates", width, "OK");
    await p.close();
  }
  const pages = {
    "/trash": "sk-register",
    "/hr": "sk-table",
    "/hr/staff?view=chart": "sk-tree",
    "/hr-preview/employees?view=map": "sk-tree",
    "/hr-preview/documents": "sk-table",
    "/hr-preview/documents/library": "sk-sheet",
    "/onboarding": "sk-board",
    "/register": "sk-narrow",
    "/interview": "sk-welcome",
    "/hr-preview/overview": "sk-cards",
    "/hr-preview/employees": "sk-table",
    "/hr-preview/recruitment": "sk-table",
    "/hr-preview/leave": "sk-calendar",
    "/hr-preview/reports": "pulse-bars",
    "/hr-preview/video-interviews": "sk-board",
    "/hr-preview/documents?view=corporate": "sk-sheet",
    "/hr-preview/onboarding": "sk-panel",
    "/employee-pilot/tasks": "sk-lane",
    "/employee-pilot/board": "sk-tree",
    "/employee-pilot/profile": "sk-circle",
    "/employee-pilot/overview": "sk-cards",
    "/employee-pilot/leave": "sk-table",
    "/employee-pilot/documents": "sk-rows",
    "/employee-pilot/onboarding": "sk-panel",
    "/payments": "sk-table",
    "/users": "sk-table",
    "/price-book": "sk-price",
    "/quick-estimate": "sk-quick",
    "/estimates/fake": "sk-builder",
    "/hr/staff": "sk-table",
    "/crm-reports": "pulse-ring",
    "/crm-reports?tab=marketing": "sk-marketing-fields",
    "/sales-control": "sk-board",
    "/login": "sk-narrow",
    "/i": "sk-welcome",
  };
  const p = await pageFor(1440);
  await p.route("**/assets/*.js", (r) =>
    r.fulfill({ body: "", contentType: "text/javascript" }),
  );
  for (const [page, part] of Object.entries(pages)) {
    await p.goto(origin + page);
    await p.waitForSelector(".sk-root ." + part);
    for (const width of [1440, 320]) {
      await p.setViewportSize({ width, height: 900 });
      await fits(p, page + " " + width);
    }
  }
  await p.close();
  console.log(Object.keys(pages).length + " route skeletons OK");

  // After authentication the real toolbars and filters should be in place.
  // Hold only the API requests for the page content.
  const account = {
    ...user,
    owner_preview: true,
    can_manage_access: true,
    crm_reports_enabled: true,
    hr_preview_sections: [
      "overview",
      "leave",
      "recruitment",
      "onboarding",
      "documents",
      "employees",
    ],
    employee_sections: [
      "overview",
      "tasks",
      "profile",
      "leave",
      "documents",
      "onboarding",
    ],
    page_access: [...user.page_access, "users", "hr"],
  };
  // Resolve realistic data after the first paint, without a fixed timer.
  // Measure the same slots at mobile, tablet and desktop breakpoints.
  const dashboards = {
    "/hr-preview/overview": [".studio-kpis a", ".hrp-overview-grid > section"],
    "/employee-pilot/overview": [".ep-metric", ".ep-overview-grid > section"],
    "/employee-pilot/leave": [".ep-metric", ".ep-toolbar"],
    "/crm-reports": [".cr-strip button", ".cr-pair"],
    "/crm-reports?tab=marketing": [".mk .cr-strip button", ".mk-table"],
  };
  const mockData = {
    "/hr-preview/overview": {
      schema_version: 1,
      section: "overview",
      state: "ready",
      columns: [],
      sources: [],
      notices: [],
      rows: [
        { kind: "department", name: "Sales", department: "Sales", count: 42 },
      ],
      metrics: [
        { label: "Активные сотрудники", value: 30 },
        { label: "На паузе", value: 4 },
      ],
    },
    "/employee-pilot": {
      revision: 1,
      profile: { name: "QA" },
      requests: [],
      documents: [],
      activity: [],
      tasks: [
        { category: "onboarding", title: "Test", id: "t", completed: true },
      ],
    },
    "/employee-pilot/leave-policy": { policy: { published: false } },
    "/crm-reports/marketing": {
      fields: true, complete: true, calendars: true, people: {}, pipelines: ["PIPELINE"],
      rows: [], ambiguous: 0,
    },
    "/crm-reports": {
      meta: {
        asof: new Date().toISOString(),
        last: new Date().toISOString(),
        complete: true,
        errors: [],
        calendars: true,
        forms: true,
      },
      people: {},
      team: [],
      stages: [],
      reasons: [],
      alerts: [],
      metrics: [],
      channels: [],
      totals: {},
      pipelines: [],
      sources: [],
      trend: {},
      hours: {},
    },
    "/hr/recruitment/reply-counts": [],
  };
  const measure = async (page, selectors) => {
    const result = [];
    for (const width of [1440, 1280, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      const [card, panel] = await bounds(page, selectors);
      // Panel contents grow with the number of records. Its origin and width stay fixed.
      result.push(card, panel.slice(0, 3));
      await fits(page, page.url() + " " + width);
    }
    return result;
  };
  const pending = {
    "/hr-preview/overview": ".studio-kpis .sk-total",
    "/hr-preview/leave": "[data-layout=calendar] .sk-calendar",
    "/hr-preview/reports": ".hrr-summary .sk-total",
    "/hr-preview/video-interviews": ".iv-panel .sk-board",
    "/hr-preview/documents?view=corporate": "[data-layout=library] .sk-sheet",
    "/employee-pilot/leave": ".ep-workspace .ep-metric .sk-total",
    "/employee-pilot/tasks": ".ep-workspace .sk-lane",
    "/employee-pilot/overview": ".ep-workspace .ep-metrics .sk-total",
    "/employee-pilot/profile": ".ep-workspace [data-layout=profile]",
    "/payments": ".payments-table .sk-payment",
    "/price-book": "main [data-layout=price] .sk-price",
    "/users": "main [data-layout=users] .sk-table",
    "/crm-reports": ".cr-strip .pulse-metric",
    "/crm-reports?tab=marketing": ".mk-loading .mk-placeholder",
  };
  for (const [path, selector] of Object.entries(pending)) {
    const page = await pageFor(1440);
    const closed = page.waitForEvent("close", { timeout: 0 });
    const data = Promise.withResolvers();
    const slots = dashboards[path];
    const teamRequests = [];
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/api/v1/**", async (r) => {
      const endpoint = new URL(r.request().url()).pathname.slice(
        "/api/v1".length,
      );
      if (endpoint === "/auth/me") return r.fulfill({ json: account });
      if (endpoint === "/employee-pilot/team")
        teamRequests.push(new URL(r.request().url()).searchParams.get("pending_only"));
      if (path.endsWith("?tab=marketing") && endpoint === "/crm-reports")
        errors.push("A direct marketing visit must not request Overview");
      if (!slots) return closed;
      await data.promise;
      return r.fulfill({
        json: mockData[endpoint] ?? {
          people: [],
          tasks: [],
          requests: [],
          items: [],
          counts: {},
        },
      });
    });
    await page.goto(origin + path);
    await page.waitForSelector(selector);
    await fits(page, path);
    if (path.endsWith("?tab=marketing")) {
      assert.equal(await page.locator(".mk-pending-field").count(), 6);
      assert.equal(await page.locator(".mk .cr-strip strong .sk-mark").count(), 6);
      assert.equal(await page.locator(".mk-bars-loading").count(), 2);
      assert.equal(await page.locator(".mk-checks b .sk-mark").count(), 5);
      assert.equal(await page.locator(".pulse-ring,.mk-results").count(), 0);
    }
    await page.setViewportSize({ width: 360, height: 820 });
    await fits(page, path + " mobile");
    if (["/hr-preview/reports", "/hr-preview/video-interviews"].includes(path))
      assert.deepEqual(teamRequests, ["true"], path + " needs only the badge");
    if (path === "/hr-preview/overview") {
      assert.deepEqual(teamRequests, [null], "Overview shares the full team request");
      const bars = await page.locator(".studio-plot .pulse-bars").boundingBox();
      assert.ok(bars?.height > 100, "Department chart skeleton collapsed");
    }
    if (slots) {
      const before = await measure(page, slots);
      data.resolve();
      await page.waitForSelector(selector, { state: "detached" });
      await page.waitForSelector(slots[1]);
      const after = await measure(page, slots);
      aligned(before, after, 1, path);
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log(Object.keys(pending).length + " authenticated loading states OK");
} finally {
  await browser.close();
}
