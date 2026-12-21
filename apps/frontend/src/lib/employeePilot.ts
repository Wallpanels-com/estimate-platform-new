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
export type RequestStatus =
  "pending" | "approved" | "rejected" | "cancelled" | "revoked";
export type LeaveChange = {
  id: string;
  kind: "cancel" | "return";
  status: Exclude<RequestStatus, "revoked">;
  previous_end: string;
  return_date: string | null;
  created_at: string;
  comment: string;
  review_comment: string;
  reviewed_at: string | null;
  withdrawn_at?: string;
};
export type EmployeeRequest = {
  handover?: string;
  work_dates?: string[];
  return_to_work?: string;
  exceptions?: string[];
  policy_notes?: string[];
  manager_required?: boolean;
  can_review_policy?: boolean;
  approval?: string;
  half_day?: boolean;
  person?: import("./useHRTeam").TeamPerson;
  revision?: number;
  can_review?: boolean;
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
  changes?: LeaveChange[];
};
export type TaskPriority = "urgent" | "normal" | "low";
export type TextRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  href?: string;
};
export type TaskDetails = { description: TextRun[][]; images: string[] };
export type TaskDetailsInput = {
  description: TextRun[][];
  images: ({ id: string } | { data: string })[];
};
export type EmployeeTask = {
  material?:string|null;
  details?: TaskDetails | null;
  in_progress?: boolean;
  priority?: TaskPriority;
  id: string;
  title: string;
  category: "onboarding" | "personal" | "assignment";
  revision?: number;
  outgoing?: boolean;
  peer?: string;
  assignee_id?: string;
  completed: boolean;
  due_date: string | null;
  completed_at?: string | null;
};
export type TaskAssignments = {
  tasks: EmployeeTask[];
  people: { id: string; name: string }[];
};
export type EmployeeDocument = {
  id: string;
  title: string;
  content: string;
  acknowledged_at: string | null;
};
export type EmployeeProfile = {
  avatar_handle?: string;
  display_name: string;
  phone: string;
  contact_email: string;
  location: string;
};
export type EmployeeState = {
  revision: number;
  profile: EmployeeProfile;
  directory?: EmployeeProfile & {
    department: string;
    title: string;
    start_date: string;
    employment: string;
    telegram: string;
  };
  requests: EmployeeRequest[];
  tasks: EmployeeTask[];
  documents: EmployeeDocument[];
  activity: { id: string; kind: string; title: string; created_at: string }[];
};
export type EmployeeAction =
  | { action: "task_delete"; task_id: string }
  | { action: "assignment_delete"; task_id: string; revision: number }
  | {
      action: "request_create";
      handover?: string;
      half_day?: boolean;
      type: LeaveType;
      start_date: string;
      end_date: string;
      comment: string;
    }
  | { action: "revoke"; request_id: string; comment: string }
  | { action: "request_cancel"; request_id: string }
  | {
      action: "request_review";
      approval?: string;
      exception?: boolean;
      request_id: string;
      decision: "approved" | "rejected";
      comment: string;
    }
  | {
      action: "request_change";
      request_id: string;
      kind: LeaveChange["kind"];
      return_date: string | null;
      comment: string;
    }
  | {
      action: "change_review";
      request_id: string;
      change_id: string;
      decision: "approved" | "rejected";
      comment: string;
    }
  | { action: "change_withdraw"; request_id: string; change_id: string }
  | {
      action: "assignment_save";
      task_id: string;
      assignee_id: string;
      revision: number;
      title: string;
      due_date: string | null;
      priority: TaskPriority;
      details?: TaskDetailsInput;
    }
  | {
      action: "assignment_set";
      in_progress?: boolean;
      task_id: string;
      revision: number;
      completed: boolean;
    }
  | {
      action: "task_set";
      in_progress?: boolean;
      task_id: string;
      completed: boolean;
    }
  | ((
      { action: "task_create" } | { action: "task_update"; task_id: string }
    ) & {
      title: string;
      due_date: string | null;
      priority: TaskPriority;
      details?: TaskDetailsInput;
    })
  | { action: "avatar_update"; avatar_handle: string }
  | ({ action: "profile_update" } & Omit<EmployeeProfile, "avatar_handle">)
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
  revoked: "Отменено",
};
export function pendingChange(item: EmployeeRequest) {
  const latest = item.changes?.[0];
  return latest?.status === "pending" ? latest : undefined;
}
export function reviewStatus(item: EmployeeRequest): RequestStatus {
  return pendingChange(item) ? "pending" : item.status;
}
export function needsReview(item: EmployeeRequest) {
  return reviewStatus(item) === "pending";
}
export function requestLabel(item: EmployeeRequest) {
  const change = pendingChange(item);
  return change
    ? change.kind === "cancel"
      ? "Отмена на согласовании"
      : "Выход на согласовании"
    : requestStatuses[item.status];
}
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
