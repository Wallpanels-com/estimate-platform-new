/** Synthetic requests. No calls to the HR backend or the source spreadsheets. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

process.env.TZ = "America/Los_Angeles";
const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
const dir = await mkdtemp(resolve(".local-leave-test-"));
try {
  const bundle = await build({
    stdin: {
      contents: `export {default as Calendar} from "./RequestCalendar"; export {default as Requests} from "./HRRequests";`,
      resolveDir: resolve("apps/frontend/src/components"),
    },
    bundle: true,
    packages: "external",
    format: "esm",
    platform: "node",
    jsx: "automatic",
    write: false,
    loader: { ".css": "empty" },
    plugins: [
      {
        name: "synthetic-requests",
        setup(builder) {
          builder.onLoad({ filter: /\/lib\/auth\.tsx$/ }, () => ({
            contents:
              "export const useAuth=()=>({user:{id:'test',name:'Test',employee_pilot_enabled:true}});",
          }));
          builder.onLoad({ filter: /\/lib\/useEmployeePilot\.ts$/ }, () => ({
            contents: "export const useEmployeePilot=()=>globalThis.inbox;",
          }));
          builder.onLoad({ filter: /\/PilotAvatar\.tsx$/ }, () => ({
            contents: "export default ()=>null;",
          }));
        },
      },
    ],
  });
  const path = resolve(dir, "requests.mjs");
  await writeFile(path, bundle.outputFiles[0].contents);
  const { Calendar, Requests } = await import(pathToFileURL(path));
  const { createElement: h, act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const one = (selector) => document.querySelector(selector);
  const count = (selector) => document.querySelectorAll(selector).length;
  const click = (selector) => act(() => one(selector).click());
  const render = (node) => act(() => root.render(node));
  const dates = (start, end) => render(h(Calendar, { start, end }));
  await dates("2026-12-31", "2027-01-02");
  assert.equal(count(".erc-month"), 2);
  assert.equal(count('[data-range="true"]'), 3);
  assert.equal(count('[data-edge="true"]'), 2);
  assert.match(one(".erc-dates").textContent, /Чт.*Сб/);
  await dates("2028-02-29", "2028-02-29");
  assert.equal(count(".erc-month"), 1);
  assert.equal(count('[data-edge="true"]'), 1);
  assert.match(one(".erc-dates").textContent, /Вт/);
  await dates("2026-12-31", "2027-03-02");
  assert.equal(count(".erc-month"), 2);
  assert.ok(one(".erc-nav button:first-child").disabled);
  await click(".erc-nav button:last-child");
  await click(".erc-nav button:last-child");
  assert.ok(one(".erc-nav button:last-child").disabled);
  assert.ok(one('time[datetime="2027-03-02"][data-edge="true"]'));
  await dates("2026-02-29", "2026-03-02");
  assert.equal(one(".erc-period"), null);
  await dates("2027-04-20", "2027-04-18");
  assert.equal(one(".erc-period"), null);
  const item = {
    id: "1",
    type: "annual",
    start_date: "2027-04-20",
    end_date: "2027-04-21",
    status: "approved",
  };
  globalThis.inbox = {
    enabled: true,
    query: {},
    state: { profile: { display_name: "" }, requests: [item] },
    pendingCount: 0,
  };
  const inbox = () =>
    render(h(Requests, { section: "leave", basePath: "/hr-preview" }));
  await inbox();
  assert.equal(one(".hri-pending"), null);
  assert.equal(one(".hri-entry"), null);
  await click(".hri-toggle");
  assert.equal(count(".hri-archive .hri-entry"), 1);
  globalThis.inbox.state.requests.push({ ...item, id: "2", status: "pending" });
  globalThis.inbox.pendingCount = 1;
  await inbox();
  assert.equal(count(".hri-pending .hri-entry"), 1);
  assert.equal(count(".hri-archive .hri-entry"), 1);
  await click(".hri-toggle");
  assert.equal(count(".hri-pending .hri-entry"), 1);
  assert.equal(count(".hri-archive .hri-entry"), 0);
  await act(() => root.unmount());
  console.log(
    "Leave UX: independent inbox and history, leap day, local time zone, date boundaries and multi-month navigation passed.",
  );
} finally {
  dom.window.close();
  await rm(dir, { recursive: true, force: true });
}
