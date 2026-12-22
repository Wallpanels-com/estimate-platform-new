import assert from "node:assert/strict";
import { build } from "esbuild";
const bundle = await build({
  entryPoints: ["apps/frontend/src/lib/interviewLink.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const { interviewLink, practicePreviewLink } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const origin = "https://estimate-platform-production.up.railway.app";
const fragment = "iSyntheticKeyForQaOnly0";
const short = interviewLink(fragment, origin);
assert.equal(short, "https://wpvi.up.railway.app/i#" + fragment);
assert.equal(
  interviewLink(fragment, "http://localhost:5173"),
  "http://localhost:5173/i#" + fragment,
);
const demo = practicePreviewLink(origin);
assert.equal(demo, "https://wpvi.up.railway.app/#demo");
assert(short.length < origin.length + fragment.length);
if (process.env.QA_REDIRECT === "1") {
  const { chromium } = await import(
    process.env.PLAYWRIGHT_MODULE || "playwright"
  );
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const page = await browser.newPage({
      serviceWorkers: "block",
      javaScriptEnabled: false,
    });
    const requests = [];
    page.on("request", (r) => requests.push(r.url()));
    const res = await page.goto(short, { timeout: 30000, waitUntil: "commit" });
    assert.equal(res.status(), 200);
    assert.equal(page.url(), origin + "/i#" + fragment);
    assert(requests.every((url) => !url.includes(fragment)));
    assert.equal(res.request().redirectedFrom().url(), short.split("#")[0]);
    const destination = await page.goto(demo, { waitUntil: "commit" });
    assert.equal(destination.status(), 200);
    assert.equal(page.url(), origin + "/i#demo");
    assert(requests.every((url) => !url.includes("#demo")));
    console.log("Short link and private browser fragment OK");
  } finally {
    await browser.close();
  }
}
