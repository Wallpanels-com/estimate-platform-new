/** Synthetic HR pilot interactions; never reads employee files or contacts a service. */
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
  id: "synthetic-sheet",
  title: "Synthetic source",
  url: "https://docs.google.com/spreadsheets/d/synthetic/edit",
  tabs: [{ title: "Roster", sheet_id: 1 }],
  last_success_at: "2026-12-11T11:00:00Z",
};
const people = Array.from({ length: 31 }, (_, i) => ({
  id: `person-${i}`,
  staff_key: `main-${i}`,
  staff_version: 0,
  staff_stamp: "original",
  name: `Person ${String(i).padStart(2, "0")}`,
  title: "Designer",
  department: i < 15 ? "Design" : "Sales",
  status: "active",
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
  miami: {
    ...envelope(
      "employees",
      [
        {
          id: "usa1",
          name: "Miami example",
          department: "Installers",
          status: "Active",
          staff_key: "usa1",
          staff_version: 0,
          staff_stamp: "example",
        },
      ],
      personColumns,
    ),
    sources: [],
  },
  overview: envelope(
    "overview",
    [
      { kind: "department", name: "Design", count: 12 },
      { kind: "vacancy", name: "Hidden recruitment", count: 56 },
      {
        kind: "absence",
        name: "Future absence",
        type: "Leave",
        start_date: "2099-12-30",
        end_date: "2100-01-03",
      },
      {
        kind: "absence",
        name: "Past absence",
        start_date: "2010-01-01",
        end_date: "2010-01-01",
      },
    ],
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
        type: "Paid leave",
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
        employee_name: "Person 00",
        staff_key: "main-0",
        drive_files: [{ id: "main-private", name: "Main.pdf" }],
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
        status: "partial",
        row_count: 31,
      },
    ],
    ["name", "title", "status", "row_count"].map((key) => ({
      key,
      label: key,
    })),
  ),
};
payloads.documents.can_view_staff_files = true;
payloads["documents?office=miami"] = {
  ...envelope(
    "documents",
    [
      {
        id: "usa1",
        employee_name: "Miami example",
        staff_key: "usa1",
        office: "miami",
        drive_files: [{ id: "miami-private", name: "Miami.pdf" }],
      },
    ],
    [],
  ),
  office: "miami",
  sources: [],
  can_view_staff_files: true,
  employee_folder_url: "https://drive.google.com/drive/folders/miami-synthetic",
  unassigned: [
    {
      id: "extra",
      employee_name: "Unassigned folder",
      drive_files: [{ id: "other-private", name: "Other.pdf" }],
    },
  ],
};
const reads = [],
  writes = [];
