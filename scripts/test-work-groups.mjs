/** Verify the real toggle, independent pending state and account capability. */
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' });
for (const key of ['window', 'document', 'HTMLElement', 'Event', 'MouseEvent', 'Node', 'localStorage'])
  globalThis[key] = dom.window[key];
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
localStorage.setItem('wallpanels.ui-language', 'ru');
const dir = await mkdtemp(resolve('.local/work-groups-test-'));
try {
  const bundle = await build({
    stdin: { contents: `export{default as Options}from'./apps/frontend/src/components/PresentationOptions';export{LanguageProvider}from'./apps/frontend/src/lib/i18n';export{act,createElement}from'react';export{createRoot}from'react-dom/client';`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, packages: 'external', format: 'esm', platform: 'node', jsx: 'automatic', write: false,
    define: { 'import.meta.env.VITE_API_ORIGIN': '""' },
  });
  await writeFile(resolve(dir, 'app.mjs'), bundle.outputFiles[0].contents);
  const { Options, LanguageProvider, act, createElement: h, createRoot } = await import(pathToFileURL(resolve(dir, 'app.mjs')));
  const root = createRoot(document.getElementById('root'));
  let enabled = false, pending = false, allowed = false, changes = 0;
  const render = () => root.render(h(LanguageProvider, null, h(Options, {
    value: { show_prices: true, show_grand_total: true, show_calculations: true },
    disabled: true, // A manual total locks pricing controls, but not groups.
    onChange: () => assert.fail('Group toggle must not write pricing options'),
    workGroups: allowed ? { enabled, disabled: pending, onChange: () => { changes++; } } : undefined,
  })));
  const button = () => document.querySelector('.presentation-work-groups');
  await act(async () => render()); assert.equal(button(), null);
  allowed = true; await act(async () => render());
  assert.equal(button().textContent, 'Группы работ');
  assert.equal(button().getAttribute('aria-label'), 'Показывать группы работ в PDF');
  assert.equal(button().getAttribute('aria-pressed'), 'false');
  assert.equal(button().disabled, false);
  await act(async () => button().click()); assert.equal(changes, 1);
  // Failed saves leave the accepted state unchanged.
  await act(async () => render()); assert.equal(button().getAttribute('aria-pressed'), 'false');
  pending = true; await act(async () => render());
  await act(async () => button().click()); assert.equal(changes, 1);
  pending = false; enabled = true; await act(async () => render());
  assert.equal(button().getAttribute('aria-pressed'), 'true');
  allowed = false; await act(async () => render()); assert.equal(button(), null);
  await act(async () => root.unmount());
  console.log('PASS work groups: capability, translation, pressed state, pending lock, saved state and independent pricing controls.');
} finally { await rm(dir, { recursive: true, force: true }); }
