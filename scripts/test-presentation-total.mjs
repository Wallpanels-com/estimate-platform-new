/** Grouped money input: formatting never changes the underlying amount. */
import assert from "node:assert/strict";
import { build } from "esbuild";
const compiled = await build({
  entryPoints: ["apps/frontend/src/components/ManualPresentationTotal.tsx"],
  bundle: true, platform: "node", format: "esm", write: false,
  define: { "import.meta.env.VITE_API_ORIGIN": '""' },
});
const { formatPresentationTotal: format, parsePresentationTotal: parse } =
  await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
for (const [raw, shown, saved] of [
  ["43770.00", "43 770.00", "43770.00"],
  ["1000", "1 000", "1000.00"],
  ["1234567.89", "1 234 567.89", "1234567.89"],
  ["43 770,50", "43 770.50", "43770.50"],
  ["1\u00a0000.05", "1 000.05", "1000.05"],
  ["999999999.99", "999 999 999.99", "999999999.99"],
  ["0", "0", "0.00"],
]) {
  assert.equal(format(raw), shown);
  assert.equal(parse(shown), saved);
  assert.equal(format(shown), shown);
}
assert.equal(format("1000."), "1 000.");
assert.equal(format(""), "");
for (const invalid of ["", "-1", "1.001", "1e3", "NaN", "1000000000", "1,2,3", "USD 200"])
  assert.equal(parse(format(invalid)), null, invalid);
console.log("Presentation total formatting: thousands, decimals, typing intermediates, limits and invalid input passed.");
