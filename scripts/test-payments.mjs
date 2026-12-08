import assert from "node:assert/strict";
import { build } from "esbuild";
const result = await build({
  entryPoints: ["apps/frontend/src/lib/payments.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const {
  emptyPaymentFilters,
  filterPayments,
  sortPayments,
  invalidPaymentFilters,
} = await import(
  "data:text/javascript;base64," +
    Buffer.from(result.outputFiles[0].text).toString("base64")
);
const row = (
  source_row,
  date_iso,
  amount_value,
  what_for,
  sales_first = "A",
  partners = "",
) => ({ source_row, date_iso, amount_value, what_for, sales_first, partners });
const rows = [
  row(2, "2026-01-01", 0, "10% payment"),
  row(3, "2026-11-30", 200, "60% payment"),
  row(4, "2026-12-01", 100, "10% payment", "B", "X"),
  row(5, null, null, "Progress payment"),
];
const ids = (f) => filterPayments(rows, f).map((r) => r.source_row);
const f = emptyPaymentFilters();
assert.deepEqual(ids(f), [2, 3, 4, 5]);
f.values.what_for = ["10% payment", "60% payment"];
assert.deepEqual(ids(f), [2, 3, 4]);
f.values.sales_first = ["A"];
assert.deepEqual(ids(f), [2, 3]);
f.values.partners = [""];
assert.deepEqual(ids(f), [2, 3]);
f.from = "2026-01-01";
f.to = "2026-11-30";
assert.deepEqual(ids(f), [2, 3]);
f.min = "0";
f.max = "0";
assert.deepEqual(ids(f), [2]);
f.min = "300";
assert.equal(invalidPaymentFilters(f), "amounts");
f.from = "2027-01-01";
assert.equal(invalidPaymentFilters(f), "dates");
assert.deepEqual(
  sortPayments(rows, "amount", "asc").map((r) => r.source_row),
  [2, 4, 3, 5],
);
assert.deepEqual(
  sortPayments(rows, "date", "desc").map((r) => r.source_row),
  [4, 3, 2, 5],
);
assert.deepEqual(
  rows.map((r) => r.source_row),
  [2, 3, 4, 5],
);
const fresh = emptyPaymentFilters();
fresh.values.what_for = ["60% payment"];
assert.deepEqual(
  filterPayments([...rows, row(6, "2026-11-15", 50, "60% payment")], fresh).map(
    (r) => r.source_row,
  ),
  [3, 6],
);
console.log(
  "Payments filter, boundaries, sorting and refresh assertions passed.",
);
