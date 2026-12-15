/** Owner-only navigation boundary; synthetic identity, no backend or HR data. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const dom = new JSDOM('<div id="root"></div>', {
  url: "http://localhost:5190",
});
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "Node",
  "Event",
  "MouseEvent",
  "KeyboardEvent",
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
globalThis.employeeNavUser = { id: "owner", employee_sections: ["overview","leave","tasks","documents","onboarding","profile"],employee_pilot_enabled: true };
await mkdir(resolve(".local"), { recursive: true });
const dir = await mkdtemp(resolve(".local/employee-navigation-"));
let root;
try {
  const bundle = await build({
    stdin: {
      contents: `export {default as Navigation,EmployeeGate,EmployeeLanding,EMPLOYEE_PAGES} from './apps/frontend/src/components/EmployeeNavigation'; export {createElement,act} from 'react'; export {createRoot} from 'react-dom/client'; export {MemoryRouter,Routes,Route} from 'react-router-dom';`,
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
    plugins: [
      {
        name: "synthetic-context",
        setup(builder) {
          builder.onLoad({ filter: /\/lib\/auth.tsx$/ }, () => ({
            contents:
              "export const useAuth=()=>({user:globalThis.employeeNavUser});",
            loader: "tsx",
          }));
          builder.onLoad({ filter: /\/lib\/i18n.tsx$/ }, () => ({
            contents: "export const useI18n=()=>({language:'ru'});",
            loader: "tsx",
          }));
          builder.onLoad({ filter: /\/lib\/portal.ts$/ }, () => ({
            contents: "export const isEmbedded=false;",
            loader: "ts",
          }));
        },
      },
    ],
  });
  const file = resolve(dir, "bundle.mjs");
  await writeFile(file, bundle.outputFiles[0].contents);
  const {
    Navigation,
    EmployeeGate,
    EmployeeLanding,
    EMPLOYEE_PAGES,
    createElement: h,
    act,
    createRoot,
    MemoryRouter,
    Routes,
    Route,
  } = await import(pathToFileURL(file).href);
  root = createRoot(document.getElementById("root"));
  const render = async (child, path = "/employee-pilot/overview") => {
    await act(async () =>
      root.render(
        h(MemoryRouter, { key: Math.random(), initialEntries: [path] }, child),
      ),
    );
  };
  const click = async (target) => {
    await act(async () =>
      target.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
  };
  await render(h(Navigation));
  assert.equal(
    document.querySelector(".employee-nav-trigger").textContent,
    "Личный кабинет",
  );
  assert.deepEqual(
    [...document.querySelectorAll("#employee-navigation a")].map(
      (a) => new URL(a.href).pathname,
    ),
    EMPLOYEE_PAGES.map((page) => `/employee-pilot/${page.section}`),
  );
  assert.equal(document.querySelectorAll("#employee-navigation a").length, 6);
  await render(h(Navigation, { collapsed: true }));
  assert.equal(document.querySelector("#employee-navigation"), null);
  await click(document.querySelector(".employee-nav-trigger"));
  assert.equal(document.querySelectorAll("#employee-navigation a").length, 6);
  await act(async () =>
    document
      .querySelector(".employee-nav-trigger")
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
  );
  assert.equal(document.querySelector("#employee-navigation"), null);
  assert.equal(
    document.activeElement,
    document.querySelector(".employee-nav-trigger"),
  );
  const fullUser = globalThis.employeeNavUser;
  globalThis.employeeNavUser = {id:"partial", employee_pilot_enabled:true, employee_sections:["tasks"],page_access:["employee_pilot","employee_pilot_tasks"]};
  await render(h(Navigation));
  assert.deepEqual([...document.querySelectorAll("#employee-navigation a")].map(a=>new URL(a.href).pathname),["/employee-pilot/tasks"]);
  await render(h(Routes,null,
    h(Route,{path:"/employee-pilot/overview",element:h(EmployeeGate,{section:"overview"},h("p",null,"forbidden"))}),
    h(Route,{path:"/employee-pilot",element:h(EmployeeLanding)}),
    h(Route,{path:"/employee-pilot/tasks",element:h("p",null,"tasks-only")})
  ));
  assert.equal(document.body.textContent,"tasks-only");
  globalThis.employeeNavUser=fullUser;
  const gated = h(
    Routes,
    null,
    h(Route, {
      path: "/employee-pilot/overview",
      element: h(EmployeeGate, null, h("p", null, "Employee workspace")),
    }),
    h(Route, { path: "/", element: h("p", null, "Home") }),
  );
  await render(gated);
  assert.ok(document.body.textContent.includes("Employee workspace"));
  globalThis.employeeNavUser = {
    id: "admin",
    can_manage_access: true,
    hr_preview_sections: ["overview"],
    hr_design_enabled: true,
    page_access: ["estimates"],
  };
  await render(h(Navigation));
  assert.equal(
    document.querySelector(".employee-nav-group"),
    null,
    "Admin and HR grants cannot reveal employee pilot",
  );
  await render(gated);
  assert.ok(document.body.textContent.includes("Home"));
  assert.ok(!document.body.textContent.includes("Employee workspace"));
  globalThis.employeeNavUser = { id: "owner", employee_sections: ["overview","leave","tasks","documents","onboarding","profile"],employee_pilot_enabled: true };
  await render(
    h(
      Routes,
      null,
      h(Route, { path: "/employee-pilot", element: h(EmployeeLanding) }),
      h(Route, {
        path: "/employee-pilot/overview",
        element: h("p", null, "Overview destination"),
      }),
    ),
    "/employee-pilot",
  );
  assert.ok(document.body.textContent.includes("Overview destination"));
  console.log(
    "Employee navigation: six private routes, owner flag, admin/HR grant denial, landing, collapsed menu and Escape — PASS",
  );
  await act(async () => root.unmount());
} finally {
  await rm(dir, { recursive: true, force: true });
  dom.window.close();
}
