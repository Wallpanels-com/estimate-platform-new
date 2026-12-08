export const paymentColumns = [
  ["date", "Date"],
  ["project_id", "ID"],
  ["client", "Client"],
  ["amount", "Sum"],
  ["what_for", "What for"],
  ["sales_first", "1st Line Sales"],
  ["sales_second", "2nd Line Sales"],
  ["partners", "Partners"],
  ["paid", "50-70-100% paid"],
  ["new_project", "New project?"],
] as const;
export type PaymentKey = (typeof paymentColumns)[number][0];
export type Payment = Record<PaymentKey, string> & {
  source_row: number;
  source_url: string;
  date_iso: string | null;
  amount_value: number | null;
};
export type PaymentsData = {
  rows: Payment[];
  source_url: string;
  checked_at: string;
  version: string;
  stale: boolean;
  refresh_seconds: number;
};
export const multipleKeys = [
  "client",
  "project_id",
  "what_for",
  "sales_first",
  "sales_second",
  "partners",
  "paid",
  "new_project",
] as const;
export type MultipleKey = (typeof multipleKeys)[number];
export type PaymentFilters = {
  from: string;
  to: string;
  min: string;
  max: string;
  values: Record<MultipleKey, string[]>;
};
export const emptyPaymentFilters = (): PaymentFilters => ({
  from: "",
  to: "",
  min: "",
  max: "",
  values: {
    client: [],
    project_id: [],
    what_for: [],
    sales_first: [],
    sales_second: [],
    partners: [],
    paid: [],
    new_project: [],
  },
});
export function invalidPaymentFilters(f: PaymentFilters) {
  if (f.from && f.to && f.from > f.to) return "dates";
  if ([f.min, f.max].some((v) => v !== "" && !Number.isFinite(Number(v))))
    return "amounts";
  if (f.min !== "" && f.max !== "" && Number(f.min) > Number(f.max))
    return "amounts";
  return "";
}
export function filterPayments(rows: Payment[], f: PaymentFilters) {
  return rows.filter((r) => {
    if (f.from && (!r.date_iso || r.date_iso < f.from)) return false;
    if (f.to && (!r.date_iso || r.date_iso > f.to)) return false;
    if (
      f.min !== "" &&
      (r.amount_value == null || r.amount_value < Number(f.min))
    )
      return false;
    if (
      f.max !== "" &&
      (r.amount_value == null || r.amount_value > Number(f.max))
    )
      return false;
    return multipleKeys.every(
      (key) => !f.values[key].length || f.values[key].includes(r[key]),
    );
  });
}
export function sortPayments(
  rows: Payment[],
  key: PaymentKey,
  direction: "asc" | "desc",
) {
  const field = (r: Payment) =>
    key === "date" ? r.date_iso : key === "amount" ? r.amount_value : r[key];
  return [...rows].sort((a, b) => {
    const x = field(a),
      y = field(b);
    if (x == null || x === "")
      return y == null || y === "" ? a.source_row - b.source_row : 1;
    if (y == null || y === "") return -1;
    const cmp =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), undefined, { numeric: true });
    return (direction === "asc" ? cmp : -cmp) || a.source_row - b.source_row;
  });
}

export const paymentPageSizes = [20, 50, 100, 200] as const;
export function paginatePayments(
  rows: Payment[],
  page: number,
  requestedSize: number,
) {
  const size = paymentPageSizes.some((value) => value === requestedSize)
    ? requestedSize
    : 50;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(pages, Math.max(1, Math.floor(page) || 1));
  const start = (current - 1) * size;
  return {
    items: rows.slice(start, start + size),
    current,
    pages,
    start: rows.length ? start + 1 : 0,
    end: Math.min(start + size, rows.length),
  };
}

export function paymentPageLinks(
  current: number,
  total: number,
): (number | null)[] {
  if (total <= 9) return Array.from({ length: total }, (_, i) => i + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, 6, null, total];
  if (current >= total - 3)
    return [1, null, ...Array.from({ length: 6 }, (_, i) => total - 5 + i)];
  return [
    1,
    null,
    current - 2,
    current - 1,
    current,
    current + 1,
    current + 2,
    null,
    total,
  ];
}