globalThis.fetch = async (url, options = {}) => {
  if (options.method && options.method !== "GET") writes.push(options.method);
  reads.push({ url, user: globalThis.hrTestUser.id });
  const key = String(url).split("/").at(-1).split("?columns=")[0];
  if (String(url).endsWith("/export/employees?options=true"))
    return new Response(JSON.stringify([{key:"name",label:"Имя"},{key:"email",label:"Email"}]),{headers:{"Content-Type":"application/json"}});
  if (url === "/api/v1/staff-office/main/documents" && options.method === "POST") {
    assert.deepEqual(JSON.parse(options.body.get("data")), {version: 0, stamp: "original"});
    assert.equal(options.body.get("key"), "main-0");
    assert.equal(options.body.get("files").name, "Attachment.pdf");
    payloads.documents.rows[0].local_files = [{id: "upload", name: "Attachment.pdf"}];
    return new Response(JSON.stringify({ key: "main-0" }));
  }
  if (url === "/api/v1/staff-office/miami/usa1" && options.method === "PATCH") {
    const action = JSON.parse(options.body);
    assert.equal(action.stamp, "example");
    Object.assign(
      payloads.miami.rows[0],
      action.data || { archived: action.archived },
    );
    payloads.miami.rows[0].staff_version += 1;
    return new Response(JSON.stringify({ key: "usa1" }));
  }
  if (url === "/api/v1/staff-office/miami" && options.method === "POST") {
    const action = JSON.parse(options.body);
    payloads.miami.rows.push({ id: "usa2", ...action.data });
    return new Response(JSON.stringify({ key: "usa2" }));
  }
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
const dir = await mkdtemp(resolve(".local/hr-preview-ui-"));
try {
  const bundle = await build({
    stdin: {
      contents: `export {default as HRPreview} from './apps/frontend/src/pages/HRPreview';export * from './apps/frontend/src/lib/hrPreview';export {QueryClient,QueryClientProvider} from '@tanstack/react-query';export {MemoryRouter} from 'react-router-dom';export {createElement,act} from 'react';export {createRoot} from 'react-dom/client';`,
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
        },
      },
    ],
  });
  await writeFile(resolve(dir, "app.mjs"), bundle.outputFiles[0].contents);
  const {
    HRPreview,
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
          h(MemoryRouter, null, h(HRPreview, { section })),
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
    document.querySelectorAll("main").length,
    0,
    "Shell owns the main landmark",
  );
  assert.ok(
    !document
      .querySelector(".hrp-table")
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
  const fields = document.querySelector(".hrp-columns");
  const summary = fields.querySelector("summary");
  const extra = [...fields.querySelectorAll("input")].find(
    (box) => !box.checked,
  );
  const outside = document.querySelector("h1");
  await act(async () => summary.click());
  assert.ok(fields.open, "Fields opens");
  await act(async () => extra.click());
  assert.ok(extra.checked && fields.open, "Can change multiple fields");
  await act(async () =>
    outside.dispatchEvent(new Event("pointerdown", { bubbles: true })),
  );
  assert.equal(fields.open, false, "Outside press closes Fields");
  await act(async () => summary.click());
  assert.ok(extra.checked, "Closing Fields keeps the selection");
  await act(async () => fields.querySelector("button").click());
  assert.equal(extra.checked, false, "Reset remains clickable inside Fields");
  await act(async () => outside.click());
  assert.equal(
    fields.open,
    false,
    "Click without pointer events closes Fields",
  );
  await act(async () => {
    summary.click();
    summary.click();
    summary.click();
  });
  assert.ok(fields.open, "Fast toggles follow the last click");
  await act(async () =>
    extra.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        cancelable: true,
        bubbles: true,
      }),
    ),
  );
  assert.equal(fields.open, false);
  assert.equal(document.activeElement, summary);
  await act(async () => summary.click());
  await act(async () => departmentSelect.click());
  assert.equal(fields.open, false, "A second dropdown closes Fields");
  assert.equal(departmentSelect.getAttribute("aria-expanded"), "true");
  await act(async () => outside.click());
  assert.equal(departmentSelect.getAttribute("aria-expanded"), "false");
  await click("Следующая страница");
  assert.equal(document.querySelectorAll("tbody tr").length, 6);
  await click("Предыдущая страница");
  await act(async () => document.querySelector(".hrp-row-button").click());
  await settle();
  assert.ok(document.querySelector("dialog").open);
  assert.ok(
    document
      .querySelector("dialog")
      .textContent.includes("person0@example.invalid"),
  );
  assert.equal(document.querySelector(".hrp-detail-source"), null);
  await click("Main.pdf");
  assert.ok(
    document
      .querySelector("dialog iframe")
      .src.endsWith("/main-private/preview"),
  );
  await click("Все документы");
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
    reads.some((read) => read.url.endsWith("/hr-preview/export/employees?columns=name")),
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
    document.querySelector(".hrp-sources").textContent.includes("Roster"),
  );
  assert.ok(
    !document
      .querySelector(".hrp-sources")
      .textContent.includes("[object Object]"),
  );
  await render("recruitment");
  assert.equal(document.querySelector(".hrp-board"), null);
  assert.ok(
    ![...document.querySelectorAll("button")].some(
      (button) => button.textContent === "По этапам",
    ),
    "Technical statuses never become a funnel",
  );
  assert.ok(document.querySelector('select[aria-label="Источник кандидатов"]'));
  await act(async () => document.querySelector(".hrp-row-button").click());
  await settle();
  assert.ok(
    document
      .querySelector(".hrp-questionnaire")
      .textContent.includes("<script>synthetic</script>"),
  );
  assert.equal(
    document.querySelector(".hrp-questionnaire script"),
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
  await render("overview");
  const overview = document.querySelector(".hrp-overview");
  assert.equal(document.querySelector(".hrp-header-actions"), null);
  assert.equal(document.querySelector(".hrp-asof"), null);
  assert.ok(overview.querySelector('a[href="/hr-preview/employees?view=map"]'));
  assert.doesNotMatch(overview.textContent, /Hidden recruitment|Past absence/);
  const upcoming = overview.querySelector(".hrp-upcoming");
  assert.match(upcoming.textContent, /Future absence/);
  assert.ok(upcoming.querySelector(".employee-avatar"));
  await act(async () => upcoming.click());
  assert.equal(document.querySelectorAll("dialog .erc-month").length, 2);
  await click("Закрыть карточку");
  await render("leave");
  assert.equal(document.querySelectorAll(".hrp-day").length, 42);
  assert.ok(
    document
      .querySelector(".hrp-calendar-agenda")
      .textContent.includes("Test Employee"),
  );
  await click("Следующий месяц");
  assert.ok(
    document
      .querySelector(".hrp-calendar-heading h3")
      .textContent.includes("2027"),
  );
  assert.ok(
    document
      .querySelector(".hrp-calendar-agenda")
      .textContent.includes("Test Employee"),
  );
  await click("Список");
  assert.equal(document.querySelectorAll("tbody tr").length, 1);
  await render("documents");
  assert.equal(document.querySelector('a[href^="javascript:"]'), null);
  await click("Сотрудники Майами");
  assert.equal(
    document.querySelector("tbody").textContent.includes("Person 00"),
    false,
  );
  assert.equal(
    document.querySelector("tbody").textContent.includes("Miami example"),
    true,
  );
  await act(async () => document.querySelector(".hrp-row-button").click());
  await click("Miami.pdf");
  assert.ok(
    document
      .querySelector("dialog iframe")
      .src.endsWith("/miami-private/preview"),
  );
  await click("Закрыть карточку");
  await click("Без привязки");
  assert.ok(
    document.querySelector("tbody").textContent.includes("Unassigned folder"),
  );
  await click("Общий реестр");
  assert.ok(document.querySelector("tbody").textContent.includes("Person 00"));
  await render("employees");
  await click("Сотрудники Майами");
  await act(async () => document.querySelector(".hrp-row-button").click());
  await settle();
  assert.equal(document.querySelector(".hrp-detail-source"), null);
  await click("Miami.pdf");
  assert.ok(
    document
      .querySelector("dialog iframe")
      .src.endsWith("/miami-private/preview"),
  );
  await click("Закрыть карточку");
  await click("Общий реестр");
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
  payloads.settings.sources = [
    { ...source, sync_mode: "automatic" },
    {
      ...source,
      id: "private",
      title: "Private",
      sync_mode: "manual",
      url: "https://docs.google.com/spreadsheets/d/private/edit",
    },
  ];
  await render("settings");
  assert.ok(
    document.querySelector(".hs-expanded .hs-tab a"),
    "Settings links directly to source tabs",
  );
  assert.ok(
    document.querySelector(".hs-expanded").textContent.includes("Roster"),
  );
  let copied = "";
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (v) => {
        copied = v;
      },
    },
  });
  await click("Ручная загрузка · 1");
  assert.equal(document.querySelectorAll(".hs-expanded .hs-book").length, 1);
  await click("Скопировать ссылки · 1");
  assert.equal(
    copied,
    "Private — https://docs.google.com/spreadsheets/d/private/edit",
  );
  await click("Ручная загрузка · 1");
  assert.equal(document.querySelectorAll(".hs-expanded .hs-book").length, 2);
  globalThis.hrTestUser = {
    id: "owner-b",
    hr_preview_sections: ["overview", "employees"],
  };
  await render("overview");
  assert.equal(document.querySelector(".hrp-upcoming"), null);
  assert.equal(
    document.querySelectorAll(".hrp-overview a").length,
    1,
    "Overview links respect section grants",
  );
  await render("employees");
  assert.ok(
    reads.some(
      (read) => read.user === "owner-b" && read.url.endsWith("/employees"),
    ),
    "Query data is scoped by account",
  );
  assert.deepEqual(
    writes,
    [],
    "Reading, paging and exports must remain GET-only",
  );
  await click("Сотрудники Майами");
  assert.ok(
    document.querySelector("tbody").textContent.includes("Miami example"),
  );
  assert.ok(!document.querySelector("tbody").textContent.includes("Person 00"));
  await act(async () => document.querySelector(".hrp-row-button").click());
  assert.equal(document.querySelector(".drive-staff"), null);
  await click("Изменить");
  assert.equal(
    document.querySelector("dialog input[name=name]").value,
    "Miami example",
  );
  await act(async () => {
    document.querySelector("dialog input[name=name]").value = "Miami edit";
  });
  await click("Сохранить");
  assert.ok(document.querySelector("tbody").textContent.includes("Miami edit"));
  await act(async () => document.querySelector(".hrp-row-button").click());
  await click("Изменить");
  await click("В архив");
  await click("В архив");
  assert.equal(document.querySelector("tbody"), null);
  await click("Архив");
  assert.ok(document.querySelector("tbody").textContent.includes("Miami edit"));
  await click("Добавить сотрудника");
  await act(async () => {
    document.querySelector("dialog input[name=name]").value = "New hire";
  });
  await click("Добавить");
  assert.ok(document.querySelector("tbody").textContent.includes("New hire"));
  assert.deepEqual(writes, ["PATCH", "PATCH", "POST"]);
  await click("Общий реестр");
  assert.ok(!document.querySelector("tbody").textContent.includes("New hire"));
  globalThis.hrTestUser = { ...user, id: "regular-hr" };
  payloads.documents.can_upload_files = true;
  await render("employees");
  await act(async () => document.querySelector(".hrp-row-button").click());
  await settle();
  const input = document.querySelector(".drive-staff input[type=file]");
  assert.ok(input);
  Object.defineProperty(input, "files", {value: [new window.File(["example"], "Attachment.pdf")]});
  await act(async () => input.dispatchEvent(new Event("change", {bubbles: true})));
  await click("Remove Attachment.pdf");
  assert.equal(writes.length, 3);
  await act(async () => input.dispatchEvent(new Event("change", {bubbles: true})));
  await click("Save documents");
  assert.equal(writes.length, 4);
  assert.ok(document.querySelector(".drive-staff .drive-file[aria-label='Attachment.pdf']"));
  assert.ok(document.querySelector("dialog").open);
  await act(async () => root.unmount());
  client.clear();
  console.log(
    "HR preview UI: date boundaries, safe links, Kyiv time, user-scoped reads, grants, table pagination/search, drawer/provenance, source tabs, export, technical-status guard, leave calendar/year navigation, coverage table, empty/error states, local edits, archive and separate Miami roster — PASS",
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
