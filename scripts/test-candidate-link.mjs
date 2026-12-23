/** Exercise the clipboard and guest reader without publishing a real CV. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const dom = new JSDOM('<div id="root"></div>', {
  url: "https://example.test/candidate-view",
});
for (const name of [
  "window",
  "document",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "Event",
  "MouseEvent",
  "Node",
  "FormData",
  "localStorage",
])
  globalThis[name] = dom.window[name];
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const tmp = await mkdtemp(resolve(".candidate-test-"));
try {
  const result = await build({
    stdin: {
      contents: `
 export {default as CandidateLink} from "./apps/frontend/src/components/CandidateLink";
 export {default as CandidateView} from "./apps/frontend/src/pages/CandidateView";
 export {LanguageProvider} from "./apps/frontend/src/lib/i18n";
 export {NoticeProvider} from "./apps/frontend/src/components/ui";
 export {MemoryRouter} from "react-router-dom";
 export {QueryClient,QueryClientProvider} from "@tanstack/react-query";
 export {createElement,act} from "react";
 export {createRoot} from "react-dom/client";`,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    jsx: "automatic",
    write: false,
    loader: { ".css": "empty" },
    define: { "import.meta.env.VITE_API_ORIGIN": '""' },
  });
  await writeFile(resolve(tmp, "test.mjs"), result.outputFiles[0].contents);
  const {
    CandidateLink,
    CandidateView,
    LanguageProvider,
    NoticeProvider,
    MemoryRouter,
    QueryClient,
    QueryClientProvider,
    createElement: h,
    act,
    createRoot,
  } = await import(pathToFileURL(resolve(tmp, "test.mjs")));
  const key = "a".repeat(96),
    expires = new Date(Date.now() + 60000).toISOString();
  let copied = "",
    reads = 0;
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: async (value) => {
        copied = value;
      },
    },
  });
  globalThis.fetch = async (url, options) => {
    if (url === "/api/v1/hr/candidates/test/link")
      return Response.json(
        options.method === "POST" ? { key, expires } : { expires: null },
      );
    if (url === "/api/v1/candidate-view/resume") {
      assert.equal(options.credentials, "omit");
      assert.equal(options.headers["X-Candidate-Link"], key);
      return new Response("Original CV", {
        headers: { "Content-Type": "text/plain" },
      });
    }
    assert.equal(url, "/api/v1/candidate-view");
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers["X-Candidate-Link"], key);
    assert.ok(!options.headers.Authorization);
    reads++;
    return Response.json({
      name: "Test Candidate",
      vacancy: "SMM",
      text: "Original CV",
      filename: "CV.txt",
      phone: "+380000000001",
      profile: { skills: "Figma" },
      expires,
      review: {
        summary: "Test summary",
        strengths: [],
        gaps: [],
        experience: "Example",
      },
    });
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const root = createRoot(document.getElementById("root"));
  async function show(component) {
    await act(async () =>
      root.render(
        h(
          LanguageProvider,
          null,
          h(
            QueryClientProvider,
            { client },
            h(NoticeProvider, null, component),
          ),
        ),
      ),
    );
    await act(async () => new Promise((r) => setTimeout(r, 40)));
  }
  await show(h(CandidateLink, { id: "test" }));
  await act(async () =>
    document.querySelector('button[aria-label^="Скопировать"]').click(),
  );
  assert.equal(copied, "https://example.test/candidate-view#" + key);
  await act(async () => new Promise((r) => setTimeout(r, 40)));
  assert.ok(document.querySelector('button[aria-label="Отозвать ссылку"]'));
  await show(
    h(
      MemoryRouter,
      { initialEntries: ["/candidate-view#" + key] },
      h(CandidateView),
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 40)));
  assert.equal(reads, 1);
  assert.doesNotMatch(document.body.textContent, /Скачать|Download/);
  assert.equal(
    document.querySelector(".candidate-view img, .language-switch, [download]"),
    null,
  );
  for (const text of [
    "Test Candidate",
    "Original CV",
    "Test summary",
    "Figma",
    "+380000000001",
  ])
    assert.ok(document.body.textContent.includes(text), text);
  await act(async () => root.unmount());
  client.clear();
  console.log("Candidate link copy and anonymous review UI passed.");
} finally {
  await rm(tmp, { recursive: true, force: true });
  dom.window.close();
}
