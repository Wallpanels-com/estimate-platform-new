// Isolated browser regression: all API responses are synthetic, no customer writes.
// Run a frontend at QA_ORIGIN (default http://127.0.0.1:5197), and supply
// PLAYWRIGHT_MODULE if Playwright is installed outside the repository.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = process.env.QA_ORIGIN || "http://127.0.0.1:5197";
const language = process.env.QA_LANGUAGE || "ru";
const dictionary = JSON.parse(
  await readFile("apps/frontend/src/lib/ru.json", "utf8"),
);
const label = (key, value) =>
  (language === "ru" ? dictionary[key] || key : key).replace(
    "{0}",
    value || "",
  );
const out = `.local/workspace-preview/${language}`;
await mkdir(out, { recursive: true });
const now = "2026-12-10T10:00:00Z";
const zone = {
  id: "00000000-0000-4000-8000-000000000002",
  estimate_id: "00000000-0000-4000-8000-000000000001",
  sort_order: 0,
  zone_type: "wall",
  label: "Living room",
  room_name: "Living room",
  wall_name: "Feature wall",
  wall_width_ft: 12,
  wall_height_ft: 9,
  square_footage: 108,
  linear_footage: null,
  notes: null,
  subtotal: 43770,
  line_items: [],
  images: [],
};
const original = {
  id: "00000000-0000-4000-8000-000000000001",
  revision: "rev-1",
  type: "final",
  status: "draft",
  title: "Alex Morgan — Final Estimate",
  client_name: "Alex Morgan",
  project_name: null,
  prepared_by: "Estimator",
  created_by_name: "Estimator",
  updated_by_name: "Estimator",
  created_by: "Estimator",
  estimate_date: "2026-12-10",
  description: null,
  notes: null,
  subtotal: 43770,
  final_total: 43770,
  markup_pct: 0,
  discount_pct: 0,
  manual_override: false,
  zones: [zone],
  line_items: [],
  images: [],
  created_at: now,
  updated_at: now,
  pdf_layout: {},
  manual_total_trial: { amount: null },
  zone_price_presentation: {
    enabled: false,
    prices: {
      "00000000-0000-4000-8000-000000000002": {
        amount: "104000",
        upper: "129000",
      },
    },
    lower: "104000",
    upper: "129000",
    complete: true,
    missing: [],
  },
};
let est = structuredClone(original),
  owner = true,
  fail = false,
  saves = [],
  listMode = "normal";
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.addInitScript((language) => {
  localStorage.setItem("wallpanels.token", "synthetic-only");
  localStorage.setItem("wallpanels.ui-language", language);
}, language);
await page.route("**/api/v1/**", async (route) => {
  const req = route.request(),
    path = new URL(req.url()).pathname;
  let data = [];
  if (path.endsWith("/auth/me"))
    data = {
      id: owner ? "owner" : "employee",
      name: "Estimator",
      email: "fixture",
      role: "user",
      is_active: true,
      onboarding_completed: true,
      workspace_preview_enabled: owner,
      page_access: [
        "estimates",
        "quick_estimate",
        "price_book",
        "users",
        "trash",
      ],
      can_manage_access: owner,
    };
  else if (req.method() === "PATCH") {
    assert.equal(req.headers()["if-match"], est.revision);
    if (fail) {
      fail = false;
      return route.fulfill({
        status: 409,
        json: {
          detail: "Another employee changed this estimate. Reload and review.",
        },
      });
    }
    const body = req.postDataJSON();
    saves.push({ path, body });
    if (path.endsWith("/manual-presentation-total"))
      est.manual_total_trial = body;
    else if (path.endsWith("/zone-price-presentation"))
      est.zone_price_presentation.enabled = body.enabled;
    else if (path.endsWith("/presentation-price")) {
      est.zone_price_presentation.prices[zone.id] = body;
      est.zone_price_presentation.lower = body.amount;
      est.zone_price_presentation.upper = body.upper ?? body.amount;
    } else throw Error("Unexpected mutation " + path);
    est.revision = "rev-" + (saves.length + 1);
    data = est;
  } else if (path.endsWith("/final-check")) data = { errors: [], warnings: [] };
  else if (path.endsWith("/estimates/" + est.id)) data = est;
  else if (path.endsWith("/estimates") || path.endsWith("/estimates/trash")) {
    if (listMode === "error")
      return route.fulfill({
        status: 500,
        json: { detail: "Test unavailable" },
      });
    data =
      listMode === "empty"
        ? []
        : [
            est,
            {
              ...est,
              id: "single",
              title: "Townhouse",
              client_name: "Sam Lee",
              zone_price_presentation: null,
            },
            {
              ...est,
              id: "long",
              title:
                "Long project name with custom details that must remain readable on a narrow screen",
              zone_price_presentation: {
                ...est.zone_price_presentation,
                lower: "999999998.99",
                upper: "999999999.99",
              },
            },
          ];
  } else if (path.endsWith("/pricing/config"))
    data = {
      config: {
        wall: {},
        cabinet: {},
        mirror: {},
        services: {},
        materials: {},
        colors: [],
      },
      revision: "pricing",
      is_default: true,
    };
  else if (path.endsWith("/pricing/catalog"))
    data = { categories: [], items: [] };
  else if (path.endsWith("/pricing/quick-config")) data = {};
  await route.fulfill({ status: 200, json: data });
});
async function fits(label) {
  const overflow = await page.evaluate(() => ({
    width: innerWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  if (overflow.scroll > overflow.width + 1) {
    await capture("Overflow");
    console.log(
      await page.locator("body *").evaluateAll((es) =>
        es
          .filter((e) => {
            const r = e.getBoundingClientRect();
            return r.width && r.right > innerWidth + 1;
          })
          .slice(0, 18)
          .map((e) => [
            e.tagName,
            e.className,
            e.textContent.slice(0, 60),
            e.parentElement.className,
            e.getBoundingClientRect().width,
            e.scrollWidth,
          ]),
      ),
    );
  }
  assert.ok(
    overflow.scroll <= overflow.width + 1,
    `${label}: page overflow ${JSON.stringify(overflow)}`,
  );
}
async function buttonLabelsFit(label) {
  const problems = await page
    .locator(
      ".summary-document-actions button, .presentation-visibility button, .zone-price-mode button, .price-entry-actions button",
    )
    .evaluateAll((es) =>
      es.flatMap((e) => {
        const r = e.getBoundingClientRect();
        if (!r.width || !r.height) return [];
        const spans = [...e.querySelectorAll("span")];
        const clipped =
          e.scrollWidth > e.clientWidth + 1 ||
          spans.some((span) => {
            const range = document.createRange();
            range.selectNodeContents(span);
            const t = range.getBoundingClientRect();
            return (
              t.right > r.right - 3 ||
              t.left < r.left + 3 ||
              t.bottom > r.bottom - 2 ||
              t.top < r.top + 2
            );
          });
        return clipped
          ? [{ label: e.textContent, width: r.width, scroll: e.scrollWidth }]
          : [];
      }),
    );
  assert.deepEqual(problems, [], label + " button text clipping");
}
async function capture(name) {
  await buttonLabelsFit(name);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
}
try {
  for (const width of [1440, 1280, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(origin);
    await page.locator(".estimate-row").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await fits("register " + width);
    const amounts = await page.locator(".register-amount").evaluateAll((es) =>
      es.map((e) => ({
        width: e.clientWidth,
        scroll: e.scrollWidth,
        height: e.clientHeight,
        line: parseFloat(getComputedStyle(e).lineHeight),
      })),
    );
    assert.ok(
      amounts.every((x) => x.scroll <= x.width + 1 && x.height <= x.line + 1),
      `range wraps/clips at ${width}: ${JSON.stringify(amounts)}`,
    );
    await capture("Register " + width);
  }
  console.log("PASS register: 6 widths, single/range/max amounts, long names");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(origin + "/estimates/" + est.id);
  await page.locator(".builder-heading h1").waitFor();
  assert.equal(
    await page.locator(".builder-heading h1").innerText(),
    "Alex Morgan",
  );
  assert.equal(
    await page.locator(".builder-heading .min-zero > span").count(),
    0,
  );
  const pencil = () =>
    page.getByRole("button", {
      name: label("Edit presentation total"),
      exact: true,
    });
  const lower = () =>
    page.getByRole("textbox", {
      name: label("Amount / from ($)"),
      exact: true,
    });
  const upper = () =>
    page.getByRole("textbox", {
      name: label("Up to ($), optional"),
      exact: true,
    });
  const save = () =>
    page.getByRole("button", { name: label("Save total"), exact: true });
  for (const width of [1440, 1280, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await fits("builder " + width);
    await capture("Editor " + width);
    const summary = page.getByRole("button", {
      name: label("Zones & summary"),
      exact: true,
    });
    if (await summary.isVisible()) await summary.click();
    await pencil().click();
    await lower().fill("999999998.99");
    await upper().fill("999999999.99");
    await fits("price fields " + width);
    const fields = await page
      .locator(".price-entry-fields input")
      .evaluateAll((es) =>
        es.map((e) => ({
          width: e.clientWidth,
          scroll: e.scrollWidth,
          height: e.getBoundingClientRect().height,
        })),
      );
    assert.ok(
      fields.every((x) => x.scroll <= x.width + 1 && x.height >= 44),
      "input clipping " + width,
    );
    await capture("Price input " + width);
    await upper().press("Escape");
    const main = page.getByRole("button", {
      name: label("Estimate"),
      exact: true,
    });
    if (await main.isVisible()) await main.click();
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await pencil().click();
  await lower().fill("43770,50");
  await upper().fill("43000");
  await save().click();
  assert.equal(saves.length, 0);
  await upper().fill("47000");
  fail = true;
  await save().click();
  await page
    .getByRole("alert")
    .filter({ hasText: label("Total was not saved. Your entry is preserved.") })
    .waitFor();
  assert.equal(await lower().inputValue(), "43 770.50");
  assert.equal(await upper().inputValue(), "47 000");
  await save().click();
  await pencil().waitFor();
  assert.deepEqual(saves.at(-1).body, {
    amount: "43770.50",
    upper: "47000.00",
  });
  await page.reload();
  await pencil().click();
  assert.equal(await upper().inputValue(), "47 000.00");
  await upper().fill("");
  await lower().press("Enter");
  await pencil().waitFor();
  assert.deepEqual(saves.at(-1).body, { amount: "43770.50", upper: null });
  await page
    .getByRole("button", {
      name: label("Restore calculated total"),
      exact: true,
    })
    .click();
  await pencil().waitFor();
  assert.equal(est.manual_total_trial.amount, null);
  console.log(
    "PASS manual price: comma, range validation, conflict preservation, retry, reload, range to single, Enter/Escape, reset",
  );
  await page
    .getByRole("button", { name: label("By zone"), exact: true })
    .click();
  await page.locator(".zone-price-row").waitFor();
  for (const width of [1440, 1280, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await page
      .getByRole("button", {
        name: label("Edit price for {0}", "Living room"),
        exact: true,
      })
      .click();
    await lower().fill("104000");
    await upper().fill("129000");
    await fits("zone price " + width);
    await capture("Zone price " + width);
    await upper().press("Escape");
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page
    .getByRole("button", {
      name: label("Edit price for {0}", "Living room"),
      exact: true,
    })
    .click();
  await lower().fill("5000");
  await upper().fill("6000");
  fail = true;
  await upper().press("Enter");
  await page
    .getByRole("alert")
    .filter({ hasText: label("Total was not saved. Your entry is preserved.") })
    .waitFor();
  assert.equal(await lower().inputValue(), "5 000");
  await page
    .locator(".zone-price-form")
    .getByRole("button", { name: label("Save"), exact: true })
    .click();
  await page.locator(".zone-price-value").waitFor();
  assert.deepEqual(saves.at(-1).body, { amount: "5000.00", upper: "6000.00" });
  await page.reload();
  await page.locator(".zone-price-value").waitFor();
  assert.match(
    await page.locator(".zone-price-value").innerText(),
    /5 000.*6 000/,
  );
  assert.equal(est.final_total, original.final_total);
  assert.deepEqual(est.zones, original.zones);
  console.log(
    "PASS zone price: same fields at 6 widths, conflict, save/reload; base calculations unchanged",
  );
  owner = false;
  await page.reload();
  await page
    .getByRole("button", { name: label("Zones and prices only"), exact: true })
    .waitFor();
  assert.equal(
    await page.locator("body").getAttribute("data-workspace-preview"),
    null,
  );
  await page
    .getByRole("button", {
      name: label("Edit price for {0}", "Living room"),
      exact: true,
    })
    .click();
  assert.equal(
    await page
      .getByRole("button", { name: label("Range"), exact: true })
      .count(),
    1,
  );
  assert.equal(await lower().count(), 0);
  await capture("Employee unchanged");
  await page.getByRole("textbox").first().press("Escape");
  owner = true;
  listMode = "empty";
  await page.goto(origin);
  await page.locator(".empty-state").waitFor();
  await capture("Empty register");
  listMode = "error";
  await page.reload();
  await page
    .getByRole("button", { name: label("Try again") })
    .first()
    .waitFor();
  await capture("Register error");
  console.log("PASS employee isolation and register empty/error states");
  assert.deepEqual(errors, []);
  console.log("PASS no browser JavaScript errors");
} finally {
  await browser.close();
}
