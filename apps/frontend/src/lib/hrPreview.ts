export const hrPreviewSections = [
  "overview",
  "recruitment",
  "employees",
  "leave",
  "documents",
  "onboarding",
  "compensation",
  "analytics",
  "settings",
] as const;
export type HRPreviewSection = (typeof hrPreviewSections)[number];
export type PreviewRow = Record<string, unknown>;
export type PreviewColumn = { key: string; label: string; type?: string };
export type PreviewSource = {
  id: string;
  title: string;
  url?: string;
  tabs?: { title: string; sheet_id: number | null }[];
  updated_at?: string;
  captured_at?: string;
  checked_at?: string;
  last_success_at?: string;
  state?: string;
  error?: string | null;
  error_code?: string | null;
  sync_mode?: "automatic" | "manual";
};
export type PreviewMetric = {
  label: string;
  value: string | number;
  detail?: string;
};
export type HRPreviewData = {
  roster_sync?: {
    connected: boolean;
    available: boolean;
    fresh: boolean;
    last: string | null;
    reason?: string | null;
  };
  can_upload_files?: boolean;
  employee_folder_url?: string;
  office?: "main" | "miami";
  can_view_staff_files?: boolean;
  unassigned?: PreviewRow[];
  schema_version: number;
  portraits?: Record<string, { handle: string; image: string }>;
  missing_portraits?: string[];
  version?: string;
  section: HRPreviewSection;
  state: string;
  mode: string;
  captured_at?: string;
  as_of?: string;
  checked_at?: string;
  source_updated_at?: string;
  stale?: boolean;
  sources: PreviewSource[];
  summary?: string;
  columns: PreviewColumn[];
  rows: PreviewRow[];
  metrics: PreviewMetric[];
  notices: string[];
};
export function isHRPreviewSection(value: unknown): value is HRPreviewSection {
  return hrPreviewSections.includes(value as HRPreviewSection);
}
export function previewText(value: unknown): string {
  if (value == null || value === "") return "";
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (typeof value === "boolean") return value ? "Да" : "Нет";
  if (Array.isArray(value))
    return value.map(previewText).filter(Boolean).join(", ");
  return "";
}
export function safePreviewUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password)
      return url.href;
  } catch {
    /* A source without a valid URL is rendered as plain text. */
  }
}
export function previewDate(value: unknown, withTime = false): string {
  const text = previewText(value);
  if (!text) return "Не указано";
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return (withTime ? kyivFormat : dateFormat).format(date);
}
/** Calendar dates are date-only source values, not browser-local instants. */
export function previewDay(value: unknown): string | null {
  const text = previewText(value);
  if (!/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(text)) return null;
  const day = text.slice(0, 10);
  const parsed = new Date(day + "T12:00:00Z");
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === day
    ? day
    : null;
}
const kyivFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Kiev",
});
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
export function leavePeriod(row: { start_date?: unknown; end_date?: unknown }) {
  const start = previewDay(row.start_date),
    end = previewDay(row.end_date);
  if (!start || !end || end <= start) return previewDate(row.start_date);
  return dateFormat.formatRange(new Date(start), new Date(end));
}
export function leaveIntersects(row: PreviewRow, day: string): boolean {
  const start = previewDay(row.start_date),
    end = previewDay(row.end_date) || start;
  return !!start && !!end && start <= end && day >= start && day <= end;
}
export function monthDays(month: Date): string[] {
  const first = new Date(
    Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1, 12),
  );
  first.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(first);
    date.setUTCDate(first.getUTCDate() + index);
    return date.toISOString().slice(0, 10);
  });
}
export function previewInitials(value: unknown): string {
  return (
    previewText(value)
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "—"
  );
}
export function filterPreviewRows(
  rows: PreviewRow[],
  columns: PreviewColumn[],
  query: string,
  filters: Record<string, string>,
) {
  const needle = query.trim().toLocaleLowerCase();
  const entries = Object.entries(filters);
  if (!needle && !entries.length) return rows.slice();
  return rows.filter(
    (row) =>
      entries.every(
        ([key, value]) => !value || previewText(row[key]) === value,
      ) &&
      (!needle ||
        columns.some((column) =>
          previewText(row[column.key]).toLocaleLowerCase().includes(needle),
        )),
  );
}
