import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const { outputFiles } = await build({
  entryPoints: ["apps/frontend/src/lib/pageIntent.ts"],
  write: false,
  platform: "node",
  format: "esm",
  bundle: true,
});
const { pageForPath, watchPageIntent, shareImport } = await import(
  "data:text/javascript;base64," +
    Buffer.from(outputFiles[0].contents).toString("base64")
);
const user = {
  is_active: true,
  page_access: ["hr_preview", "estimates", "price_book", "payments", "hr"],
  employee_sections: ["overview","leave","tasks","documents","onboarding","profile"],employee_pilot_enabled: true,
  hr_preview_sections: ["employees"],
  sales_control_enabled: false,
};
assert.equal(pageForPath("/hr-preview/employees", user), "HRPreview");
assert.equal(pageForPath("/hr-design/employees", user), "HRPreview");
assert.equal(pageForPath("/hr-preview/leave", user), undefined);
assert.equal(
  pageForPath("/hr-preview/employees", { ...user, is_active: false }),
  undefined,
);
assert.equal(pageForPath("/employee-pilot/tasks", user), "EmployeePilot");
assert.equal(
  pageForPath("/employee-pilot/overview", {
    ...user,
    employee_pilot_enabled: false,
  }),
  undefined,
);
assert.equal(pageForPath("/sales-control", user), undefined);
assert.equal(
  pageForPath("/sales-control", { ...user, sales_control_enabled: true }),
  "SalesControl",
);
assert.equal(pageForPath("/estimates/fixture", user), "Builder");
assert.equal(pageForPath("/hr/staff", user), "Staff");
assert.equal(pageForPath("/payments", user), "Payments");
assert.equal(pageForPath("/users", user), undefined);
assert.equal(pageForPath("/", user), undefined);
let loads = 0;
const load = shareImport(async () => {
  loads++;
  if (loads === 1) throw new Error("offline");
  return "ready";
});
const first = load();
assert.equal(load(), first);
await assert.rejects(first, /offline/);
assert.equal(await load(), "ready");
assert.equal(await load(), "ready");
assert.equal(loads, 2);

const { window } = new JSDOM(
  `
  <button id="hr" aria-controls="hr2-navigation"><span id="label">HR</span></button>
  <button id="employee" aria-controls="employee-navigation">Employee</button>
  <a id="staff" href="/hr/staff">Staff</a>
  <a id="restricted" href="/hr-preview/leave">Leave</a>
  <a id="external" href="https://outside.invalid/price-book">External</a>
  <a id="download" href="/price-book" download>Download</a>
  <a id="price" href="/price-book?search=test">Price</a>
`,
  { url: "https://test.invalid/", pretendToBeVisual: true },
);
for (const key of [
  "window",
  "document",
  "navigator",
  "Element",
  "Node",
  "location",
  "HTMLAnchorElement",
]) {
  Object.defineProperty(globalThis, key, {
    value: window[key],
    configurable: true,
  });
}
const schedule = new Map();
let next = 0;
window.setTimeout = (fn) => {
  schedule.set(++next, fn);
  return next;
};
window.clearTimeout = (id) => {
  schedule.delete(id);
};
const run = () => {
  for (const callback of schedule.values()) callback();
  schedule.clear();
};
const event = (id, type = "pointerover", related = null) =>
  document.getElementById(id).dispatchEvent(
    new window.MouseEvent(type, {
      bubbles: true,
      relatedTarget: related && document.getElementById(related),
    }),
  );
const warmed = [];
const stop = watchPageIntent(user, (name) => warmed.push(name));
event("restricted", "focusin");
event("external", "pointerdown");
event("download", "focusin");
event("staff");
event("staff", "pointerout");
run();
assert.deepEqual(warmed, []);
event("hr");
event("hr", "pointerout", "label");
event("label");
run();
event("employee", "focusin");
event("price", "pointerdown");
assert.deepEqual(warmed, ["HRPreview", "EmployeePilot", "PriceBook"]);
warmed.length = 0;
navigator.connection = { saveData: true };
event("staff", "pointerdown");
navigator.connection = { effectiveType: "2g" };
event("label", "focusin");
navigator.connection = {};
event("staff");
stop();
event("employee", "focusin");
run();
assert.deepEqual(warmed, []);
window.history.replaceState(null, "", "/hr-design/employees");
watchPageIntent(user, (name) => warmed.push(name))();
assert.deepEqual(warmed, ["HRPreview"]);
window.history.replaceState(null, "", "/hr-design/leave");
watchPageIntent(user, (name) => warmed.push(name))();
assert.deepEqual(warmed, ["HRPreview"]);
window.close();
console.log(
  "Page intent: access checks, grouped menus, hover cancellation, focus, offline retry, save-data and cleanup passed.",
);
