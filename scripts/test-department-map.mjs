/** Synthetic employees only. Exercise the real React Flow nodes with a desktop viewport. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const dom = new JSDOM('<div id="root"></div>', {
  url: "http://localhost",
  pretendToBeVisual: true,
});
const win = dom.window;
class ResizeObserver {
  constructor(callback) {
    this.callback = callback;
  }
  observe(target) {
    queueMicrotask(() =>
      this.callback([{ target, contentRect: target.getBoundingClientRect() }]),
    );
  }
  unobserve() {}
  disconnect() {}
}
win.ResizeObserver = ResizeObserver;
win.DOMMatrixReadOnly = class {
  m22 = 1;
};
Object.assign(globalThis, {
  window: win,
  document: win.document,
  ResizeObserver,
  HTMLElement: win.HTMLElement,
  SVGElement: win.SVGElement,
  Element: win.Element,
  getComputedStyle: win.getComputedStyle,
  requestAnimationFrame: win.requestAnimationFrame,
  cancelAnimationFrame: win.cancelAnimationFrame,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  value: win.navigator,
  configurable: true,
});
for (const key of ["Width", "Height"]) {
  for (const kind of ["offset", "client"]) {
    Object.defineProperty(HTMLElement.prototype, kind + key, {
      get() {
        const v = this.style[key.toLowerCase()];
        return v.endsWith("px") ? parseFloat(v) : key === "Width" ? 1000 : 640;
      },
    });
  }
}
const dir = await mkdtemp(resolve(".local-map-"));
try {
  const bundle = await build({
    stdin: {
      contents: `
 export {default} from "./components/DepartmentMap";
 export * from "./lib/departmentMap";
 `,
      resolveDir: resolve("apps/frontend/src"),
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
        name: "offline",
        setup(b) {
          b.onLoad({ filter: /\/EmployeeAvatar.tsx$/ }, () => ({
            contents: "export default function Avatar(){return null}",
          }));
        },
      },
    ],
  });
  const path = resolve(dir, "map.mjs");
  await writeFile(path, bundle.outputFiles[0].contents);
  const {
    default: MapView,
    departments,
    branchLayout,
    mapMetrics,
    mapPageSize,
    mapPlace,
    departmentPlaces,
  } = await import(pathToFileURL(path));
  const { createElement: h, act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const people = Array.from({ length: 123 }, (_, i) => ({
    name: "Person " + i,
    department: i < 38 ? "Studio" : "Team " + (i % 6),
    status: i % 2 ? "Paused" : "Active",
    location: ["UA", "Europe", "USA", "Poland", "Türkiye", "Another"][i % 6],
    source_row: i + 2,
  }));
  const groups = departments(people);
  assert.equal(groups.length, 7);
  assert.equal(groups[0].members.length, 38);
  assert.deepEqual(
    departments([
      { department: "Design  " },
      { department: "design" },
      { department: "" },
    ]).map((g) => g.members.length),
    [2, 1],
  );
  assert.equal(mapPlace({ location: "Another" }), null);
  assert.equal(mapPlace({ location: "Europe" }).code, undefined);
  assert.equal(
    mapPlace({ location: "UA", city: "Київ" }).label,
    "Украина, Київ",
  );
  assert.equal(mapPlace({ location: "USA, Miami" }).label, "США, Miami");
  assert.equal(mapPlace({ city: "Paris" }).code, undefined);
  assert.deepEqual(
    departmentPlaces([
      { location: "Ukraine" },
      { location: "UA" },
      { location: "Türkiye" },
    ]).map((item) => item.count),
    [2, 1],
  );
  for (const compact of [true, false]) {
    const { hub, leaf, gap } = mapMetrics(compact);
    assert(2 * (leaf.width + gap) + hub.width + 32 <= (compact ? 704 : 1000));
    for (let n = 1; n <= mapPageSize; n++) {
      const slots = branchLayout(n, compact);
      for (const a of slots) {
        assert(a.position.x + leaf.width < 0 || a.position.x > hub.width);
        for (const b of slots)
          if (a !== b && a.side === b.side)
            assert(Math.abs(a.position.y - b.position.y) > leaf.height);
      }
    }
  }
  const root = createRoot(document.getElementById("root"));
  let selection = null;
  const show = async (rows) =>
    act(async () => {
      root.render(
        h(MapView, {
          rows,
          onSelect: (row) => {
            selection = row;
          },
        }),
      );
    });
  const find = (selector) => document.querySelector(selector);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const click = (el) => act(async () => el.click());
  await show(people);
  assert.equal(all(".dm-leaf").length, 7);
  assert.match(find(".dm-hub").textContent, /123 сотрудника/);
  assert.equal(all(".react-flow__edge").length, 7);
  await act(async () => find(".dm-leaf").focus());
  assert.equal(all(".dm-trace").length, 1);
  const pct = find("output").textContent;
  await click(find('[aria-label="Увеличить"]'));
  assert.notEqual(find("output").textContent, pct);
  await click(find('[aria-label="Вместить карту"]'));
  await click(find(".dm-leaf"));
  assert.equal(all(".dm-person").length, mapPageSize);
  assert.match(find(".dm-hub").textContent, /Studio/);
  assert.equal(all(".dm-flag").length, 5);
  await click(find('[aria-label="Следующая страница"]'));
  assert.equal(all(".react-flow__edge").length, 8);
  await click(find(".dm-leaf"));
  assert.equal(selection, people[8]);
  await click(all("button").find((b) => b.textContent === "Все отделы"));
  assert.equal(all(".dm-team-name").length, 7);
  await show([people[53]]);
  assert.equal(all(".dm-person").length, 1);
  await click(find(".dm-leaf"));
  assert.equal(selection, people[53]);
  await show([]);
  assert(!find(".dm-canvas"));
  await act(async () => {
    root.unmount();
  });
  console.log(
    "Department map: 123 employees, flags, geometry, live graph, drill-down, paging and filter changes passed.",
  );
} finally {
  dom.window.close();
  await rm(dir, { recursive: true, force: true });
}
