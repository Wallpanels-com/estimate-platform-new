/** Desktop employee workflows against a synthetic, revisioned API. No personal/live data. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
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
  "MouseEvent",
  "KeyboardEvent",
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
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
window.scrollTo = () => {};
// Keep the native Event global for Node's real BroadcastChannel.
const Event = dom.window.Event;
window.BroadcastChannel = globalThis.BroadcastChannel;
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
HTMLElement.prototype.showPopover = function () {
  this.dataset.testPopover = "open";
};
HTMLElement.prototype.hidePopover = function () {
  delete this.dataset.testPopover;
};
const nativeMatches = HTMLElement.prototype.matches;
HTMLElement.prototype.matches = function (selector) {
  return selector === ":popover-open"
    ? this.dataset.testPopover === "open"
    : nativeMatches.call(this, selector);
};
globalThis.employeeTestUser = {
  id: "synthetic-owner",
  name: "Тестовый сотрудник",
  email: "owner@example.invalid",
  employee_sections: ["overview","leave","tasks","documents","onboarding","profile"],hr_preview_sections:["leave","overview"],employee_pilot_enabled: true,
};
const hostile = '<img src=x onerror="globalThis.employeeXss=true">';
let state = {
  revision: 0,
  profile: { display_name: "", phone: "", contact_email: "", location: "" },
  requests: [],
  tasks: [
    {
      id: "profile",
      title: "Заполнить профиль",
      category: "onboarding",
      completed: false,
      due_date: null,
    },
    {
      id: "handbook",
      title: "Прочитать памятку",
      category: "onboarding",
      completed: false,
      due_date: null,
    },
    {
      id: "first-request",
      title: "Создать первую заявку",
      category: "onboarding",
      completed: false,
      due_date: null,
    },
  ],
  documents: [
    {
      id: "welcome",
      title: "Тестовая памятка",
      content: `Текст памятки\n\n${hostile}`,
      acknowledged_at: null,
    },
  ],
  activity: [],
};
const calls = [];
let injectedError = null;
const now = "2030-01-01T12:00:00Z";
const mark = (id) => {
  state.tasks.find((task) => task.id === id).completed = true;
};
const json = (payload, status = 200) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const delegated = {
  people: [{ id: "colleague-id", name: "Коллега" }],
  tasks: [],
};
globalThis.fetch = async (url, options = {}) => {
  const body = options.body ? JSON.parse(options.body) : null;
  if(url==="/api/v1/employee-pilot/assignments/photos")return json({});
  if (url === "/api/v1/employee-pilot/assignments") {
    if (body) {
      assert.equal(options.method, "POST");
      const task = delegated.tasks.find(item=>item.id===body.task_id);
      assert.equal(body.revision, task?.revision ?? 0);
      if (body.action === "assignment_save") {
        assert.equal(body.assignee_id, "colleague-id");
        const saved = {
          ...body, id: body.task_id, revision: body.revision + 1,
          completed: false, peer:"Коллега", outgoing:true, category:"assignment",
        };
        if (task) Object.assign(task,saved);
        else delegated.tasks.push(saved);
      } else {
        assert.equal(body.action, "assignment_set");
        task.completed=body.completed;
        task.revision++;
      }
    }
    return json(delegated);
  }
  if(url==="/api/v1/employee-pilot/team")return json({people:[],active_count:0,requests:state.requests.map(r=>({...r,revision:state.revision,can_review:true,person:{id:"synthetic-owner",name:"Тестовый сотрудник"}}))});
  if(url==="/api/v1/employee-pilot/team/synthetic-owner")assert.ok(["request_review","change_review"].includes(body.action));
  calls.push({ url, method: options.method || "GET", body });
  assert.ok(
    url === "/api/v1/employee-pilot" ||
      url === "/api/v1/employee-pilot/actions" || url==="/api/v1/employee-pilot/team/synthetic-owner",
    `Unexpected endpoint: ${url}`,
  );
  if (!body) return json(state);
  assert.equal(options.method, "POST");
  if (injectedError) {
    const error = injectedError;
    injectedError = null;
    if (error.status === 409) state.revision++;
    return json({ detail: error.message }, error.status);
  }
  assert.equal(
    body.revision,
    state.revision,
    "Every write must use the latest server revision",
  );
  switch (body.action) {
    case "request_create":
      state.requests.unshift({
        id: `request-${state.revision}`,
        type: body.type,
        start_date: body.start_date,
        end_date: body.end_date,
        days:
          Math.round(
            (Date.parse(body.end_date) - Date.parse(body.start_date)) /
              86400000,
          ) + 1,
        comment: body.comment,
        status: "pending",
        created_at: now,
      });
      mark("first-request");
      break;
    case "request_cancel": {
      const item = state.requests.find((item) => item.id === body.request_id);
      assert.equal(item.status, "pending");
      item.status = "cancelled";
      break;
    }
    case "request_review": {
      const item = state.requests.find((item) => item.id === body.request_id);
      assert.equal(item.status, "pending");
      if (body.decision === "rejected") assert.ok(body.comment.trim());
      item.status = body.decision;
      item.review_comment = body.comment;
      item.reviewed_at = now;
      break;
    }
    case "request_change": {
      const item = state.requests.find((item) => item.id === body.request_id);
      assert.equal(item.status, "approved");
      item.changes ??= [];
      assert.notEqual(item.changes[0]?.status, "pending");
      item.changes.unshift({
        id: "change-" + state.revision,
        kind: body.kind,
        created_at: now,
        previous_end: item.end_date,
        status: "pending",
        return_date: body.return_date,
        comment: body.comment,
      });
      break;
    }
    case "change_withdraw":
    case "change_review": {
      const item = state.requests.find((item) => item.id === body.request_id);
      const change = item.changes[0];
      assert.equal(change.id, body.change_id);
      assert.equal(change.status, "pending");
      if (body.action === "change_withdraw") {
        change.status = "cancelled";
        change.withdrawn_at = now;
        break;
      }
      if (body.decision === "rejected") assert.ok(body.comment.trim());
      Object.assign(change, {
        status: body.decision,
        review_comment: body.comment,
        reviewed_at: now,
      });
      if (change.status === "approved") {
        if (change.kind === "cancel") {
          item.status = "revoked";
          item.days = 0;
        } else {
          item.days =
            (Date.parse(change.return_date) - Date.parse(item.start_date)) /
            86400000;
          item.end_date = new Date(Date.parse(change.return_date) - 86400000)
            .toISOString()
            .slice(0, 10);
        }
      }
      break;
    }
    case "task_create":
      state.tasks.push({
        id: `task-${state.revision}`,
        title: body.title,
        due_date: body.due_date,
        priority: body.priority,
        category: "personal",
        completed: false,
      });
      break;
    case "task_update":
      Object.assign(
        state.tasks.find((item) => item.id === body.task_id),
        {
          due_date: body.due_date,
          priority: body.priority,
          title: body.title,
        },
      );
      break;
    case "task_set":
      state.tasks.find((item) => item.id === body.task_id).in_progress = !!body.in_progress;
      state.tasks.find((item) => item.id === body.task_id).completed =
        body.completed;
      break;
    case "document_ack":
      state.documents.find(
        (item) => item.id === body.document_id,
      ).acknowledged_at = now;
      if (body.document_id === "welcome") mark("handbook");
      break;
    case "profile_update":
      state.profile = Object.fromEntries(
        ["display_name", "phone", "contact_email", "location"].map((key) => [
          key,
          body[key],
        ]),
      );
      mark("profile");
      break;
    default:
      assert.fail(`Unexpected action: ${body.action}`);
  }
  state.revision++;
  state.activity.push({
    id: `activity-${state.revision}`,
    kind: body.action,
    title: `Действие ${state.revision}`,
    created_at: now,
  });
  return json(state);
};
await mkdir(resolve(".local"), { recursive: true });
const dir = await mkdtemp(resolve(".local/employee-pilot-ui-"));
let root;
let client;
let secondClient;
let act;
try {
  const bundle = await build({
    stdin: {
      contents: `export {useHRTeam} from "./apps/frontend/src/lib/useHRTeam"; export {ProgressList} from './apps/frontend/src/components/HRProgress'; export {default as HRRequests} from './apps/frontend/src/components/HRRequests'; export {useEmployeePilot} from './apps/frontend/src/lib/useEmployeePilot'; export {default as EmployeePilot} from './apps/frontend/src/pages/EmployeePilot'; export {groupedTasks,planningDays} from './apps/frontend/src/lib/employeeTasks'; export {employeeToday,calendarDayCount} from './apps/frontend/src/lib/employeePilot'; export {previewDate} from './apps/frontend/src/lib/hrPreview'; export {createElement,act} from 'react'; export {createRoot} from 'react-dom/client'; export {MemoryRouter} from 'react-router-dom'; export {QueryClient,QueryClientProvider} from '@tanstack/react-query';`,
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
              "export const useAuth=()=>({user:globalThis.employeeTestUser});",
            loader: "tsx",
          }));
          builder.onLoad({ filter: /\/lib\/i18n.tsx$/ }, () => ({
            contents:
              'export const useI18n=()=>({language:"ru",t:(text)=>text});',
            loader: "tsx",
          }));
          builder.onLoad({ filter: /\/lib\/portal.ts$/ }, () => ({
            contents:
              "export const tokenStorage=localStorage; export const isEmbedded=false;",
            loader: "ts",
          }));
        },
      },
    ],
  });
  const file = resolve(dir, "bundle.mjs");
  await writeFile(file, bundle.outputFiles[0].contents);
  const mod = await import(pathToFileURL(file).href);
  const {
    EmployeePilot,
    HRRequests,
    useEmployeePilot,
    employeeToday,
    calendarDayCount,
    previewDate,
    createElement: h,
    createRoot,
    MemoryRouter,
    QueryClient,
    QueryClientProvider,
  } = mod;
  act = mod.act;
  root = createRoot(document.getElementById("root"));
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const settle = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  };
  secondClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  function Counter({ tab }) {
    const { pendingCount, enabled } = useEmployeePilot({ watch: true });
    mod.useHRTeam(true);
    return enabled ? h("span", { id: tab }, pendingCount) : null;
  }
  // Two separate QueryClient instances behave like two open browser tabs.
  const render = async (section, hr = null) => {
    await act(async () =>
      root.render([
        h(
          QueryClientProvider,
          { client, key: "employee" },
          h(Counter, { tab: "employee-count" }),
          h(MemoryRouter, null, h(EmployeePilot, { section })),
        ),
        hr &&
          h(
            QueryClientProvider,
            { client: secondClient, key: "hr" },
            h(Counter, { tab: "hr-count" }),
            h(MemoryRouter, null, h(HRRequests, hr)),
          ),
      ]),
    );
    await settle();
  };
  const preview = { section: "overview", basePath: "/hr-preview" };
  const leaveInbox = { section: "leave", basePath: "/hr-preview" };
  const find = (selector, within = document) => {
    const node = within.querySelector(selector);
    assert.ok(node, `Missing ${selector}`);
    return node;
  };
  const button = (text, within = document) => {
    const node = [...within.querySelectorAll("button")].find(
      (node) =>
        node.textContent.trim() === text ||
        node.getAttribute("aria-label") === text,
    );
    assert.ok(node, `Missing button: ${text}`);
    return node;
  };
  const click = async (node) => {
    assert.ok(!node.disabled, "Cannot click disabled control");
    await act(async () => node.click());
    await settle();
  };
  const input = async (node, value) => {
    const proto =
      node instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value").set.call(node, value);
      node.dispatchEvent(new Event("input", { bubbles: true }));
      node.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  const dialog = () => find("dialog[open]");
  const close = async () => click(button("Закрыть", dialog()));
  const posts = () => calls.filter((call) => call.method === "POST");
  const submit = async () => {
    await act(async () =>
      find("form", dialog()).dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    await settle();
  };
  // Monday boundaries, including a weekend that crosses the year.
  assert.deepEqual(mod.planningDays("2023-12-31"), {
    today: "2023-12-31",
    tomorrow: "2024-01-01",
    after: "2024-01-02",
    next: "2024-01-01",
    later: "2024-01-08",
  });
  const planning = [
    "2026-12-27",
    "2026-12-28",
    "2026-12-29",
    "2026-12-30",
    "2027-01-03",
    "2027-01-04",
    "2027-01-11",
    null,
  ].map((due_date) => ({ due_date, completed: false }));
  planning.push(
    { due_date: "2026-12-28", completed: false, priority: "urgent" },
    { due_date: "2026-12-10", completed: true },
  );
  const groups = mod.groupedTasks(planning, "date", "2026-12-28");
  assert.deepEqual(
    groups.map((group) => group.key),
    [
      "overdue",
      "today",
      "tomorrow",
      "after",
      "week",
      "next",
      "later",
      "none",
      "done",
    ],
  );
  assert.equal(groups[1].rows[0].priority, "urgent");
  assert.equal(groups.flatMap((group) => group.rows).length, planning.length);
  const today = employeeToday();
  const [year, month] = today.split("-").map(Number);
  const date = (monthOffset, day) =>
    new Date(Date.UTC(year, month - 1 + monthOffset, day, 12))
      .toISOString()
      .slice(0, 10);
  const monthLast = date(1, 0);
  const nextMonthFirst = date(1, 1);
  const setDates = async (start, end) => {
    await input(find('[aria-label="Дата начала"]', dialog()), start);
    await input(find('[aria-label="Дата окончания"]', dialog()), end);
  };
  const createRequest = async (start, end, comment = "") => {
    await click(button("Создать заявку"));
    await setDates(start, end);
    await input(find("textarea", dialog()), comment);
    await submit();
    assert.equal(
      document.querySelector("dialog"),
      null,
      "Successful request creation closes the dialog",
    );
  };

  await render("leave");
  assert.equal(find("h1").textContent, "Отпуск и больничный");
  assert.equal(calls.filter((call) => call.method === "GET").length, 1);
  await click(button("Создать заявку"));
  await setDates(monthLast, nextMonthFirst);
  assert.equal(
    find(".ep-duration").textContent,
    "2 календарных дня",
    "Inclusive duration crosses a month boundary",
  );
  assert.equal(
    calendarDayCount("2028-02-28", "2028-03-01"),
    3,
    "Leap year calendar duration",
  );
  await input(find("textarea", dialog()), hostile);
  await submit();
  assert.equal(
    document.querySelector("dialog"),
    null,
    "Successful request creation closes the dialog",
  );
  assert.ok(
    document
      .querySelector('[role="status"]')
      .textContent.includes("Заявка отправлена"),
  );
  assert.equal(state.requests[0].days, 2);
  await click(button("Календарь"));
  assert.ok(find(`[aria-label="${previewDate(monthLast)}, 1 заявка"]`));
  assert.equal(
    document.querySelectorAll(".ep-calendar-agenda tbody tr").length,
    1,
  );
  await click(button("Следующий месяц"));
  await click(find(`[aria-label="${previewDate(nextMonthFirst)}, 1 заявка"]`));
  assert.equal(
    document.querySelectorAll(".ep-calendar-agenda tbody tr").length,
    1,
  );
  await click(button("Список"));
  await click(find(".ep-row-button"));
  assert.ok(dialog().textContent.includes(hostile));
  assert.equal(
    dialog().querySelector("img"),
    null,
    "Request comment is escaped",
  );
  const beforeCancel = posts().length;
  await click(button("Отозвать заявку", dialog()));
  assert.equal(
    posts().length,
    beforeCancel,
    "Cancellation first asks for confirmation",
  );
  await click(button("Оставить", dialog()));
  assert.equal(posts().length, beforeCancel);
  await click(button("Отозвать заявку", dialog()));
  await click(button("Да, отозвать", dialog()));
  assert.equal(state.requests[0].status, "cancelled");
  assert.equal(
    dialog().querySelector(".ep-form-footer"),
    null,
    "Cancelled request has no action controls",
  );
  await close();

  assert.equal(document.querySelector('a[href="/hr-preview/leave"]'),null);
  assert.equal(document.querySelectorAll('.ep-metrics .ep-metric').length,3);
  assert.equal(document.body.textContent.includes("Тест согласования"), false);
  await render("leave", preview);
  assert.equal(
    document.querySelector(".hri-inbox"),
    null,
    "No cancelled items on HR overview",
  );
  await createRequest(date(1, 5), date(1, 6), hostile);
  await settle();
  assert.equal(find("#employee-count").textContent, "1");
  assert.equal(
    find("#hr-count").textContent,
    "1",
    "HR tab received the employee submission",
  );
  assert.ok(
    find(".hri-entry").textContent.includes(employeeTestUser.name),
    "Fallback to user name before profile saved",
  );
  assert.ok(find(".hri-entry").textContent.includes("На рассмотрении"));
  assert.ok(find('.hri-inbox a[href="/hr-preview/leave"]'));
  await click(find(".hri-entry"));
  assert.ok(dialog().textContent.includes(hostile));
  assert.equal(dialog().querySelector("img"), null);
  assert.equal(
    button("Отклонить", dialog()).disabled,
    true,
    "A rejection needs a reason",
  );
  assert.equal(
    dialog().querySelector(".ep-button--primary").textContent.trim(),
    "Одобрить",
  );
  await click(button("Одобрить", dialog()));
  await settle();
  assert.equal(state.requests[0].status, "approved");
  assert.equal(dialog().querySelector(".ep-review-controls"), null);
  assert.equal(find("#employee-count").textContent, "0");
  assert.equal(find("#hr-count").textContent, "0");
  assert.ok(
    find(".ep-table tbody tr").textContent.includes("Одобрено"),
    "Decision arrived back in employee tab",
  );
  await close();
  await render("leave", leaveInbox);
  await click(find(".hri-toggle"));
  assert.equal(
    document.querySelectorAll(".hri-entry").length,
    2,
    "HR leave view shares approval and cancellation history",
  );
  await click(find(".hri-entry"));
  assert.ok(dialog().textContent.includes("Одобрено"));
  assert.equal(dialog().querySelector(".ep-review-controls"), null);
  await close();
  assert.ok(find(".hri-archive").textContent.includes("История заявок"));
  assert.equal(document.querySelector("dialog[open]"),null);
  await click(find(".hri-toggle"));
  // A proposed change is not another absence. Effective dates stay booked until HR accepts.
  await click(find(".ep-row-button"));
  await click(button("Выйти раньше", dialog()));
  const returnDate = find('[aria-label="Первый день работы"]', dialog());
  assert.equal(returnDate.min, date(1, 6));
  assert.equal(returnDate.max, date(1, 6));
  await input(returnDate, date(1, 5));
  assert.ok(button("Отправить в HR", dialog()).disabled);
  await input(returnDate, date(1, 6));
  assert.ok(find(".ep-duration", dialog()).textContent.includes("1 день"));
  await input(find("textarea", dialog()), hostile);
  await submit();
  await settle();
  assert.equal(state.requests[0].end_date, date(1, 6));
  assert.equal(state.requests.length, 2);
  assert.equal(find("#hr-count").textContent, "1");
  assert.ok(find(".hri-entry").textContent.includes("Досрочный выход"));
  assert.equal(dialog().querySelector(".ep-change-form"), null);
  await close();
  await click(find(".hri-entry"));
  assert.equal(dialog().querySelector("img"), null);
  assert.ok(dialog().textContent.includes("Первый день работы"));
  await click(button("Одобрить выход", dialog()));
  await settle();
  assert.equal(state.requests[0].days, 1);
  assert.equal(state.requests[0].end_date, date(1, 5));
  assert.equal(find(".ep-number").textContent, "1");
  assert.equal(find("#employee-count").textContent, "0");
  await close();
  const askCancel = async () => {
    await click(find(".ep-row-button"));
    assert.equal(
      [...dialog().querySelectorAll("button")].some(
        (b) => b.textContent === "Выйти раньше",
      ),
      false,
    );
    await click(button("Отменить отпуск", dialog()));
    assert.equal(find("#employee-count").textContent, "0");
    await submit();
    await settle();
    assert.equal(find("#hr-count").textContent, "1");
    assert.equal(state.requests[0].status, "approved");
    assert.ok(find(".hri-entry").textContent.includes("Отмена отпуска"));
  };
  await askCancel();
  await click(button("Отозвать изменение", dialog()));
  await click(button("Да, отозвать", dialog()));
  await settle();
  assert.equal(find("#hr-count").textContent, "0");
  assert.equal(state.requests[0].days, 1);
  await close();
  await askCancel();
  await close();
  await click(find(".hri-entry"));
  assert.ok(button("Отклонить", dialog()).disabled);
  await input(find("textarea", dialog()), "Сохраните текущие даты");
  await click(button("Отклонить", dialog()));
  await settle();
  assert.equal(state.requests[0].status, "approved");
  await close();
  await askCancel();
  await close();
  await click(find(".hri-entry"));
  await click(button("Одобрить отмену", dialog()));
  await settle();
  assert.equal(state.requests[0].status, "revoked");
  assert.equal(state.requests[0].days, 0);
  assert.equal(find("#employee-count").textContent, "0");
  assert.ok(find(".ep-table tbody tr").textContent.includes("Отменено"));
  assert.ok(
    find(".ep-change-history", dialog()).textContent.includes(
      "Сохраните текущие даты",
    ),
  );
  await close();
  await createRequest(date(1, 10), date(1, 10));
  await settle();
  const openFromCalendar = () =>
    render("leave", { ...leaveInbox, selection: { id: state.requests[0].id } });
  await openFromCalendar();
  assert.ok(dialog().textContent.includes("На рассмотрении"));
  await close();
  await openFromCalendar();
  await input(find("textarea", dialog()), "  ");
  assert.equal(button("Отклонить", dialog()).disabled, true);
  await input(find("textarea", dialog()), "Тестовая причина");
  await click(button("Отклонить", dialog()));
  await settle();
  assert.equal(state.requests[0].status, "rejected");
  assert.equal(state.requests[0].review_comment, "Тестовая причина");
  await close();
  await click(find(".ep-row-button"));
  assert.ok(dialog().textContent.includes("Тестовая причина"));
  await close();
  await render("leave");
  // Server validation must leave entered values available for correction.
  await click(button("Создать заявку"));
  await setDates(date(1, 15), date(1, 16));
  await input(find("textarea", dialog()), "Сохранить этот комментарий");
  const before422 = state.revision;
  injectedError = { status: 422, message: "Синтетическая ошибка проверки дат" };
  await submit();
  assert.equal(state.revision, before422);
  assert.equal(find("textarea", dialog()).value, "Сохранить этот комментарий");
  assert.ok(
    find('[role="alert"]', dialog()).textContent.includes("проверки дат"),
  );
  assert.equal(find('[aria-label="Дата начала"]', dialog()).value, date(1, 15));
  const getsBeforeConflict = calls.filter(
    (call) => call.method === "GET",
  ).length;
  injectedError = {
    status: 409,
    message: "Состояние изменилось. Повторите действие.",
  };
  await submit();
  assert.equal(
    calls.filter((call) => call.method === "GET").length,
    getsBeforeConflict + 1,
    "Conflict refetches authoritative revision",
  );
  assert.equal(find("textarea", dialog()).value, "Сохранить этот комментарий");
  assert.ok(
    find('[role="alert"]', dialog()).textContent.includes(
      "Состояние изменилось",
    ),
  );
  const expectedRevision = state.revision;
  await submit();
  assert.equal(
    posts().at(-1).body.revision,
    expectedRevision,
    "Retry uses refetched revision",
  );
  assert.equal(document.querySelector("dialog"), null);

  await render("tasks");
  assert.equal(document.querySelectorAll(".kb-lane").length,3);
  await click(find(".kb-card"));
  await click(button("В работе",dialog()));
  assert.ok(find('[data-stage="doing"] .kb-card'));
  assert.equal(button("В работе",dialog()).getAttribute("aria-pressed"),"true");
  await click(button("Готово",dialog()));
  assert.equal(button("Готово",dialog()).getAttribute("aria-pressed"),"true");
  await click(button("К выполнению",dialog()));
  await click(find('[aria-label="Закрыть"]',dialog()));
  assert.ok(!document.body.textContent.includes("Примеры"));
  await click(button("Список"));
  await click(button("Новая задача"));
  assert.equal(button("Добавить", dialog()).disabled, true);
  await input(find('input:not([type="date"])', dialog()), hostile);
  await click(find(".task-date-trigger",dialog()));
  await click(find('[aria-label="Следующий месяц"]',dialog()));
  await click(find('[data-date="'+date(1,20)+'"]',dialog()));
  await click(button("Срочный", dialog()));
  await submit();
  assert.equal(
    document.querySelector("dialog"),
    null,
    "Successful task creation closes the dialog",
  );
  let task = [...document.querySelectorAll(".ep-task")].find((node) =>
    node.textContent.includes(hostile),
  );
  assert.ok(task);
  assert.equal(task.querySelector("img"), null, "Task title is escaped");
  assert.equal(state.tasks.at(-1).priority, "urgent");
  assert.equal(state.tasks.at(-1).due_date, date(1, 20));
  await click(button("По приоритету"));
  await click(find('[data-group="urgent"] .ept-edit'));
  assert.ok(button("Сохранить", dialog()).disabled);
  await click(button("Низкий", dialog()));
  await click(find(".task-date-trigger",dialog()));
  await click(button("Сегодня", dialog()));
  await submit();
  assert.equal(state.tasks.at(-1).priority, "low");
  assert.equal(state.tasks.at(-1).due_date, today);
  assert.ok(find('[data-group="low"] .ept-edit').textContent.includes(hostile));
  await click(button("По сроку"));
  task = find('[data-group="today"] .ep-task');
  assert.ok(task.textContent.includes(hostile));
  await click(find('input[type="checkbox"]', task));
  assert.ok(state.tasks.at(-1).completed);
  await click(
    [...document.querySelectorAll(".ep-tabs button")].find((node) =>
      node.textContent.startsWith("Выполненные"),
    ),
  );
  task = [...document.querySelectorAll(".ep-task")].find((node) =>
    node.textContent.includes(hostile),
  );
  await click(find('input[type="checkbox"]', task));
  assert.equal(
    state.tasks.at(-1).completed,
    false,
    "Completed task can return to work",
  );

  const privateCount = state.tasks.length;
  await click(button("Новая задача"));
  await input(find('input:not([type="date"])', dialog()), "Обновить отчёт");
  const assignee = find('select',dialog());
  await act(async () => {
    assignee.value="colleague-id";
    assignee.dispatchEvent(new Event("change", {bubbles:true}));
  });
  await click(button("Срочный", dialog()));
  await click(find(".task-date-trigger",dialog()));
  await click(button("Завтра", dialog()));
  await click(button("Поручить", dialog()));
  assert.ok(find('.ept-edit').textContent.includes("Кому · Коллега"));
  assert.equal(delegated.tasks[0].priority,"urgent");
  assert.equal(delegated.tasks[0].due_date, mod.planningDays(today).tomorrow);
  assert.equal(document.querySelector('.ep-task input[type="checkbox"]'),null);
  await click(find('.ept-edit'));
  await click(find(".task-date-trigger",dialog()));
  await click(button("Сегодня",dialog()));
  await submit();
  assert.equal(delegated.tasks[0].due_date,today);
  delegated.tasks[0].completed=true;
  delegated.tasks[0].revision++;
  delegated.tasks.push({
    id:"inbox",title:"Сверить макет",priority:"normal",due_date:null,
    completed:false, outgoing:false,category:"assignment",peer:"Коллега", revision:1,
  });
  await act(async()=>client.invalidateQueries({queryKey:["employee-assignments"]}));
  await settle();
  await click([...document.querySelectorAll(".ep-tabs button")].find(node=>node.textContent.startsWith("Выполненные")));
  assert.ok(!document.body.textContent.includes("Вернуть в работу"));
  assert.equal(delegated.tasks[0].completed,true);
  await click(find(".ept-boxes button:first-child"));
  const incoming = [...document.querySelectorAll(".ep-task")].find(node=>node.textContent.includes("Сверить макет"));
  assert.ok(incoming.textContent.includes("От · Коллега"));
  assert.equal(incoming.querySelector(".ept-edit"), null);
  await click(find('input[type="checkbox"]',incoming));
  assert.equal(delegated.tasks[1].completed,true);
  assert.equal(state.tasks.length, privateCount);
  await render("documents");
  await click(find(".ep-document-row"));
  assert.ok(dialog().textContent.includes(hostile));
  assert.equal(
    dialog().querySelector("img"),
    null,
    "Document body is plain text",
  );
  await click(button("Ознакомился", dialog()));
  assert.ok(state.documents[0].acknowledged_at);
  assert.ok(dialog().querySelector(".ep-acknowledged"));
  await close();

  await render("profile");
  await input(find('[name="display_name"]'), "Синтетический сотрудник");
  await input(find('[name="phone"]'), "+380000000000");
  await input(find('[name="contact_email"]'), "test@example.invalid");
  await input(find('[name="location"]'), hostile);
  await click(button("Сохранить"));
  assert.deepEqual(state.profile, {
    display_name: "Синтетический сотрудник",
    phone: "+380000000000",
    contact_email: "test@example.invalid",
    location: hostile,
  });
  assert.ok(
    document
      .querySelector('[role="status"]')
      .textContent.includes("Контакты сохранены"),
  );
  await render("onboarding");
  assert.equal(
    find("progress").value,
    3,
    "Automatic completion from each server response reaches onboarding view",
  );
  assert.equal(find("progress").max, 3);
  assert.equal(
    document.querySelectorAll(".ep-onboarding-step input:checked").length,
    3,
  );
  await render("overview");
  assert.equal(document.querySelector(".ep-activity"), null);
  assert.equal(globalThis.employeeXss, undefined);

  const people = ["Анна", "Никита", "Иван"].map((name, i) => ({
    id: String(i),
    name,
    avatar: null,
    items: [0, 1].map((n) => ({
      id: String(n),
      title: name + " " + n,
      done: n < i,
    })),
  }));
  await act(async () => root.render(h(mod.ProgressList, { people })));
  const grouped = Array.from(document.querySelectorAll(".hs-person"));
  assert.equal(grouped.length, 3);
  assert.deepEqual(
    grouped.map((row) => row.querySelector("progress").value),
    [0, 1, 2],
  );
  await click(grouped[1].querySelector("summary"));
  assert.deepEqual(
    grouped.map((row) => row.open),
    [false, true, false],
  );
  assert.equal(grouped[1].querySelectorAll("li[data-done=true]").length, 1);
  assert.ok(!grouped[1].textContent.includes("Иван"));
  // Even cached owner data must not render after the backend pilot flag is removed.
  const beforeDenied = calls.length;
  globalThis.employeeTestUser = {
    ...globalThis.employeeTestUser,
    hr_preview_sections:[], employee_sections:[],employee_pilot_enabled: false,
    can_manage_access: true,
  };
  await render("overview", leaveInbox);
  assert.equal(document.body.textContent, "Личный кабинет недоступен");
  assert.equal(
    calls.length,
    beforeDenied,
    "Disabled pilot does not query or mutate",
  );
  assert.equal(document.querySelector("button"), null);
  console.log(
    "Employee pilot UI: requests, calendar, cross-tab HR review, change history, early return, withdrawal, cancellation, tasks, documents, profile, onboarding, 422/409 recovery, XSS and owner boundary passed.",
  );
} finally {
  if (root && act) await act(async () => root.unmount());
  client?.clear();
  secondClient?.clear();
  dom.window.close();
  await rm(dir, { recursive: true, force: true });
}
