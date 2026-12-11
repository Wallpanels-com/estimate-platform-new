export const employeeSections = [
  "overview",
  "leave",
  "tasks",
  "documents",
  "onboarding",
  "profile",
] as const;
export type EmployeeSection = (typeof employeeSections)[number];
export type LeaveType = "annual" | "sick" | "unpaid" | "other";
export type RequestStatus = "pending" | "approved" | "rejected" | "cancelled";
export type EmployeeRequest = {
  id: string;
  type: LeaveType;
  start_date: string;
  end_date: string;
  days: number;
  comment: string;
  status: RequestStatus;
  created_at: string;
  review_comment?: string;
  reviewed_at?: string | null;
};
export type EmployeeTask = {
  id: string;
  title: string;
  category: "onboarding" | "personal";
  completed: boolean;
  due_date: string | null;
  completed_at?: string | null;
};
export type EmployeeDocument = {
  id: string;
  title: string;
  content: string;
  acknowledged_at: string | null;
};
export type EmployeeProfile = {
  display_name: string;
  phone: string;
  contact_email: string;
  location: string;
};
export type EmployeeState = {
  revision: number;
  profile: EmployeeProfile;
  requests: EmployeeRequest[];
  tasks: EmployeeTask[];
  documents: EmployeeDocument[];
  activity: { id: string; kind: string; title: string; created_at: string }[];
};
export type EmployeeAction =
  | {
      action: "request_create";
      type: LeaveType;
      start_date: string;
      end_date: string;
      comment: string;
    }
  | { action: "request_cancel"; request_id: string }
  | {
      action: "request_review";
      request_id: string;
      decision: "approved" | "rejected";
      comment: string;
    }
  | { action: "task_set"; task_id: string; completed: boolean }
  | { action: "task_create"; title: string; due_date: string | null }
  | ({ action: "profile_update" } & EmployeeProfile)
  | { action: "document_ack"; document_id: string };
export const leaveTypes: Record<LeaveType, string> = {
  annual: "Отпуск",
  sick: "Больничный",
  unpaid: "Без сохранения оплаты",
  other: "Другое отсутствие",
};
export const requestStatuses: Record<RequestStatus, string> = {
  pending: "На рассмотрении",
  approved: "Одобрено",
  rejected: "Отклонено",
  cancelled: "Отозвано",
};
export const employeeTitles: Record<EmployeeSection, string> = {
  overview: "Обзор",
  leave: "Отпуск и больничный",
  tasks: "Мои задачи",
  documents: "Документы",
  onboarding: "Адаптация",
  profile: "Мой профиль",
};
export function isEmployeeSection(value: unknown): value is EmployeeSection {
  return employeeSections.includes(value as EmployeeSection);
}
export function employeeToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kiev" }).format(
    new Date(),
  );
}
export function calendarDayCount(start: string, end: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end))
    return 0;
  const first = Date.parse(`${start}T12:00:00Z`),
    last = Date.parse(`${end}T12:00:00Z`);
  return Number.isFinite(first) && Number.isFinite(last) && last >= first
    ? Math.round((last - first) / 86_400_000) + 1
    : 0;
}
export function countLabel(
  count: number,
  one: string,
  few: string,
  many: string,
) {
  const plural = new Intl.PluralRules("ru").select(count);
  return `${count.toLocaleString("ru-RU")} ${plural === "one" ? one : plural === "few" ? few : many}`;
}
