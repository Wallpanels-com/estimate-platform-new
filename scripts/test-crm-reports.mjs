// Browser regression against a local frontend with synthetic responses.
import assert from "node:assert/strict";
import { qaOutput } from "./qa-output.mjs";
import { writeFile, readFile } from "node:fs/promises";
const { chromium, webkit } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = process.env.QA_ORIGIN || "http://127.0.0.1:5197";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const dir = qaOutput();
const safari = process.env.QA_WEBKIT === "1";
const b = await (safari ? webkit : chromium).launch({
  headless: true,
  executablePath: safari ? undefined : process.env.CHROMIUM_PATH,
});
async function run() {
  const p = await b.newPage({
    viewport: { width: 1440, height: 990 },
    deviceScaleFactor: safari ? 1 : 0.78,
    timezoneId: "Europe/Kiev",
  });
  p.setDefaultTimeout(6000);
  let reordered = false;
  let preview = true,
    newReply = false;
  let empty = false,
    fail = false;
  let errors = [],
    queries = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const team = [
    "Anna Miller",
    "Jessica Taylor",
    "Kate Wong",
    "Mark Phillips",
    "Denis Brown",
    "Liam Davis",
  ].map((name, i) => ({
    id: "user" + i,
    name,
    metrics: {
      calls: [33, 28, 21, 15, 12, 7][i],
      reached: [18, 14, 12, 8, 5, 4][i],
      connections: [20, 17, 13, 10, 6, 5][i],
      converted: [8, 4, 3, 3, 1, 1][i],
      qualified: 9 - i,
      messages: 35 - i * 5,
      booked: 7 - i,
      meeting: 5 - i,
      waiting: i % 3,
      issues: i % 2,
      leads: 16 - i,
      dialogs: 23 - i,
      signals: 2,
      callback: 1,
      cards: 20,
      checked: 11,
      missing: 2,
      skipped: 1,
      incoming: 12,
    },
  }));
  const people = Object.fromEntries(team.map((t) => [t.id, t.name]));
  for (let i = 0; i < 32; i++) people["extra" + i] = "Employee " + i;
  const extras = [
    "Anthony Philipson",
    "Alexandra Montgomery-Williams",
    "Мария Разумна",
    "Анна Володимирівна",
  ].map((name, i) => {
    const id = "extra" + i;
    people[id] = name;
    return {
      id,
      name,
      metrics: {
        ...team[i].metrics,
        calls: i === 1 ? 11230 : 15,
        qualified: 0,
      },
    };
  });
  let totals = {};
  for (const t of team)
    for (const k in t.metrics) totals[k] = (totals[k] || 0) + t.metrics[k];
  const sample = {
    name: "Sample Contact",
    cid: "c1",
    thread: "th",
    at: new Date().toISOString(),
    kind: "contact_hint",
    basis: "author",
    actor: "user0",
    text: "We are looking for an estimate for our living room.",
    deals: [
      {
        id: "o",
        name: "Living room",
        pipeline: "PIPELINE",
        owner: "user0",
        stage: "NEW LEAD",
        status: "open",
      },
    ],
  };
  const hours = {},
    trend = {};
  const d = new Date();
  for (let i = 0; i < 180; i++) {
    const k = new Date(+d - i * 86400000).toISOString().slice(0, 10);
    trend[k] = {
      calls: 10 + ((i * 23) % 38),
      connections: 4 + ((i * 12) % 19),
      reached: 2 + ((i * 12) % 19),
      messages: 14 + (i % 49),
      qualified: 2 + (i % 5),
      booked: 4 + (i % 4),
      leads: 8 + (i % 7),
    };
  }
  for (let i = 8; i < 19; i++) {
    let calls = [4, 11, 16, 14, 10, 7, 12, 18, 13, 8, 3][i - 8];
    hours[i] = {
      calls,
      connections: Math.round(calls * 0.6),
      reached: Math.round(calls * 0.5),
      messages: calls + 3,
      qualified: calls % 5,
      booked: calls % 3,
      leads: calls % 9,
    };
  }
  await p.route("**/api/v1/**", async (r) => {
    const u = new URL(r.request().url()),
      path = u.pathname,
      group = u.searchParams.getAll("person");
    let json = {};
    if (path.endsWith("/auth/me"))
      json = {
        id: "a",
        email: "test@example.org",
        name: "QA",
        is_active: true,
        workspace_preview_enabled: true,
        studio_enabled: true,
        owner_preview: preview,
        crm_reports_enabled: true,
        sales_control_enabled: true,
        hr_preview_sections: [],
        employee_pilot_sections: [],
        page_access: ["sales_control", "estimates"],
      };
    if (path.endsWith("/crm-reports/marketing")) {
      const deal = {
        id: "m1", name: "Example North", owner: "m", pipeline: "PIPELINE",
        stage: "DESIGN SOLD", source: "Instagram Direct", utm: "Meta",
        campaign: "Living room · December", content: "Reel_1", budget: "$20–50k",
        events: ["leads", "qualified", "design"], missing: ["meeting"],
        design: 329950, project: null, booked: 2, held: 1, pending: ["2026-12-01T18:00:00Z"],
      };
      json = {
        fields: true, calendars: true, complete: true, location: "local",
        people: { m: "Anna Miller" }, ambiguous: 0,
        pipelines: ["PIPELINE", "Cheap Leads PIPELINE", "B2B", "Investors"],
        rows: [deal,
          { ...deal, id: "m2", name: "Example South", pipeline: "Cheap Leads PIPELINE",
            source: "Phone Call", campaign: null, content: null, utm: null,
            design: null, booked: 0, held: 0, pending: [], missing: ["budget"],
            events: ["leads", "qualified", "lost"], budget: null, reason: "Timing" },
          { ...deal, id: "m3", pipeline: "B2B", name: "Example East",
            campaign: "broshure_houses_income_inter_design_" + "campaign".repeat(12),
            pending: [...deal.pending, "2026-12-02T18:00:00Z"] },
        ],
      };
    }
    if (path.endsWith("/crm-reports")) {
      queries.push(u.search);
      await new Promise((f) => setTimeout(f, 160));
      const chosen = group.length
        ? [...team, ...extras].filter((x) => group.includes(x.id))
        : team;
      const sums = {};
      for (const member of chosen)
        for (const [key, value] of Object.entries(member.metrics))
          sums[key] = (sums[key] || 0) + value;
      json = {
        meta: {
          last: new Date().toISOString(),
          deals_checked: new Date().toISOString(),
          location: "l",
          asof: new Date().toISOString(),
          complete: false,
          calendars: true,
          forms: true,
          scanned: 25000,
          pending: 700,
          messages: 1,
          gaps: 0,
          errors: [],
        },
        people,
        pipelines: [
          "PIPELINE",
          "Cheap Leads PIPELINE",
          "Recruiting",
          "B2B Sales Pipeline",
          "Investors",
        ],
        sources: [
          "Instagram",
          "Website · Lookbook",
          "Google Ads",
          "Referral",
          "Facebook Leads",
          "Newsletter",
          "A very long campaign source name that needs to wrap neatly",
        ],
        team: chosen,
        totals: group.length ? sums : totals,
        trend,
        hours,
        stages: [],
        alerts: [sample],
      };
    }
    if (path.endsWith("/history")) {
      const older = u.searchParams.get("before") === "cursor";
      const when = (offset) =>
        new Date(Date.parse(sample.at) + offset * 1000).toISOString();
      json = {
        before: older ? null : "cursor",
        checked: sample.at,
        events: older
          ? [
              {
                ref: "prior",
                role: "sales",
                at: when(-365 * 86400),
                text: "Prior message",
                outbound: true,
                actor: "user0",
                channel: "EMAIL",
              },
            ]
          : [
              {
                ref: "deal",
                role: "activity",
                at: when(-1005),
                text: "",
                activity: {
                  kind: "opportunity_created",
                  name: "Living room",
                  deal: "opp1",
                  pipeline: "PIPELINE",
                  stage: "NEW LEAD",
                  status: "open",
                },
              },
              {
                ref: "move",
                role: "activity",
                at: when(-1003),
                text: "",
                activity: {
                  kind: "opportunity_stage_updated",
                  name: "Living room",
                  deal: "opp1",
                  pipeline: "PIPELINE",
                  previous: "NEW LEAD",
                  stage: "New Lead — Verified",
                },
              },
              {
                ref: "dnd",
                role: "activity",
                at: when(-1002),
                text: "",
                activity: { kind: "contact_dnd_enabled", channels: "RCS, SMS" },
              },
              {
                ref: "heart",
                role: "client",
                at: when(-1001),
                text: "❤️ to “https://example.org/demo”",
                reaction: true,
              },
              {
                ref: "workflow",
                role: "automation",
                at: when(-1000),
                text: "Request received.",
                outbound: true,
                channel: "SMS",
              },
              {
                ref: "question",
                role: "client",
                at: when(-700),
                text: "What time can you call?",
                channel: "SMS",
              },
              {
                ref: "answer",
                role: "sales",
                at: when(-400),
                text: "I will call at 10.",
                outbound: true,
                actor: "user1",
                channel: "SMS",
              },
              {
                ref: "call1",
                role: "recording",
                at: sample.at,
                text: "",
                audio: true,
                seconds: 39,
                delivery: "completed",
                outbound: true,
              },
              ...(u.searchParams.get("thread_id") === "th"
                ? [
                    {
                      ref: "note1",
                      role: "note",
                      actor: "user1",
                      at: when(60),
                      text: "После звонка обсудили проект.\nОтправить презентацию в пятницу.",
                    },
                  ]
                : []),
              ...(newReply
                ? [
                    {
                      ref: "response",
                      role: "client",
                      at: when(300),
                      text: "New message",
                      channel: "SMS",
                    },
                  ]
                : []),
            ],
      };
    }
    if (path.endsWith("/brief")) {
      assert.equal(u.searchParams.get("thread_id"), "th");
      assert.equal(u.searchParams.get("contact_id"), "c1");
      assert.equal(u.searchParams.get("lang"), "ru");
      json = {
        status: "ready",
        summary: [
          { id: 1, text: "Клиент запросил смету." },
          { id: 1, text: "Стоит уточнить размеры." },
        ],
        current: "NEW LEAD",
        stage: "CONTACTED LEAD",
        proof: 1,
        reason: "Клиент ответил.",
        events: [
          { ref: "sms", role: "client", at: sample.at, text: sample.text },
        ],
      };
    }
    if (path.endsWith("/recording")) {
      assert.equal(u.searchParams.get("message_id"), "call1");
      // One second of PCM to exercise audio decoding without capturing any sound.
      const wav = Buffer.alloc(16044);
      wav.write("RIFF");
      wav.writeUInt32LE(16036, 4);
      wav.write("WAVEfmt ", 8);
      wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20);
      wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(8000, 24);
      wav.writeUInt32LE(16000, 28);
      wav.writeUInt16LE(2, 32);
      wav.writeUInt16LE(16, 34);
      wav.write("data", 36);
      wav.writeUInt32LE(16000, 40);
      return r.fulfill({ body: wav, contentType: "audio/wav" });
    }
    if (path.endsWith("/transcript")) {
      assert.equal(u.searchParams.get("message_id"), "call1");
      assert.equal(u.searchParams.get("contact_id"), "c1");
      json = {
        status: "available",
        summary: "Discussed the kitchen.",
        segments: [
          { text: "Please leave", start_ms: 0, channel: null },
          { text: "a message after the tone.", start_ms: 1200, channel: null },
          { text: "Kitchen wall", start_ms: 3200, channel: null },
        ],
      };
    }
    if (path.endsWith("/items")) {
      queries.push(u.search);
      const item =
        u.searchParams.get("metric") === "calls"
          ? {
              ...sample,
              call_ref: "call1",
              kind: "completed",
              seconds: 39,
              text: "",
              contact_owner: "user1",
            }
          : sample;
      json = {
        items: [
          item,
          { ...item, name: "Another contact", cid: "c2", thread: "th2" },
        ],
        total: 2,
      };
      if (u.searchParams.get("metric") === "dialogs") {
        const call = {
          ...sample,
          kind: "INTERNAL_COMMENT",
          name: "Morgan Brooks",
          text: "",
          at: "2026-12-18T18:54:00Z",
          deals: [{ ...sample.deals[0], pipeline: "B2B Sales Pipeline" }],
        };
        const message = {
          ...sample,
          name: "Taylor Morgan",
          cid: "c2",
          thread: "th2",
          kind: "SMS",
          direction: "inbound",
          at: reordered ? "2026-12-18T18:55:00Z" : "2026-12-18T18:15:00Z",
        };
        json = {
          items: reordered ? [message, call] : [call, message],
          total: 2,
        };
      }
    }
    if (path.endsWith("/crm-reports")) {
      if (fail) return r.fulfill({ status: 503, json: { detail: "Offline" } });
      if (empty)
        Object.assign(json, {
          team: [],
          totals: {},
          trend: {},
          hours: {},
          alerts: [],
        });
    }
    return r.fulfill({ json });
  });
  await p.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async write(items) {
          const png = await items[0].getType("image/png");
          const image = await createImageBitmap(png);
          window.png = await new Promise((resolve) => {
            const f = new FileReader();
            f.onload = () => resolve(f.result);
            f.readAsDataURL(png);
          });
          window.copied = { w: image.width, h: image.height, size: png.size };
          image.close();
        },
      },
    });
    localStorage.setItem("wallpanels.token", "fake");
    localStorage.setItem("wallpanels.ui-language", "ru");
  });
  await p.goto(origin + "/crm-reports");
  await p.waitForSelector(".cr-team");
  await Promise.all([
    p.waitForResponse((response) => {
      const u = new URL(response.url());
      return (
        u.pathname.endsWith("/crm-reports") && u.searchParams.has("refresh")
      );
    }),
    p.locator(".cr-refresh").click(),
  ]);
  const shot = async (name, w = 1440, h = 990) => {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(270);
    console.log(
      name,
      await p.evaluate(() => [
        document.documentElement.scrollWidth,
        ...[...document.querySelectorAll(".cr-table")].map((i) => [
          i.clientWidth,
          i.scrollWidth,
        ]),
      ]),
    );
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth),
      w,
    );
    await p.screenshot({ path: dir + "/" + name + ".png" });
  };
  await p.locator(".cr-tabs button").nth(5).click();
  await p.locator(".mk-results").waitFor();
  const counts = () => p.locator(".mk .cr-strip strong").allTextContents();
  assert.deepEqual(await counts(), ["2","2","2","1","1","0"]);
  assert.match(await p.locator(".mk-table").innerText(), /3,299.50/);
  const rowColors = (selector) => p.locator(selector).evaluateAll(
    els => [...new Set(els.map(el => getComputedStyle(el).backgroundColor))],
  );
  const firstRow = ".mk-results tr:nth-child(2)";
  await p.mouse.move(0, 0);
  await p.waitForTimeout(300);
  const paper = ["rgb(255, 255, 255)"];
  assert.deepEqual(await rowColors(".mk-scroll thead th"), paper);
  assert.deepEqual(await rowColors(".mk-results tr > *"), paper);
  await p.locator(firstRow + " .mk-source").hover();
  await p.waitForTimeout(190);
  const hoverColors = await rowColors(firstRow + " > *");
  assert.equal(hoverColors.length, 1);
  assert.notDeepEqual(hoverColors, paper);
  await p.locator(".mk-info").click();
  await p.locator(".mk-guide[open]").waitFor();
  await p.keyboard.press("Escape");
  await p.locator(".mk-guide[open]").waitFor({state:"detached"});
  await p.locator(".mk .cr-strip button").nth(2).click();
  assert.match(await p.locator(".mk-found").innerText(), /Сделок.*1.*Встреч.*2/s);
  await p.keyboard.press("Escape");
  await p.locator(".mk-list").waitFor({state:"detached"});
  const qualify = p.locator(".mk .cr-strip button").nth(1);
  const popup = p.locator(".mk-detail[open]");
  const dealSearch = popup.getByRole("searchbox");
  await qualify.click();
  const deals = popup.locator(".mk-list a");
  assert.equal(await deals.count(), 2);
  assert.deepEqual(
    (await deals.first().locator("dt").allTextContents()).slice(0, 6),
    ["Менеджер", "Воронка", "Этап", "Источник", "Бюджет", "Кампания"],
  );
  // Punctuation inside the campaign is part of its actual CRM value.
  assert.equal(await deals.first().getByText("Living room · December", {exact:true}).count(), 1);
  assert.equal(await deals.first().locator(".mk-outcome time").getAttribute("datetime"),"2026-12-01T18:00:00Z");
  assert.match(await deals.last().innerText(), /Timing/);
  await dealSearch.fill("CHEAP LEADS");
  assert.equal(await deals.count(), 1);
  assert.match(await deals.first().innerText(), /Example South/);
  await dealSearch.fill("no such campaign");
  assert.equal(await deals.count(), 0);
  assert.match(await popup.innerText(), /Сделки не найдены/);
  await dealSearch.fill("");
  for (const width of [1440, 768, 390, 320]) {
    await p.setViewportSize({width,height:760});
    await p.waitForTimeout(90);
    const overflow = await popup.evaluate(el => [el, ...el.querySelectorAll(".mk-list, a, dl, dd, .mk-tools, .mk-outcome")].some(n => n.scrollWidth > n.clientWidth + 1));
    assert(!overflow, "Marketing details overflow at " + width);
    await popup.screenshot({path:dir+"/deals-"+width+".png"});
  }
  await p.keyboard.press("Escape");
  await popup.waitFor({state:"detached"});
  assert(await qualify.evaluate(el => document.activeElement === el));
  await p.setViewportSize({width:1440,height:990});
  await p.locator(".mk .cr-strip button").nth(2).click();
  await popup.screenshot({path:dir+"/meeting.png",animations:"disabled"});
  await popup.getByRole("button",{name:"Закрыть"}).click();
  await popup.waitFor({state:"detached"});
  const revenueSort = p.locator(".mk-order").nth(7);
  await revenueSort.click();
  assert.match(await p.locator(firstRow + " .mk-source").innerText(), /Instagram/);
  await revenueSort.click();
  assert.match(await p.locator(firstRow + " .mk-source").innerText(), /Phone/);
  await p.locator(".mk-order").nth(1).click();
  await p.locator(".mk-switch button").last().click();
  assert.match(await p.locator(".mk-table thead th").first().textContent(), /UTM Campaign/);
  await p.locator(".mk-switch button").first().click();
  await p.locator(".mk-filters .choice-trigger").nth(1).click();
  await p.locator(".mk-filters [role=option]:visible").filter({hasText:"B2B"}).click();
  await p.locator(".mk-filters .cr-apply:visible").click();
  assert.deepEqual(await counts(), ["3","3","4","2","2","0"]);
  await p.locator(".mk .cr-strip button").nth(2).click();
  assert.match(await popup.locator(".mk-found").innerText(), /Сделок.*2.*Встреч.*4/s);
  assert.equal(await deals.last().locator(".mk-outcome time").count(), 2);
  assert.equal(await deals.last().locator(".mk-deal-title b").innerText(), "2");
  await dealSearch.fill("houses_income");
  assert.match(await popup.locator(".mk-found").innerText(), /Сделок.*1.*Встреч.*2/s);
  assert.match(await deals.first().getAttribute("href"), /m3/);
  await dealSearch.fill("");
  for (const [width, height] of [[640, 360], [320, 690]]) {
    await p.setViewportSize({width, height});
    await deals.last().scrollIntoViewIfNeeded();
    assert(await popup.evaluate(el => el.getBoundingClientRect().height <= window.innerHeight));
    assert(await deals.last().evaluate(el => [el, ...el.querySelectorAll("dd, time")].every(n => n.scrollWidth <= n.clientWidth + 1)));
  }
  await p.keyboard.press("Escape");
  await popup.waitFor({state:"detached"});
  await p.setViewportSize({width:1440,height:990});
  await p.locator(".mk-source").filter({hasText:"broshure_houses"}).click();
  assert.equal(await deals.count(), 1);
  assert.match(await popup.locator(".mk-scope").innerText(), /Instagram Direct.*broshure_houses/s);
  await popup.getByRole("button",{name:"Закрыть"}).click();
  await p.locator(".mk-reset").click();
  await p.screenshot({path:dir+"/marketing-all.png",fullPage:true});
  const filter = p.locator(".mk-filters .choice-trigger").nth(4);
  for (const width of [1440, 1024, 850, 390, 320]) {
    await shot("marketing-"+width,width,900);
    assert(await p.locator(".mk-scroll").evaluate(el => el.scrollWidth <= el.clientWidth + 1), "Table overflow at "+width);
    if (width===320) await p.screenshot({path:dir+"/marketing-phone.png",fullPage:true});
    if (width <= 390) {
      const mobileSort = p.locator(".mk-mobile-sort .choice-trigger");
      await mobileSort.click();
      await p.locator(".mk-mobile-sort input:visible").waitFor();
      await p.keyboard.press("Escape");
      assert(await mobileSort.evaluate(el => el === document.activeElement));
    }
    await filter.focus();
    await p.keyboard.press("ArrowDown");
    await p.locator(".mk-filters input:visible").waitFor();
    await shot("marketing-filter-"+width,width,900);
    await p.keyboard.press("Escape");
    assert(await filter.evaluate(el => el === document.activeElement));
  }
  await filter.click();
  await p.locator(".mk-filters input:visible").fill("living");
  await p.keyboard.press("Enter");
  await p.locator(".mk-filters .cr-apply:visible").click();
  assert.deepEqual(await counts(), ["1","1","2","1","1","0"]);
  await p.locator(".mk-checks button").last().click();
  assert.match(await p.locator(".mk-found").innerText(),/Сделок.*1.*Встреч.*1/s);
  assert.equal(await p.locator(".mk-list a").count(),1);
  assert.match(await p.locator(".mk-list a").getAttribute("href"), /opportunities\/list\/m1/);
  await p.keyboard.press("Escape");
  await p.locator(".mk-list").waitFor({state:"detached"});
  assert(await p.locator(".mk-checks button").last().evaluate(el=>el===document.activeElement));
  await p.setViewportSize({width:1440,height:990});
  const exportFile=p.waitForEvent("download");
  await p.locator(".mk-table .mk-download").click();
  assert.match((await exportFile).suggestedFilename(), /xlsx$/);
  await p.locator(".mk .cr-applied button").last().click();
  assert.deepEqual(await counts(), ["2","2","2","1","1","0"]);
  await p.locator(".cr-tabs button").first().click();
  await p.locator(".cr-team").waitFor();
  async function checkInbox() {
    const pipeline = p.locator(
      ".cr-selects .choice:not(.cr-multi) .choice-trigger",
    );
    for (const width of [1440, 390, 320]) {
      await p.setViewportSize({ width, height: 760 });
      await pipeline.click();
      const menu = p.locator(".cr-selects .choice-menu:popover-open");
      await menu.waitFor();
      assert.equal(await menu.getByRole("option").count(), 6);
      await shot("pipelines-" + width, width, 760);
      const rect = await menu.boundingBox();
      assert(rect.x >= 0 && rect.x + rect.width <= width + 1);
      await p.keyboard.press("Escape");
      assert(await pipeline.evaluate((el) => document.activeElement === el));
    }
    await pipeline.click();
    await p
      .getByRole("option", { name: "B2B Sales Pipeline", exact: true })
      .click();
    await p.locator(".cr-team").waitFor();
    assert.equal(
      new URLSearchParams(queries.at(-1)).get("pipeline"),
      "B2B Sales Pipeline",
    );
    for (const width of [320, 390, 768, 1024, 1440]) {
      await shot("chosen-pipeline-" + width, width, 760);
      const controls = await p
        .locator(".cr-selects .choice-trigger, .cr-selects .cr-reset")
        .evaluateAll((els) =>
          els.map((el) => el.getBoundingClientRect().toJSON()),
        );
      assert.equal(controls.length, 4);
      controls.forEach((a, i) =>
        controls
          .slice(i + 1)
          .forEach((b) =>
            assert(
              a.right <= b.left ||
                a.left >= b.right ||
                a.bottom <= b.top ||
                a.top >= b.bottom,
              JSON.stringify([a, b]),
            ),
          ),
      );
    }
    await p.locator(".cr-reset").first().click();
    await p.locator(".cr-team").waitFor();
    await p.setViewportSize({ width: 1440, height: 980 });
    await p.locator(".cr-tabs button").nth(4).click();
    await shot("communications");
    await p.locator(".cr-strip button").first().click();
    const row = p.locator(".cr-inbox button");
    const chat = p.locator(".cr-selected .cr-chat");
    await chat.waitFor();
    assert.match(await row.first().innerText(), /Morgan Brooks/);
    assert.match(await row.first().innerText(), /20:54/);
    assert.match(await row.first().innerText(), /Внутренняя заметка/);
    assert.match(await row.last().innerText(), /We are looking/);
    const note = chat.locator('[data-side="note"]');
    await note.waitFor();
    assert.match(await note.innerText(), /Внутренняя заметка/);
    assert.match(await note.innerText(), /Jessica Taylor/);
    assert.match(
      await note.innerText(),
      /После звонка обсудили проект.\nОтправить/,
    );
    assert.doesNotMatch(await note.innerText(), /Доставлено|Исходящее/);
    assert.equal(
      await chat.locator("[data-ref]").last().getAttribute("data-ref"),
      "note1",
    );
    const filter = p.locator(".cr-stream-filter button");
    await filter.last().click();
    assert.equal(await chat.locator("[data-ref]").count(), 1);
    assert.equal(await note.count(), 1);
    await filter.nth(1).click();
    assert.equal(await note.count(), 0);
    assert.ok(await chat.locator("[data-call]").count());
    await filter.first().click();
    await note.waitFor();
    await shot("inbox");
    const marker = p.locator(".cr-inbox .cr-selection");
    const aligned = () =>
      p.waitForFunction(() => {
        const a = document
          .querySelector(".cr-inbox .cr-selection")
          ?.getBoundingClientRect();
        const b = document
          .querySelector(".cr-inbox button[aria-pressed=true]")
          ?.getBoundingClientRect();
        return (
          a &&
          b &&
          ["top", "left", "bottom", "right"].every(
            (key) => Math.abs(a[key] - b[key]) < 1.5,
          )
        );
      });
    await aligned();
    await row.last().click();
    assert.equal(await row.last().getAttribute("aria-pressed"), "true");
    await p.waitForFunction(() => {
      const marker = document.querySelector(".cr-selection");
      const [a, b] = [...document.querySelectorAll(".cr-inbox button")];
      const top = marker.getBoundingClientRect().top;
      return (
        top > a.getBoundingClientRect().top + 1 &&
        top < b.getBoundingClientRect().top - 1
      );
    });
    // Rapid reversals must never queue changes or steal pointer events.
    for (const i of [0, 1, 0]) {
      await row.nth(i).click();
      assert.equal(await row.nth(i).getAttribute("aria-pressed"), "true");
    }
    await aligned();
    await note.waitFor();
    await p.emulateMedia({ reducedMotion: "reduce" });
    await row.last().click();
    assert.equal(await marker.evaluate((el) => el.getAnimations().length), 0);
    await aligned();
    // The marker must follow the row in content coordinates after reflow and scrolling.
    const inbox = p.locator(".cr-inbox");
    await inbox.evaluate((el) => {
      el.style.maxHeight = "130px";
      el.querySelector("button").style.minHeight = "150px";
      el.scrollTop = el.scrollHeight;
    });
    await aligned();
    assert.ok(await inbox.evaluate((el) => el.scrollTop > 0));
    await inbox.evaluate((el) => {
      el.style.maxHeight = "";
      el.querySelector("button").style.minHeight = "";
    });
    await aligned();
    await row.first().click();
    await p.emulateMedia({ reducedMotion: "no-preference" });
    await note.waitFor();
    reordered = true;
    await row.first().getByText("Taylor Morgan").waitFor({ timeout: 15000 });
    await aligned();
    assert.match(
      await p.locator(".cr-selected .cr-record-title").innerText(),
      /Morgan Brooks/,
    );
    await row.first().click();
    await chat.waitFor();
    await chat.locator("[data-ref=call1]").waitFor();
    assert.equal(await note.count(), 0);
    for (const width of [1440, 1280, 1024, 768, 390, 320]) {
      await shot("inbox-" + width, width, width > 760 ? 820 : 700);
      const assertFits = async () =>
        assert.deepEqual(
          await p
            .locator(
              ".cr-drawer,.cr-split,.cr-selected,.cr-chat,.cr-inbox,.cr-search,.cr-list-tools",
            )
            .evaluateAll((nodes) =>
              nodes
                .filter(
                  (el) =>
                    el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1,
                )
                .map((e) => e.className),
            ),
          [],
        );
      await assertFits();
      if (width > 760) await aligned();
      if (width <= 760) {
        await p.locator(".cr-return").click();
        assert.equal(await chat.count(), 0);
        await shot("contacts-" + width, width, 700);
        await assertFits();
        await row.last().click();
        await note.waitFor();
        await shot("note-" + width, width, 700);
        await assertFits();
        await p.locator(".cr-return").click();
        await row.first().click();
        await chat.waitFor();
      }
    }
    await p.keyboard.press("Escape");
    await p.locator(".cr-drawer").waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
    console.log(
      "Inbox order, retained selection, device time, drill-down and back OK",
    );
    await p.setViewportSize({ width: 1440, height: 990 });
    await p.locator(".cr-tabs button").first().click();
    await p.locator(".cr-team").waitFor();
  }
  await checkInbox();
  if (process.env.QA_INBOX) return;
  await shot("overview");
  // Exercise the actual clipboard item at each density. Verify the PNG is
  // independent of viewport width and includes the last row and measure.
  for (const count of [1, 2, 3, 6, 7, 1]) {
    const chart = p.locator(".cr-plot");
    await chart.locator(".choice-trigger").click();
    const menu = p.locator(".cr-picker:visible");
    const choices = menu.getByRole("option");
    assert.equal(await choices.count(), 7);
    for (let i = 0; i < 7; i++) {
      const item = choices.nth(i);
      if (((await item.getAttribute("aria-selected")) === "true") !== i < count)
        await item.click();
    }
    await menu.locator(".cr-apply").click();
    await p.evaluate(() => (window.copied = null));
    await chart.locator(".chart-copy").click();
    await p.waitForFunction(
      () => window.copied?.w > 1500 && window.copied?.h > 500,
    );
    const png = await p.evaluate(() => window.png);
    await writeFile(
      dir + "/comparison-" + count + ".png",
      Buffer.from(png.split(",")[1], "base64"),
    );
    const geometry = await p
      .locator(".cr-name")
      .evaluateAll((names) =>
        names.every((n) => n.scrollWidth <= n.clientWidth + 1),
      );
    assert.ok(geometry);
  }
  for (const selector of [".cr-plot", ".cr-conversion"]) {
    await p.evaluate(() => (window.copied = null));
    await p
      .locator(selector + " .chart-copy")
      .first()
      .click();
    await p.waitForFunction(
      () =>
        window.copied?.w > 600 &&
        window.copied?.h > 350 &&
        window.copied?.size > 5000,
      undefined,
      { timeout: 10000 },
    );
  }
  await p.evaluate(() => scrollTo(0, 0));
  const baseline = await p
    .locator(".cr-strip strong")
    .evaluateAll((values) =>
      values.map((value) => value.getBoundingClientRect().bottom),
    );
  assert.ok(
    baseline.length === 6 && Math.max(...baseline) - Math.min(...baseline) < 1,
  );
  const offsets = await p.locator(".cr-table tbody tr").evaluateAll((rows) =>
    rows.map((row) =>
      Array.from(row.querySelectorAll("td"), (td) => {
        const r = td.firstElementChild.getBoundingClientRect();
        return r.left + r.width / 2;
      }),
    ),
  );
  for (const row of offsets)
    row.forEach((v, i) =>
      assert.ok(
        Math.abs(v - offsets[0][i]) < 1,
        "Misaligned cell in column " + i,
      ),
    );
  const wait = () => p.waitForSelector(".cr-team");
  // The overview polls independently. Inspect the last detail request rather
  // than whichever network operation happened to finish most recently.
  const itemQuery = () =>
    queries.findLast((q) => new URLSearchParams(q).has("metric"));
  const pause = (ms) => p.waitForTimeout(ms);
  const close = async () => {
    await p.keyboard.press("Escape");
    await p.waitForSelector(".cr-drawer", { state: "hidden" });
  };
  const checkSearch = async () => {
    const box = p.locator(".cr-search input");
    await box.focus();
    const geom = await box.evaluate((e) => [
      e.getBoundingClientRect().left -
        e.parentElement.querySelector("svg").getBoundingClientRect().right,
      e.getBoundingClientRect().width,
    ]);
    console.log("Icon gap and input width", geom);
    assert.ok(geom[0] >= 8);
    await box.fill("Sample");
    await p.waitForFunction(
      () => document.querySelector(".cr-drawer .cr-inbox button") !== null,
    );
    assert.ok(itemQuery().includes("q=Sample"));
  };
  assert.equal(await p.locator(".cr-page select:visible").count(), 0);
  assert.equal(await p.locator(".cr-page input[type=date]:visible").count(), 0);
  const primary = p.locator(".cr-actions .cr-primary");
  assert.notEqual(
    ...(await primary.evaluate((t) => [
      getComputedStyle(t).color,
      getComputedStyle(t).backgroundColor,
    ])),
  );
  assert.equal(
    await p
      .locator(".cr-page")
      .evaluate((t) => getComputedStyle(t).backgroundColor),
    "rgba(0, 0, 0, 0)",
  );
  const manager = p.locator(".cr-selects .cr-multi .choice-trigger").first(),
    src = p.locator(".cr-selects .cr-multi .choice-trigger").last(),
    pipe = p.locator(".cr-selects .choice:not(.cr-multi) .choice-trigger");
  const picker = p.locator(".cr-picker:visible");
  const search = picker.getByRole("searchbox");
  const apply = picker.locator(".cr-apply");
  // The clipboard and the downloaded file must depict the same settled chart.
  const compare = async (name, selector = ".cr-plot") => {
    const card = p.locator(selector).first();
    await p.evaluate(() => (window.copied = null));
    await card.locator(".chart-copy").click();
    await p.waitForFunction(() => window.copied?.size > 5000);
    const copied = Buffer.from(
      (await p.evaluate(() => window.png)).split(",")[1],
      "base64",
    );
    console.log("clipboard", name, await p.evaluate(() => window.copied));
    const download = p.waitForEvent("download", { timeout: 15000 });
    await card.locator(".chart-save").click();
    const file = dir + "/" + name + ".png";
    await (await download).saveAs(file);
    assert.ok(
      copied.equals(await readFile(file)),
      name + " clipboard and download differ",
    );
    assert.equal(await p.locator(".chart-sheet").count(), 0);
  };
  for (const [n, width] of [
    [1, 1440],
    [2, 1280],
    [3, 1024],
    [10, 768],
    [10, 390],
  ]) {
    await p.setViewportSize({ width, height: 930 });
    await manager.click();
    await picker.getByRole("button", { name: "Сбросить" }).click();
    for (const m of [...team, ...extras].slice(0, n)) {
      await search.fill(m.name);
      await picker.getByRole("option").first().click();
    }
    await apply.click();
    await p.locator(".cr-switch button").first().click();
    await p.waitForFunction(
      (n) => document.querySelectorAll(".cr-rep").length === n,
      n,
    );
    await p.locator(".cr-plot .choice-trigger").click();
    for (let i = 0; i < 7; i++) {
      const option = picker.getByRole("option").nth(i);
      if (
        ((await option.getAttribute("aria-selected")) === "true") !==
        i < Math.min(n, 7)
      )
        await option.click();
    }
    await apply.click();
    await p.waitForFunction(
      (n) =>
        document.querySelectorAll(".cr-rep button").length ===
        n * Math.min(n, 7),
      n,
    );
    await p
      .locator(".cr-ranking")
      .evaluate((el) => (el.scrollLeft = el.scrollWidth));
    await compare("managers-" + n + "-" + width);
    await p.locator(".cr-switch button").last().click();
    await compare("time-" + n + "-" + width);
    if (width === 768) {
      await p.locator(".cr-range button").nth(3).click();
      await p.waitForFunction(
        () => document.querySelectorAll(".cr-column").length === 30,
      );
      await compare("monthly-7");
      await p.locator(".cr-range button").first().click();
      await wait();
    }
    await p.locator(".cr-switch button").first().click();
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    await p.locator(".cr-reset").first().click();
    await p.waitForFunction(
      () => document.querySelectorAll(".cr-rep").length === 6,
    );
  }
  await p.setViewportSize({ width: 1440, height: 990 });
  await p.reload();
  await wait();
  // Reproduce the owner toolbar docked beside the source and reset buttons.
  // No live feedback service or real session in this regression.
  await p.evaluate(() => {
    const toolbar = document.createElement("div");
    toolbar.className = "workspace-feedback-host";
    toolbar.style.cssText =
      "position:fixed;right:20px;width:44px;height:44px;z-index:1000;border-radius:50%;background:#222";
    document.body.append(toolbar);
  });
  const pending = queries.length;
  await manager.click();
  await search.fill("Jess");
  await p.keyboard.press("Enter");
  await search.fill("Anna");
  await p.keyboard.press("Enter");
  assert.equal(await picker.locator("[aria-selected=true]").count(), 2);
  await shot("managers");
  assert.equal(queries.length, pending);
  await apply.click();
  await wait();
  assert.deepEqual(new URLSearchParams(queries.at(-1)).getAll("person"), [
    "user0",
    "user1",
  ]);
  assert.equal(await p.locator(".cr-ranking .cr-rep").count(), 2);
  const hitReset = await p.locator(".cr-reset").evaluate((button) => {
    const r = button.getBoundingClientRect();
    const toolbar = document.querySelector(".workspace-feedback-host");
    toolbar.style.top = r.y - 4 + "px";
    return (
      button.contains(
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
      ) && r.right + 8 <= toolbar.getBoundingClientRect().left
    );
  });
  assert.ok(hitReset, "Feedback must not cover Clear filters");
  await p.locator(".workspace-feedback-host").evaluate((el) => el.remove());
  assert.equal(
    await p.locator(".cr-strip button").nth(1).locator("strong").innerText(),
    "61",
  );
  await manager.click();
  await picker.getByText("Anna Miller").click();
  await p.keyboard.press("Escape");
  assert.equal(
    await manager.evaluate((el) => document.activeElement === el),
    true,
  );
  assert.equal(await manager.locator("b").innerText(), "2");
  await src.click();
  await search.fill("nonezz");
  assert.equal(await picker.locator("[role=listbox] p").count(), 1);
  await search.fill("insta");
  await p.keyboard.press("Enter");
  await picker.getByText("Google Ads").click();
  await apply.click();
  await wait();
  const multi = new URLSearchParams(queries.at(-1));
  assert.deepEqual(multi.getAll("person"), ["user0", "user1"]);
  assert.deepEqual(multi.getAll("source"), ["Google Ads", "Instagram"]);
  await p.locator(".cr-strip button").nth(1).click();
  await p.waitForSelector(".cr-drawer .cr-record");
  const detail = new URLSearchParams(itemQuery());
  assert.deepEqual(detail.getAll("person").sort(), multi.getAll("person"));
  assert.deepEqual(detail.getAll("source").sort(), multi.getAll("source"));
  assert.equal(detail.get("metric"), "calls");
  assert.equal(detail.has("refresh"), false);
  const facts = p.locator(".cr-selected .cr-facts");
  await facts.getByText("Living room", { exact: true }).waitFor();
  await facts.getByText("PIPELINE", { exact: true }).waitFor();
  await Promise.all([
    p.waitForResponse((response) => {
      const u = new URL(response.url());
      return u.pathname.endsWith("/items") && u.searchParams.has("refresh");
    }),
    p.locator(".cr-list-tools .cr-btn").click(),
  ]);
  // Closing must not replace the heading or clear the selected record mid-fade.
  const title = await p.locator(".cr-drawer").evaluate((popup) => {
    window.crmExit = null;
    popup.addEventListener("transitionrun", (event) => {
      if (
        event.target === popup &&
        event.propertyName === "opacity" &&
        popup.hasAttribute("data-ending-style")
      ) {
        window.crmExit = {
          title: popup.querySelector("h2")?.textContent,
          record: !!popup.querySelector(".cr-record"),
        };
      }
    });
    return popup.querySelector("h2").textContent;
  });
  await close();
  assert.deepEqual(await p.evaluate(() => window.crmExit), {
    title,
    record: true,
  });
  await p.locator(".cr-ranking button").first().click();
  await p.waitForSelector(".cr-drawer .cr-record");
  const individual = new URLSearchParams(itemQuery());
  assert.deepEqual(individual.getAll("person"), ["user0"]);
  assert.deepEqual(individual.getAll("source").sort(), multi.getAll("source"));
  await close();
  await pipe.focus();
  await p.keyboard.press("Enter");
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("Enter");
  await wait();
  assert.ok(queries.at(-1).includes("pipeline=PIPELINE"));
  await pipe.click();
  await p.evaluate(() =>
    document.getAnimations().forEach((anim) => (anim.playbackRate = 0.1)),
  );
  await p.keyboard.press("Escape");
  await pipe.click();
  await p.keyboard.press("Escape");
  await p.evaluate(() =>
    document.getAnimations().forEach((anim) => (anim.playbackRate = 1)),
  );
  assert.equal(await pipe.getAttribute("aria-expanded"), "false");
  await p.locator(".cr-reset").click();
  await wait();
  await p.locator(".cr-table .cr-user").first().click();
  await wait();
  await p
    .locator(".cr-table tbody td button[aria-label*=Звонки]")
    .first()
    .click();
  await p.waitForSelector(".cr-drawer .cr-record");
  const modal = p.locator(".cr-drawer");
  assert.ok(
    await modal.evaluate((el) => {
      let r = el.getBoundingClientRect();
      return Math.abs(r.left + r.width / 2 - innerWidth / 2) < 1;
    }),
  );
  assert.ok((await modal.innerText()).includes("Jessica Taylor"));
  await modal.locator(".cr-inbox button").last().click();
  await modal
    .locator(".cr-record-title")
    .getByText("Another contact")
    .waitFor();
  await modal.locator(".cr-inbox button").first().click();
  await modal.locator(".cr-record-title").getByText(sample.name).waitFor();
  await modal
    .locator(".cr-bubble[data-side=left]")
    .getByText("What time can you call?")
    .waitFor();
  await modal
    .locator(".cr-bubble[data-side=right]")
    .getByText("I will call at 10.")
    .waitFor();
  await modal
    .locator(".cr-bubble[data-side=system]")
    .getByText("Request received.")
    .waitFor();
  await shot("conversation");
  await modal
    .locator(".cr-activity")
    .getByText("NEW LEAD → New Lead — Verified")
    .waitFor();
  assert.equal(await modal.locator(".cr-activity").count(), 3);
  assert.match(
    await modal.locator(".cr-activity a").first().getAttribute("href"),
    /opportunities\/list\/opp1/,
  );
  await modal.getByText("Реакция").waitFor();
  await modal.getByText("RCS, SMS").waitFor();
  await modal.locator(".cr-chat").evaluate((el) => (el.scrollTop = 0));
  await shot("activity");
  await modal
    .locator(".cr-chat")
    .evaluate((el) => (el.scrollTop = el.scrollHeight));
  await modal.getByText("Prior message").waitFor();
  assert.equal(await modal.locator(".cr-bubble").count(), 7);
  assert.equal(await modal.locator('[data-side="note"]').count(), 1);
  await modal.locator(".cr-chat .cr-review>button").click();
  await modal.getByText("Возможно, ответила голосовая почта").waitFor();
  await modal.getByText("Discussed the kitchen.").waitFor();
  await modal.locator(".cr-chat").getByText("Загрузить запись").click();
  const audio = modal.locator(".cr-chat audio");
  await audio.evaluate(async (el) => {
    el.muted = true;
    await el.play();
  });
  await p.waitForFunction(
    () => document.querySelector(".cr-chat audio")?.currentTime > 0,
  );
  await modal.locator("details summary").click();
  assert.match(await modal.innerText(), /Kitchen wall/);
  await modal.locator(".cr-brief .cr-summary-action").click();
  await modal.getByText("NEW LEAD → CONTACTED LEAD").waitFor();
  await modal.locator(".cr-cite").first().click();
  await modal.locator(".cr-evidence:visible").getByText(sample.text).waitFor();
  await shot("fixed");
  newReply = true;
  await modal.getByText("New message").waitFor({ timeout: 10000 });
  await modal
    .getByText("NEW LEAD → CONTACTED LEAD")
    .waitFor({ state: "hidden" });
  assert.equal(await modal.locator(".cr-bubble").count(), 8);
  assert.equal(await modal.locator('[data-side="note"]').count(), 1);
  await modal.getByText("Prior message").waitFor();
  newReply = false;
  await checkSearch();
  await close();
  await p.locator(".cr-reset").click();
  await p.locator(".cr-tabs button").first().click();
  await wait();
  const ranked = p.locator(".cr-ranking button").first();
  await ranked.hover();
  await p.mouse.down();
  assert.deepEqual(
    await ranked.evaluate((el) => {
      const st = getComputedStyle(el);
      return [st.outlineStyle, st.boxShadow, st.borderWidth];
    }),
    ["none", "none", "0px"],
  );
  await p.mouse.up();
  await p.waitForSelector(".cr-drawer .cr-record");
  // This manager may already have a cached detail from the team table.
  await Promise.all([
    p.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.endsWith("/items") && url.searchParams.has("refresh");
    }),
    modal.locator(".cr-list-tools .cr-btn").click(),
  ]);
  assert.equal(new URLSearchParams(itemQuery()).get("person"), "user0");
  assert.equal(new URLSearchParams(itemQuery()).get("metric"), "calls");
  await close();
  await p.locator(".cr-ratio").click();
  await p.waitForSelector(".cr-drawer .cr-record");
  assert.equal(new URLSearchParams(itemQuery()).get("metric"), "converted");
  await close();
  const missing = p.locator(".cr-breakdown button").last();
  assert.equal(await missing.locator("b").innerText(), "41");
  await missing.click();
  await p.waitForSelector(".cr-drawer .cr-record");
  assert.equal(
    new URLSearchParams(itemQuery()).get("metric"),
    "unconfirmed_qualification",
  );
  await close();
  await p.locator(".cr-plot .choice-trigger").click();
  await picker.getByText("Контакты с соединением").click();
  await picker.getByText("Квалификации").click();
  await apply.click();
  assert.equal(await p.locator(".cr-legend button").count(), 3);
  await shot("comparison");
  await p.locator(".cr-ranking button[data-metric=qualified]").first().click();
  await p.waitForSelector(".cr-drawer .cr-record");
  assert.equal(new URLSearchParams(itemQuery()).get("metric"), "qualified");
  await close();
  await p.locator(".cr-switch button").last().click();
  const bar = p.locator(".cr-bar:enabled").first();
  await bar.hover();
  await shot("hover");
  // The screenshot resizes the viewport and scroll restoration can move the
  // chart. Target the bar again before testing real mouse down/up states.
  await bar.hover();
  const frame = async () =>
    assert.deepEqual(
      await bar.evaluate((el) => {
        let s = getComputedStyle(el);
        return [s.boxShadow, s.outlineStyle, s.borderWidth];
      }),
      ["none", "none", "0px"],
    );
  await frame();
  await p.mouse.down();
  await frame();
  await p.mouse.up();
  await p.waitForSelector(".cr-drawer .cr-record");
  assert.match(itemQuery(), /bucket=\d{4}-\d{2}-\d{2}T\d{2}/);
  await close();
  await p.locator(".cr-bar[data-metric=reached]:enabled").first().click();
  await p.waitForSelector(".cr-drawer .cr-record");
  const reached = new URLSearchParams(itemQuery());
  assert.equal(reached.get("metric"), "reached");
  assert.equal(reached.get("bucket").slice(-3), "T08");
  await close();
  for (let i of [2, 5]) {
    await p.locator(".cr-range button").nth(i).click();
    await wait();
    await bar.focus();
    await p.keyboard.press("ArrowRight");
    await p.keyboard.press("Enter");
    await p.waitForSelector(".cr-drawer .cr-record");
    assert.equal(
      new URLSearchParams(itemQuery()).get("bucket").length,
      i === 2 ? 10 : 7,
    );
    await close();
  }
  await p.locator(".cr-range button").first().click();
  for (let i of [1, 2, 3, 4, 0]) {
    await p.locator(".cr-tabs button").nth(i).click();
    await p.waitForSelector(".cr-panel");
    await shot("tab" + i);
    if (i === 2) {
      await p.evaluate(() => (window.copied = null));
      await p.locator(".cr-panel:has(.cr-bars) .chart-copy").first().click();
      await p.waitForFunction(() => window.copied?.size > 5000);
    }
  }
  await p.locator(".cr-range button").last().click();
  await p.locator(".sales-date-trigger").first().click();
  await p.waitForSelector(".studio-day:visible");
  const month = p.locator(".studio-day:visible .rdp-caption_label");
  const current = await month.innerText();
  await p.locator(".studio-day:visible [data-today] button").focus();
  await p.keyboard.press("PageDown");
  assert.equal(await month.innerText(), current);
  await p.keyboard.press("PageUp");
  assert.notEqual(await month.innerText(), current);
  await p.keyboard.press("PageDown");
  assert.equal(await month.innerText(), current);
  await p.keyboard.press("Escape");
  await p.locator(".cr-range button").first().click();
  await p.locator(".cr-switch button").last().click();
  await p.locator(".cr-switch button").first().click();
  await shot("mobilechecked", 390);
  await p.locator(".cr-mobile-nav .choice-trigger").last().click();
  await p.locator(".cr-mobile-nav [role=option]:visible").nth(3).click();
  await wait();
  await shot("month", 390);
  await src.click();
  await shot("sources-mobile", 390);
  const bounds = await picker.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  await p.keyboard.press("Escape");
  await shot("tiny", 320);
  await p.locator(".cr-outcome").scrollIntoViewIfNeeded();
  await shot("ring", 320);
  await p.locator(".cr-strip button").first().click();
  await p.waitForSelector(".cr-drawer .cr-inbox button");
  await shot("tinysearch", 320);
  await checkSearch();
  await close();
  await shot("middle", 768);
  await shot("normal", 1280);
  await p.emulateMedia({ reducedMotion: "reduce" });
  await pipe.click();
  await pause(160);
  assert.equal(
    await p
      .locator(".cr-selects .choice-menu:visible")
      .evaluate((n) => n.getAnimations().length),
    0,
  );
  await p.keyboard.press("Escape");
  empty = true;
  await p.reload();
  await p.waitForSelector(".cr-empty");
  assert.equal(await p.locator(".cr-ratio strong").innerText(), "—");
  assert.doesNotMatch(
    await p.locator(".cr-page").innerText(),
    /NaN|Infinity|undefined/,
  );
  await shot("empty", 1024);
  empty = false;
  fail = true;
  await p.reload();
  await p.waitForSelector(".cr-page [role=alert] .cr-btn", { timeout: 16000 });
  fail = false;
  await p.locator(".cr-page [role=alert] .cr-btn").click();
  await wait();
  await p.getByRole("button", { name: "English", exact: true }).first().click();
  await p.getByRole("heading", { name: "CRM reports" }).waitFor();
  await shot("english", 1366);
  preview = false;
  await p.reload();
  await p.waitForSelector(".cr-team");
  await p.waitForSelector(".cr-record");
  await p.locator(".chart-copy").first().waitFor();
  await p.locator(".cr-strip button").nth(1).click();
  await p.locator(".cr-drawer .cr-brief .cr-summary-action").first().waitFor();
  console.log("CRM reports checks passed", queries.length);

  assert.deepEqual(errors, []);
}
try {
  await run();
} finally {
  await b.close();
}
