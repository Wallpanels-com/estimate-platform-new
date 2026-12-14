/** Synthetic contacts only. Verify authenticated batching, row changes and initials. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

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
const dir = await mkdtemp(resolve(".local-avatars-"));
try {
  const bundle = await build({
    entryPoints: ["apps/frontend/src/components/EmployeeAvatar.tsx"],
    bundle: true,
    packages: "external",
    format: "esm",
    platform: "node",
    jsx: "automatic",
    write: false,
    loader: { ".css": "empty" },
    plugins: [
      {
        name: "local",
        setup(builder) {
          builder.onLoad({ filter: /\/lib\/auth.tsx$/ }, () => ({
            contents: "export const useAuth=()=>({user:globalThis.owner});",
          }));
          builder.onLoad({ filter: /\/lib\/api.ts$/ }, () => ({
            contents:
              "export const request=(path)=>globalThis.loadBatch(path);",
          }));
        },
      },
    ],
  });
  const path = resolve(dir, "avatars.mjs");
  await writeFile(path, bundle.outputFiles[0].contents);
  const {
    default: Avatar,
    EmployeeContact,
    telegramLabel,
    telegramHandle,
  } = await import(pathToFileURL(path));
  const { createElement: h, Fragment, act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } =
    await import("@tanstack/react-query");

  const root = createRoot(document.getElementById("root"));
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity } },
  });
  const paths = [];
  globalThis.owner = { id: "owner", hr_design_enabled: true };
  globalThis.loadBatch = async (path) => {
    paths.push(path);
    const photos = {};
    const rows = path.split("=")[1].split(",");
    for (const n of rows) {
      if (n === "5") continue;
      photos[n] = {
        handle: n === "4" ? "different_person" : "person_" + n,
        image: "data:image/jpeg;base64,AAAA",
      };
    }
    return photos;
  };
  assert.equal(telegramLabel("+123"), "Телефон");
  assert.equal(telegramLabel("@Sample"), "Telegram");
  assert.equal(telegramLabel("+123\n@Sample"), "Контакт");
  for (const bad of [
    "employee@company.com",
    "@bad/name",
    "@first / @second",
    "@12345",
    "https://example.test",
  ])
    assert.equal(telegramHandle(bad), undefined);
  const rows = Array.from({ length: 12 }, (_, i) => ({
    source_row: i + 2,
    source_tab: "Main",
    name: "Test Employee",
    phone: "@Person_" + (i + 2),
  }));
  rows[0].phone = "+123\n@Person_2";
  rows[10].phone = "name@address.test";
  rows[11].source_tab = "Candidates";
  const render = () =>
    act(async () => {
      root.render(
        h(
          QueryClientProvider,
          { client },
          h(
            Fragment,
            null,
            ...rows.map((row) => h(Avatar, { row, key: row.source_row })),
            h(EmployeeContact, { value: rows[0].phone }),
          ),
        ),
      );
    });
  await render();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
  assert.deepEqual(paths, [
    "/hr-avatars?rows=2,3,4,5,6,7,8,9",
    "/hr-avatars?rows=10,11",
  ]);
  assert.equal(document.querySelectorAll("img").length, 8);
  assert.equal(
    document.querySelectorAll(".employee-avatar")[2].textContent,
    "TE",
  );
  assert.equal(
    document.querySelectorAll(".employee-avatar")[3].textContent,
    "TE",
  );
  assert.equal(document.querySelector("a").href, "https://t.me/Person_2");
  assert.equal(
    document.querySelector(".employee-contact").textContent,
    "+123@Person_2",
  );
  await act(async () =>
    document.querySelector("img").dispatchEvent(new dom.window.Event("error")),
  );
  assert.equal(document.querySelectorAll("img").length, 7);
  globalThis.owner.hr_design_enabled = false;
  await render();
  assert.equal(document.querySelectorAll("img").length, 0);
  globalThis.owner = { id: "another", hr_design_enabled: false };
  await render();
  assert.equal(paths.length, 2);
  await act(async () => root.unmount());
  client.clear();
  console.log(
    "HR avatars: private batches, mixed contacts, mismatched rows, broken images and revoked grants — PASS",
  );
} finally {
  await rm(dir, { recursive: true, force: true });
  dom.window.close();
}
