import {
  emptyPaymentFilters,
  invalidPaymentFilters,
  multipleKeys,
  paymentColumns,
  paymentPageSizes,
  type PaymentFilters,
  type PaymentKey,
} from "./payments";

export type PaymentView = {
  version: 1;
  applied: PaymentFilters;
  draft: PaymentFilters;
  sort: { key: PaymentKey; direction: "asc" | "desc" };
  page: number;
  pageSize: number;
};
export const paymentViewKey = (userId: string) =>
  `wallpanels.payments.view.v1:${userId}`;
export const defaultPaymentView = (): PaymentView => ({
  version: 1,
  applied: emptyPaymentFilters(),
  draft: emptyPaymentFilters(),
  sort: { key: "date", direction: "desc" },
  page: 1,
  pageSize: 50,
});
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
function filters(value: unknown): PaymentFilters {
  const raw = object(value),
    next = emptyPaymentFilters();
  for (const key of ["from", "to"] as const) {
    const date = raw[key];
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const parsed = new Date(`${date}T00:00:00Z`);
      if (
        Number.isFinite(parsed.getTime()) &&
        parsed.toISOString().slice(0, 10) === date
      )
        next[key] = date;
    }
  }
  for (const key of ["min", "max"] as const) {
    const amount = raw[key];
    if (
      typeof amount === "string" &&
      amount.length <= 100 &&
      Number.isFinite(Number(amount))
    )
      next[key] = amount;
  }
  const values = object(raw.values);
  for (const key of multipleKeys) {
    if (Array.isArray(values[key]))
      next.values[key] = [
        ...new Set(
          (values[key] as unknown[])
            .slice(0, 20000)
            .filter(
              (v): v is string => typeof v === "string" && v.length <= 10000,
            ),
        ),
      ];
  }
  return next;
}
export function readPaymentView(
  userId: string,
  storage?: Pick<Storage, "getItem">,
): PaymentView {
  const fallback = defaultPaymentView();
  try {
    const saved = (storage ?? window.localStorage).getItem(
      paymentViewKey(userId),
    );
    if (!saved || saved.length > 2_000_000) return fallback;
    const raw = object(JSON.parse(saved));
    if (raw.version !== 1) return fallback;
    const applied = filters(raw.applied),
      sort = object(raw.sort);
    return {
      version: 1,
      applied: invalidPaymentFilters(applied) ? fallback.applied : applied,
      draft: filters(raw.draft ?? raw.applied),
      sort: {
        key: paymentColumns.some(([key]) => key === sort.key)
          ? (sort.key as PaymentKey)
          : fallback.sort.key,
        direction: sort.direction === "asc" ? "asc" : "desc",
      },
      page:
        typeof raw.page === "number" &&
        Number.isSafeInteger(raw.page) &&
        raw.page > 0
          ? Math.min(raw.page, 20000)
          : 1,
      pageSize: paymentPageSizes.some((size) => size === raw.pageSize)
        ? (raw.pageSize as number)
        : 50,
    };
  } catch {
    return fallback;
  }
}
export function savePaymentView(
  userId: string,
  view: PaymentView,
  storage?: Pick<Storage, "setItem">,
) {
  try {
    (storage ?? window.localStorage).setItem(
      paymentViewKey(userId),
      JSON.stringify(view),
    );
    return true;
  } catch {
    // Storage may be blocked or full. The table must remain usable.
    return false;
  }
}
