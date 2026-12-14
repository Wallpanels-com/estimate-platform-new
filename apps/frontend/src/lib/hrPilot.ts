import {
  leaveTypes,
  requestLabel,
  employeeToday,
  type EmployeeState,
} from "./employeePilot";
import type { HRPreviewData, PreviewRow } from "./hrPreview";
import type { User } from "./types";

// These are view rows only. No generated sheet link and no write to Google.
export function projectPilot(
  source: HRPreviewData | undefined,
  state: EmployeeState | import("./useHRTeam").TeamState | undefined,
  user?: User,
): HRPreviewData | undefined {
  if (!source || !state || !user) return source;
  if ("people" in state && !user.hr_preview_sections?.includes(source.section))
    return source;
  if ("profile" in state && !user.employee_pilot_enabled) return source;
  const employee =
    ("profile" in state && state.profile.display_name.trim()) ||
    user.name?.trim() ||
    user.email;
  const current = state.requests.filter(
    (r) => r.status === "pending" || r.status === "approved",
  );
  if (source.section === "leave") {
    const requests: PreviewRow[] = current.map((r) => ({
      id: "estimate-" + r.id,
      pilot_id: r.id,
      pilot_status: r.status,
      employee_name: r.person?.name || employee,
      pilot_person: r.person,
      requested_at: r.created_at,
      start_date: r.start_date,
      end_date: r.end_date,
      type: leaveTypes[r.type],
      days: r.days,
      approval_status: requestLabel(r),
      notes: r.comment,
    }));
    return {
      ...source,
      rows: [...requests, ...source.rows],
      columns: source.columns.map((c) =>
        c.key === "days" ? { ...c, label: "Дней" } : c,
      ),
    };
  }
  if (source.section === "overview") {
    const today = employeeToday();
    const approved = current.filter(
      (r) => r.status === "approved" && r.end_date >= today,
    );
    const metrics = source.metrics.map((m) =>
      m.label === "Записи отсутствий" && typeof m.value === "number"
        ? { ...m, value: m.value + current.length }
        : m,
    );
    if (!approved.length) return { ...source, metrics };
    const upcoming = [
      ...approved.map((r) => ({
        kind: "absence",
        pilot_id: r.id,
        status: "Ближайшая запись",
        name: r.person?.name || employee,
        pilot_person: r.person,
        start_date: r.start_date,
        end_date: r.end_date,
        type: leaveTypes[r.type],
      })),
      ...source.rows.filter(
        (r) => r.kind === "absence" && String(r.end_date) >= today,
      ),
    ]
      .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)))
      .slice(0, 6);
    return {
      ...source,
      metrics,
      rows: [...source.rows.filter((r) => r.kind !== "absence"), ...upcoming],
    };
  }
  if (source.section === "analytics")
    return {
      ...source,
      rows: source.rows.map((row) =>
        row.id === "leave"
          ? {
              ...row,
              value:
                Number(row.value) +
                ("active_count" in state ? state.active_count : current.length),
            }
          : row,
      ),
    };
  return source;
}
