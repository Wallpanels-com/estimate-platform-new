/** Synthetic HR3 owner trial interactions; never reads employee files or contacts a service. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const dom = new JSDOM('<div id="root"></div>', {
  url: "http://localhost:5191",
});
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "HTMLDialogElement",
  "Event",
  "KeyboardEvent",
  "MouseEvent",
  "Node",
  "FormData",
  "localStorage",
])
  globalThis[key] = dom.window[key];
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
window.scrollTo = () => {};
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
HTMLElement.prototype.showPopover = function () {
  this.dataset.testPopover = "open";
};
HTMLElement.prototype.hidePopover = function () {
  delete this.dataset.testPopover;
};
const elementMatches = HTMLElement.prototype.matches;
HTMLElement.prototype.matches = function (selector) {
  return selector === ":popover-open"
    ? this.dataset.testPopover === "open"
    : elementMatches.call(this, selector);
};
const user = {
  id: "owner-a",
  hr_design_enabled: true,
  hr_preview_sections: [
    "overview",
    "recruitment",
    "employees",
    "leave",
    "documents",
    "onboarding",
    "compensation",
    "analytics",
    "settings",
  ],
};
globalThis.hrTestUser = user;
const source = {
  id: "1rxoOL44FEcMvhM3RCitYRTyZVoMQErSGdtcUGdXRXck",
  title: "Synthetic source",
  url: "https://docs.google.com/spreadsheets/d/synthetic/edit",
  origin: {
    parentTitle: "Сводные по вакансиям",
    parentUrl:
      "https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb",
    note: "Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.",
    kind: "drive_folder",
  },
  tabs: [
    { title: "Roster", sheet_id: 1 },
    { title: "Archive", sheet_id: 2 },
  ],
  last_success_at: "2026-12-11T11:00:00Z",
};
const unmappedSource = {
  id: "synthetic-unmapped",
  title: "Unmapped book",
  url: "https://docs.google.com/spreadsheets/d/unmapped/edit",
  tabs: [{ title: "Notes", sheet_id: 0 }],
  state: "stale",
  last_success_at: "2026-12-10T11:00:00Z",
};
const people = Array.from({ length: 31 }, (_, i) => ({
  id: `person-${i}`,
  name: `Person ${String(i).padStart(2, "0")}`,
  title: "Designer",
  department: i < 15 ? "Design" : "Sales",
  status: i < 2 ? "paused" : i === 2 ? "inactive" : "active",
  email: `person${i}@example.invalid`,
  source_id: source.id,
  source_tab: "Roster",
  source_row: i + 2,
  source_url: `${source.url}#gid=1&range=A${i + 2}`,
}));
const personColumns = [
  "name",
  "title",
  "department",
  "status",
  "email",
  "source_row",
].map((key) => ({ key, label: key, type: "text" }));
const envelope = (section, rows, columns) => ({
  schema_version: 1,
  section,
  state: "ready",
  mode: "snapshot",
  captured_at: "2026-12-10T08:00:00Z",
  as_of: "2026-12-11T11:00:00Z",
  sources: [source],
  summary: "Synthetic source",
  rows,
  columns,
  metrics: [{ label: "Records", value: rows.length }],
  notices: [],
});
const payloads = {
  employees: envelope("employees", people, personColumns),
  overview: envelope(
    "overview",
    [{ kind: "department", name: "Design", count: 12 }],
    [],
  ),
  recruitment: envelope(
    "recruitment",
    people.map((p, i) => ({
      ...p,
      stage: i % 2 ? "CREATED" : "complete",
      vacancy: "Designer",
      source_fields: [
        {
          label: "Additional_note",
          value: "<script>synthetic</script> retained as text",
        },
      ],
    })),
    [
      ...personColumns,
      { key: "stage", label: "Stage" },
      { key: "vacancy", label: "Vacancy" },
    ],
  ),
  leave: envelope(
    "leave",
    [
      {
        id: "absence",
        employee_name: "Test Employee",
        start_date: "2026-12-30",
        end_date: "2027-01-02",
        type: "Vacation",
        approval_status: "Не указан в источнике",
        source_id: source.id,
      },
    ],
    ["employee_name", "start_date", "end_date", "type", "approval_status"].map(
      (key) => ({ key, label: key }),
    ),
  ),
  documents: envelope(
    "documents",
    [
      {
        id: "doc",
        name: "Document",
        url: "javascript:alert(1)",
        source_id: source.id,
      },
    ],
    [
      { key: "name", label: "Document" },
      { key: "url", label: "Link", type: "url" },
    ],
  ),
  onboarding: {
    ...envelope("onboarding", [], []),
    state: "unavailable",
    metrics: [],
    notices: ["No source"],
  },
  compensation: {
    ...envelope("compensation", [], []),
    state: "error",
    metrics: [],
    notices: ["Source unavailable"],
  },
  settings: envelope(
    "settings",
    [
      {
        id: "tab",
        name: "Source",
        title: "Roster",
        source_id: source.id,
        source_tab: "Roster",
        mode: "public_export_readonly",
        status: "partial",
        row_count: 31,
      },
      {
        id: "archive-tab",
        name: "Source",
        title: "Archive",
        source_id: source.id,
        source_tab: "Archive",
        mode: "public_export_readonly",
        status: "partial",
        row_count: 7,
      },
      {
        id: "notes-tab",
        name: "Unmapped book",
        title: "Notes",
        source_id: unmappedSource.id,
        source_tab: "Notes",
        mode: "snapshot",
        status: "stale",
        row_count: 4,
      },
    ],
    ["name", "title", "status", "row_count"].map((key) => ({
      key,
      label: key,
    })),
  ),
};
payloads.settings.sources = [source, unmappedSource];
payloads.recruitment.sources = [source, unmappedSource];
const reads = [],
  writes = [];
globalThis.fetch = async (url, options = {}) => {
  if (options.method && options.method !== "GET") writes.push(options.method);
  reads.push({ url, user: globalThis.hrTestUser.id });
  assert.ok(
    String(url).includes("/hr-design/"),
    "HR3 only uses its owner-protected endpoint",
  );
  const key = String(url).split("/").at(-1).split("?columns=")[0];
  if (String(url).endsWith("/export/employees?options=true"))
    return new Response(JSON.stringify([{key:"name",label:"Имя"},{key:"email",label:"Email"}]),{headers:{"Content-Type":"application/json"}});
  assert.ok(payloads[key], `Unexpected read: ${url}`);
  if (String(url).includes("/export/"))
    return new Response(new Blob(["synthetic xlsx"]));
  return new Response(JSON.stringify(payloads[key]), {
    headers: { "Content-Type": "application/json" },
  });
};
let exported;
dom.window.HTMLAnchorElement.prototype.click = function () {
  exported = { href: this.href, download: this.download };
};
URL.createObjectURL = () => "blob:synthetic-export";
URL.revokeObjectURL = () => {};
const nativeTimeout = globalThis.setTimeout;
globalThis.setTimeout = (callback, delay, ...args) => {
  const timer = nativeTimeout(callback, delay, ...args);
  if (delay === 30000) timer.unref();
  return timer;
};

await mkdir(resolve(".local"), { recursive: true });
const dir = await mkdtemp(resolve(".local/hr-design-ui-"));
try {
  const bundle = await build({
    stdin: {
      contents: `export {HRDesignGate, default as HRDesignNavigation} from './apps/frontend/src/components/HRDesignNavigation';export {default as HRDesign} from './apps/frontend/src/pages/HRDesign';export * from './apps/frontend/src/lib/hrPreview';export {QueryClient,QueryClientProvider} from '@tanstack/react-query';export {MemoryRouter} from 'react-router-dom';export {createElement,act} from 'react';export {createRoot} from 'react-dom/client';`,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    packages: "external",
    format: "esm",
    platform: "node",
    jsx: "automatic",
    write: false,
    loader: { ".css": "empty" },
    define: { "import.meta.env.VITE_API_ORIGIN": '""' },
    plugins: [
      {
        name: "synthetic-auth",
        setup(builder) {
          builder.onLoad({ filter: /\/lib\/auth.tsx$/ }, () => ({
            contents:
              "export const useAuth=()=>({user:globalThis.hrTestUser});",
            loader: "tsx",
          }));
          builder.onLoad({ filter: /\/lib\/i18n.tsx$/ }, () => ({
            contents:
              "export const useI18n=()=>({language:'ru',t:(value)=>value});",
            loader: "tsx",
          }));
        },
      },
    ],
  });
  await writeFile(resolve(dir, "app.mjs"), bundle.outputFiles[0].contents);
  const {
    HRDesign,
    HRDesignGate,
    HRDesignNavigation,
    QueryClient,
    QueryClientProvider,
    MemoryRouter,
    createElement: h,
    act,
    createRoot,
    monthDays,
    leaveIntersects,
    previewDay,
    previewDate,
    safePreviewUrl,
  } = await import(pathToFileURL(resolve(dir, "app.mjs")));
  assert.equal(previewDay("2026-02-30"), null);
  assert.equal(previewDay("2024-02-29"), "2024-02-29");
  assert.equal(
    previewDay("30/12/2026"),
    null,
    "Ambiguous dates must not be guessed",
  );
  assert.equal(monthDays(new Date("2026-12-01T12:00:00Z")).length, 42);
  assert.equal(monthDays(new Date("2026-12-01T12:00:00Z"))[0], "2026-11-30");
  assert.ok(
    leaveIntersects(payloads.leave.rows[0], "2027-01-02"),
    "End date is inclusive across year boundary",
  );
  assert.ok(
    !leaveIntersects(
      { start_date: "2026-12-04", end_date: "2026-12-02" },
      "2026-12-03",
    ),
    "Reversed intervals are not calendar events",
  );
  assert.ok(
    previewDate("2026-12-11T11:00:00Z", true).includes("13:00"),
    "Display uses Kyiv, not browser timezone",
  );
  assert.equal(safePreviewUrl("javascript:alert(1)"), undefined);
  assert.equal(safePreviewUrl("https://user:password@example.com"), undefined);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const root = createRoot(document.getElementById("root"));
  const settle = async () => {
    for (let i = 0; i < 4; i++)
      await act(
        async () => new Promise((resolve) => nativeTimeout(resolve, 10)),
      );
  };
  const render = async (section) => {
    await act(async () =>
      root.render(
        h(
          QueryClientProvider,
          { client },
          h(
            MemoryRouter,
            null,
            h(HRDesignGate, null, h(HRDesign, { section })),
          ),
        ),
      ),
    );
    await settle();
  };
  const click = async (label) => {
    const button = [...document.querySelectorAll("button")].find(
      (item) =>
        item.textContent.trim() === label ||
        item.getAttribute("aria-label") === label,
    );
    assert.ok(button, label);
    await act(async () => button.click());
    await settle();
  };
  await render("employees");
  assert.equal(document.querySelectorAll("tbody tr").length, 25);
  assert.equal(
    document.querySelector(".hr3-team-total strong").textContent,
    "28",
    "Team composition excludes paused and inactive records",
  );
  assert.deepEqual(
    [...document.querySelectorAll(".hr3-team-distribution > div > strong")].map(
      (item) => item.textContent,
    ),
    ["16", "12"],
  );
  assert.equal(
    reads.some((read) => read.url.endsWith("/settings")),
    false,
    "Source coverage is lazy until requested",
  );
  assert.equal(
    document.querySelectorAll("main").length,
    0,
    "Shell owns the main landmark",
  );
  assert.ok(
    !document
      .querySelector(".hr3-table")
      .textContent.includes("example.invalid"),
    "Secondary contacts are not default table columns",
  );
  const departmentSelect = document.querySelector(
    'button[role="combobox"][aria-label="department"]',
  );
  assert.ok(departmentSelect, "Shared styled Select is used");
  await act(async () =>
    departmentSelect.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    ),
  );
  assert.equal(departmentSelect.getAttribute("aria-expanded"), "true");
  await act(async () =>
    departmentSelect.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    ),
  );
  await act(async () =>
    departmentSelect.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    ),
  );
  await settle();
  assert.equal(
    document.querySelectorAll("tbody tr").length,
    15,
    "Keyboard listbox selection filters rows",
  );
  await click("Сбросить фильтры");
  await act(async () => departmentSelect.click());
  await act(async () =>
    departmentSelect.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  assert.equal(departmentSelect.getAttribute("aria-expanded"), "false");
  await click("Следующая страница");
  assert.equal(document.querySelectorAll("tbody tr").length, 6);
  await click("Предыдущая страница");
  await act(async () => document.querySelector(".hr3-row-button").click());
  await settle();
  assert.ok(document.querySelector("dialog").open);
  assert.ok(
    document
      .querySelector("dialog")
      .textContent.includes("person0@example.invalid"),
  );
  assert.ok(document.querySelector("dialog a").href.includes("range=A2"));
  assert.equal(
    document.querySelector("dialog input"),
    null,
    "No editor hidden inside read-only drawer",
  );
  await click("Закрыть карточку");
  const search = document.querySelector('input[aria-label="Поиск в разделе"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(search, "Person 30");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  assert.equal(document.querySelectorAll("tbody tr").length, 1);
  await click("Сбросить фильтры");
  await click("Скачать Excel");
  const excel = document.querySelector("dialog.hr-export");
  assert.ok(excel && !exported);
  await click("Снять все");
  const save = excel.querySelector("footer button:last-child");
  assert.ok(save.disabled);
  await act(async () => excel.querySelector("input").click());
  assert.ok(!save.disabled);
  await act(async () => save.click());
  await settle();
  assert.ok(exported.download.endsWith(".xlsx"));
  assert.ok(
    reads.some((read) => read.url.endsWith("/hr-design/export/employees?columns=name")),
  );
  await click("Источники");
  const panel = document.querySelector(".hs-panel");
  assert.ok(
    panel.querySelector('.hs-name a[href="' + source.url + '"]'),
    "Direct link to workbook",
  );
  assert.ok(
    panel.querySelector('.hs-tab a[href$="#gid=1"]'),
    "Direct tab link",
  );
  assert.ok(!panel.textContent.includes("Срез устарел"));
  await act(async () => panel.querySelector("h2").click());
  assert.ok(
    document.querySelector(".hs-panel"),
    "Inside press is not dismissal",
  );
  await act(async () =>
    document
      .querySelector("h1")
      .dispatchEvent(new Event("pointerdown", { bubbles: true })),
  );
  assert.ok(
    !document.querySelector(".hs-panel"),
    "Outside press closes sources",
  );
  await click("Источники");
  await act(async () =>
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  assert.ok(!document.querySelector(".hs-panel"));
  assert.equal(document.activeElement.textContent, "Источники");
  await click("Источники");
  assert.ok(
    reads.some((read) => read.url.endsWith("/hr-design/settings")),
    "Opening sources fetches coverage through owner API",
  );
  assert.ok(
    document.querySelector(".hr3-catalog").textContent.includes("31 запись"),
    "Source count is all loaded records, not just the current table page",
  );
  assert.ok(
    document
      .querySelector(".hr3-catalog")
      .textContent.includes("Автоматически"),
  );
  assert.ok(
    document.querySelector(
      '.hr3-catalog a[href="https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb"]',
    ),
    "Verified parent folder remains navigable",
  );
  assert.ok(
    document.querySelector('.hr3-catalog a[href$="#gid=2"]'),
    "Source catalog links directly to each sheet tab",
  );
  assert.ok(
    document
      .querySelector(".hr3-catalog")
      .textContent.includes("Не включён в список"),
    "A captured but unparsed tab is not presented as imported records",
  );
  assert.ok(
    document.querySelector(".hr3-catalog").textContent.includes("Roster"),
  );
  assert.ok(
    !document
      .querySelector(".hr3-catalog")
      .textContent.includes("[object Object]"),
  );
  await render("recruitment");
  await click("Источники");
  assert.equal(document.querySelectorAll(".hr3-catalog-source").length, 2);
  const unmappedEntry = [
    ...document.querySelectorAll(".hr3-catalog-source"),
  ].find((item) => item.textContent.includes("Unmapped book"));
  assert.ok(unmappedEntry.textContent.includes("0 записей"));
  assert.ok(
    !unmappedEntry.querySelector(".hs-origin"),
    "Unknown source must not invent provenance",
  );
  assert.ok(
    unmappedEntry.textContent.includes("Не обновлено"),
    "Failed reads retain their saved-copy status",
  );
  await click("Закрыть источники");
  assert.equal(document.querySelector(".hr3-board"), null);
  assert.ok(
    ![...document.querySelectorAll("button")].some(
      (button) => button.textContent === "По этапам",
    ),
    "Technical statuses never become a funnel",
  );
  assert.ok(document.querySelector('select[aria-label="Источник кандидатов"]'));
  await act(async () => document.querySelector(".hr3-row-button").click());
  await settle();
  assert.ok(
    document
      .querySelector(".hr3-questionnaire")
      .textContent.includes("<script>synthetic</script>"),
  );
  assert.equal(
    document.querySelector(".hr3-questionnaire script"),
    null,
    "Source answers must remain plain text",
  );
  await act(async () =>
    document.querySelector("dialog").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await settle();
  assert.equal(
    document.querySelector("dialog"),
    null,
    "Escape closes the detail drawer",
  );
  await render("leave");
  assert.equal(document.querySelectorAll(".hr3-day").length, 42);
  assert.ok(
    document
      .querySelector(".hr3-calendar-agenda")
      .textContent.includes("Test Employee"),
  );
  const decemberEnd = [...document.querySelectorAll(".hr3-day")].find((day) =>
    day.getAttribute("aria-label")?.includes(previewDate("2026-12-31")),
  );
  await act(async () => decemberEnd.click());
  await settle();
  assert.equal(
    document.querySelectorAll(".hr3-agenda-row").length,
    1,
    "Selecting a day shows intersecting absences",
  );
  await act(async () => document.querySelector(".hr3-agenda-row").click());
  await settle();
  assert.ok(
    document.querySelector("dialog").textContent.includes("Test Employee"),
    "Calendar agenda opens the original absence record",
  );
  await click("Закрыть карточку");
  await click("Следующий месяц");
  assert.ok(
    document
      .querySelector(".hr3-calendar-heading h3")
      .textContent.includes("2027"),
  );
  assert.ok(
    document
      .querySelector(".hr3-calendar-agenda")
      .textContent.includes("Test Employee"),
  );
  await click("Список");
  assert.equal(document.querySelectorAll("tbody tr").length, 1);
  await render("documents");
  assert.equal(document.querySelector('a[href^="javascript:"]'), null);
  await render("onboarding");
  assert.ok(document.body.textContent.includes("Данные пока не подключены"));
  assert.ok(
    ![...document.querySelectorAll("button")].some((button) =>
      /создать|сохранить|согласовать/i.test(button.textContent),
    ),
  );
  await render("compensation");
  assert.ok(
    document.body.textContent.includes("Не удалось прочитать данные раздела"),
  );
  await render("settings");
  assert.equal(document.querySelectorAll(".hr3-catalog-source").length, 2);
  assert.ok(
    document
      .querySelector(".hr3-catalog-heading")
      .textContent.includes("2 таблицы · 3 листа"),
  );
  assert.ok(
    document
      .querySelector(".hr3-catalog")
      .textContent.includes("7 непустых строк"),
    "Coverage counts are identified as source rows, not candidate totals",
  );
  const sourceSearch = document.querySelector(
    'input[aria-label="Поиск источника"]',
  );
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(sourceSearch, "Unmapped");
    sourceSearch.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  assert.equal(
    document.querySelectorAll(".hr3-catalog-source").length,
    1,
    "Catalog search finds a source by its name",
  );
  globalThis.hrTestUser = {
    id: "owner-b",
    hr_design_enabled: true,
    hr_preview_sections: ["overview", "employees"],
  };
  await render("overview");
  assert.equal(
    document.querySelectorAll(".hr3-overview a").length,
    1,
    "Owner HR3 sections are independent of HR2 grants",
  );
  await render("employees");
  assert.ok(
    reads.some(
      (read) => read.user === "owner-b" && read.url.endsWith("/employees"),
    ),
    "Query data is scoped by account",
  );
  const renderNavigation = async () => {
    await act(async () =>
      root.render(
        h(MemoryRouter, null, h(HRDesignNavigation, { collapsed: true })),
      ),
    );
    await settle();
  };
  await renderNavigation();
  await click("Для Марьяны 2");
  assert.equal(
    document.querySelectorAll("#hr3-navigation a").length,
    6,
    "Owner sees six active HR pages",
  );
  for (const section of ["compensation", "analytics", "settings"]) {
    assert.equal(document.querySelector(`#hr3-navigation a[href$="/${section}"]`), null);
  }
  assert.ok(
    [...document.querySelectorAll("#hr3-navigation a")].every((link) =>
      new URL(link.href).pathname.startsWith("/hr-design/"),
    ),
  );
  await act(async () =>
    document
      .querySelector(".hr3-nav-trigger")
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
  );
  assert.equal(document.querySelector("#hr3-navigation"), null);
  assert.equal(
    document.activeElement,
    document.querySelector(".hr3-nav-trigger"),
  );
  globalThis.hrTestUser = {
    id: "owner-b",
    hr_design_enabled: false,
    can_manage_access: true,
    hr_preview_sections: user.hr_preview_sections,
    page_access: ["hr", "hr_preview", "estimates"],
  };
  const beforeDenied = reads.length;
  await renderNavigation();
  assert.equal(
    document.querySelector(".hr3-nav-trigger"),
    null,
    "Admin and HR2 grants never reveal HR3 navigation",
  );
  await render("employees");
  assert.equal(
    document.querySelector(".hr3-workspace"),
    null,
    "Private gate removes cached data after owner access is revoked",
  );
  assert.equal(
    reads.length,
    beforeDenied,
    "Denied user triggers no HR3 API request",
  );
  assert.deepEqual(writes, [], "Every operation must remain GET-only");
  await act(async () => root.unmount());
  client.clear();
  console.log(
    "HR3 UI: owner gate/navigation, account-scoped reads, roster composition, filters/search/pagination, drawer and safe source links, lazy source coverage/origins/counts, export, technical-status guard, calendar/agenda/year boundaries, empty/error states, no mutations — PASS",
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
