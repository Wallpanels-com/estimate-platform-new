import { pipelineLabel, type Text } from "./model";

export const metrics = [
  "leads",
  "qualified",
  "booked",
  "held",
  "design",
  "project",
] as const;
export type Metric = (typeof metrics)[number];
export type Deal = {
  id: string;
  name: string;
  stage: string;
  pipeline: string;
  owner: string;
  source: string | null;
  utm: string | null;
  campaign: string | null;
  content: string | null;
  budget: string | null;
  reason: string | null;
  events: (Metric | "lost")[];
  missing: string[];
  design: number | null;
  project: number | null;
  booked: number;
  held: number;
  pending: string[];
};
export type MarketingData = {
  rows: Deal[];
  people: Record<string, string>;
  location: string;
  pipelines: string[];
  ambiguous: number;
  calendars: boolean;
  fields: boolean;
  complete: boolean;
};
export const standard = ["PIPELINE", "Cheap Leads PIPELINE"];
export const dimensions = [
  "owner",
  "pipeline",
  "source",
  "utm",
  "campaign",
  "content",
] as const;
export type Dimension = (typeof dimensions)[number];
export type Filters = Record<Dimension, string[]>;
export const initialFilters: Filters = {
  owner: [],
  pipeline: standard,
  source: [],
  utm: [],
  campaign: [],
  content: [],
};
export const titles = (s: Text) => ({
  owner: s("Менеджеры", "Managers"),
  pipeline: s("Воронки", "Pipelines"),
  source: "Lead Source",
  utm: "UTM Source",
  campaign: "UTM Campaign",
  content: "UTM Content",
  leads: s("Новые сделки", "New deals"),
  qualified: s("Квалификация", "Qualified"),
  booked: s("Назначено встреч", "Meetings booked"),
  held: s("Встречи состоялись", "Meetings held"),
  design: s("Продано дизайнов", "Designs sold"),
  project: s("Продано проектов", "Projects sold"),
});
export const checkTitles = (s: Text) => ({
  source: s("Не указан Lead Source", "Missing Lead Source"),
  budget: s(
    "После квалификации нет Budget",
    "Missing Budget after qualification",
  ),
  design: s(
    "Дизайн продан без Design Budget",
    "Design sold without Design Budget",
  ),
  project: s(
    "Проект продан без Project Total Amount",
    "Project sold without Project Total Amount",
  ),
  meeting: s(
    "Встреча прошла, статус не указан",
    "Past meeting without an outcome",
  ),
});
export function display(data: MarketingData, k: Dimension, v: string, s: Text) {
  if (v === "—")
    return k === "source"
      ? s("Без источника", "No source")
      : k === "campaign"
        ? s("Без UTM-кампании", "No UTM campaign")
        : s("Не указано", "Not set");
  if (k === "pipeline") return pipelineLabel(v, s);
  if (k === "owner")
    return v === "unknown"
      ? s("Без менеджера", "Unassigned")
      : data.people[v] || "—";
  return v;
}
export function filterRows(rows: Deal[], filters: Filters) {
  return rows.filter((d) =>
    dimensions.every(
      (k) => !filters[k].length || filters[k].includes(d[k] || "—"),
    ),
  );
}
export const units = (d: Deal, k: Metric) =>
  k === "booked" || k === "held" ? d[k] : Number(d.events.includes(k));
export function totals(rows: Deal[]) {
  const counts = {
    leads: 0,
    qualified: 0,
    booked: 0,
    held: 0,
    design: 0,
    project: 0,
  };
  const amounts = { design: 0, project: 0 };
  const gaps = { design: 0, project: 0 };
  for (const d of rows) {
    for (const k of metrics) counts[k] += units(d, k);
    for (const k of ["design", "project"] as const) {
      if (!d.events.includes(k)) continue;
      if (d[k] != null) amounts[k] += d[k];
      else gaps[k]++;
    }
  }
  return { counts, amounts, gaps };
}
export function groups(rows: Deal[], by: (d: Deal) => string) {
  const grouped = new Map<string, Deal[]>();
  for (const d of rows) {
    const key = by(d);
    const group = grouped.get(key);
    if (group) group.push(d);
    else grouped.set(key, [d]);
  }
  return Array.from(grouped, ([label, items]) => ({ label, items })).sort(
    (a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label),
  );
}
export const money = (cents: number) =>
  (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 ? 2 : 0,
  });
export const hasEvent = (d: Deal) => metrics.some((k) => units(d, k));
export const lostLabel = (d: Deal, s: Text) =>
  d.reason === "?"
    ? s("Нет в справочнике", "Unknown reason ID")
    : d.reason || s("Не указано", "Not set");
export const budgetLabel = (d: Deal, s: Text) =>
  d.budget || s("Не указано", "Not set");

export type BreakdownMode = "both" | "source" | "campaign";
export type SortField = Metric | "designAmount" | "projectAmount" | "name";
export type Sort = { field: SortField; descending: boolean };
export const defaultSort: Sort = { field: "leads", descending: true };
export const defaultMode: BreakdownMode = "both";
export type Summary = ReturnType<typeof totals>;

export function groupKey(d: Deal, mode: BreakdownMode) {
  return JSON.stringify([
    mode === "campaign" ? null : d.source,
    mode === "source" ? null : d.campaign,
  ]);
}

export function breakdown(
  rows: Deal[],
  mode: BreakdownMode,
  sort: Sort,
  s: Text,
) {
  const parts = groups(rows.filter(hasEvent), (d) => groupKey(d, mode));
  return parts
    .map(({ label, items }) => {
      const source = items[0].source || s("Без источника", "No source");
      const campaign =
        items[0].campaign || s("Без UTM-кампании", "No UTM campaign");
      const name = mode === "campaign" ? campaign : source;
      const sub = mode === "both" ? campaign : "";
      return { key: label, items, name, sub, summary: totals(items) };
    })
    .sort((a, b) => {
      const { field, descending } = sort;
      const compareNames = () =>
        a.name.localeCompare(b.name) || a.sub.localeCompare(b.sub);
      if (field === "name") return compareNames() * (descending ? -1 : 1);
      const value = ({ amounts, counts }: Summary) =>
        field === "designAmount"
          ? amounts.design
          : field === "projectAmount"
            ? amounts.project
            : counts[field];
      const delta = value(a.summary) - value(b.summary);
      return (
        delta * (descending ? -1 : 1) ||
        b.items.length - a.items.length ||
        compareNames()
      );
    });
}
export type BreakdownRow = ReturnType<typeof breakdown>[number];
// Resolve the selection against the latest report, including after a refresh.
export type Selection = {
  opener: HTMLButtonElement;
  title: string;
  matches: (deal: Deal) => boolean;
  metric?: Metric | "pending";
  scope?: string[];
};
export type Open = (selection: Selection) => void;
