/** Shared popup behaviour in isolation. No pages, accounts or network access. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { window } = new JSDOM(
  '<main></main><button id="outside">Other</button>',
  {
    url: "http://localhost/",
  },
);
for (const key of [
  "window",
  "document",
  "Node",
  "HTMLElement",
  "Event",
  "KeyboardEvent",
  "MouseEvent",
  "innerWidth",
  "innerHeight",
])
  globalThis[key] = window[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const matches = HTMLElement.prototype.matches;
HTMLElement.prototype.matches = function (selector) {
  return selector === ":popover-open"
    ? !!this.dataset.shown
    : matches.call(this, selector);
};
HTMLElement.prototype.showPopover = function () {
  this.dataset.shown = "1";
};
HTMLElement.prototype.hidePopover = function () {
  delete this.dataset.shown;
};
await mkdir(".local", { recursive: true });
const dir = await mkdtemp(resolve(".local/popups-"));
try {
  const bundle = await build({
    stdin: {
      contents: `
        import { PopupDetails } from './Popup';
        import Select from './Select';
        import MultiChoice from './MultiChoice';
        import ActionMenu from './ActionMenu';
        import NewEstimateButton from './NewEstimateButton';
        import DatePicker from './sales/DatePicker';
        import CategoryIconPicker from './pricebook/CategoryIconPicker';
        import { categoryIconIds } from '../lib/category-icons';
        export { act } from 'react';
        export { createRoot } from 'react-dom/client';
        export const ui = (choose) => <>
          <PopupDetails className="filters">
            <summary>Filters</summary>
            <Select aria-label="Author"><option value="1">A</option><option value="2">B</option></Select>
          </PopupDetails>
          <MultiChoice label="Partners" options={["A", "B"]} value={[]} onChange={choose} />
          <ActionMenu label="Actions" actions={[{label:"Open",onSelect:()=>choose("action")}]} />
          <NewEstimateButton onSelect={choose} />
          <DatePicker value="" onChange={choose} label="Date"/>
          <CategoryIconPicker value={categoryIconIds[0]} onChange={choose}/>
        </>;
      `,
      resolveDir: resolve("apps/frontend/src/components"),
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
        name: "test-language",
        setup(builder) {
          builder.onLoad({ filter: /\/lib\/i18n.tsx$/ }, () => ({
            contents: "export const useI18n=()=>({language:'en',t:s=>s});",
            loader: "tsx",
          }));
        },
      },
    ],
  });
  const file = resolve(dir, "bundle.mjs");
  await writeFile(file, bundle.outputFiles[0].contents);
  const { ui, act, createRoot } = await import(pathToFileURL(file).href);
  const root = createRoot(document.querySelector("main"));
  const selected = [];
  await act(async () => root.render(ui((value) => selected.push(value))));
  const el = (s) => document.querySelector(s);
  const click = async (node) => act(async () => node.click());
  const escape = async (node) =>
    act(async () =>
      node.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
  const outside = el("#outside");
  let outsideClicks = 0;
  outside.addEventListener("click", (e) => {
    e.stopPropagation();
    outsideClicks++;
  });
  outside.addEventListener("pointerdown", (e) => e.stopPropagation());
  const fields = el(".filters");
  const child = el('[role="combobox"]');
  await click(el("summary"));
  await click(child);
  await escape(child);
  assert.equal(child.getAttribute("aria-expanded"), "false");
  assert.ok(fields.open, "The first Escape only closes the nested choice");
  await escape(child);
  assert.equal(fields.open, false);
  assert.equal(document.activeElement, el("summary"));
  await click(el("summary"));
  await click(child);
  await escape(document);
  assert.equal(child.getAttribute("aria-expanded"), "false");
  assert.ok(fields.open, "Unfocused Escape also dismisses only the inner list");
  await click(child);
  await click(document.body);
  assert.equal(child.getAttribute("aria-expanded"), "false");
  assert.equal(fields.open, false, "Outside click closes the entire stack");
  for (const selector of [
    ".action-menu-trigger",
    ".payment-multi .choice-trigger",
    ".new-estimate-menu > button",
    ".sales-date-trigger",
    ".category-icon-trigger",
  ]) {
    const trigger = el(selector);
    const check = (open) =>
      assert.equal(
        trigger.getAttribute("aria-expanded"),
        String(open),
        selector,
      );
    await click(trigger);
    check(true);
    await click(trigger);
    check(false);
    await click(trigger);
    await act(async () =>
      outside.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })),
    );
    check(false);
    await click(trigger);
    await click(outside);
    check(false);
    await click(trigger);
    await escape(trigger);
    check(false);
    assert.equal(document.activeElement, trigger);
  }
  assert.equal(
    outsideClicks,
    5,
    "The same outside click also performs the new action",
  );
  const multi = el(".payment-multi .choice-trigger");
  await click(multi);
  await click(el(".payment-multi-options input"));
  assert.equal(multi.getAttribute("aria-expanded"), "true");
  await click(el(".action-menu-trigger"));
  assert.equal(multi.getAttribute("aria-expanded"), "false");
  await click(el(".action-popover button"));
  assert.deepEqual(selected, [["A"], "action"]);
  await act(async () => root.unmount());
  console.log(
    "Popup dismissal passed: nested filters, listbox, payments, actions, new estimate, dates, category picker, outside click/press, repeat, Escape and focus.",
  );
} finally {
  window.close();
  await rm(dir, { recursive: true, force: true });
}
