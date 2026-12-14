import type { EmployeeTask, TaskPriority } from "./employeePilot";

export const priorities = ["urgent", "normal", "low"] as const;
export const priorityLabel: Record<TaskPriority, string> = {
  urgent: "Срочный",
  normal: "Обычный",
  low: "Низкий",
};

const captions = {
  overdue: "Просрочено",
  today: "Сегодня",
  tomorrow: "Завтра",
  after: "Послезавтра",
  week: "На этой неделе",
  next: "На следующей неделе",
  later: "Позже",
  none: "Без срока",
  urgent: "Срочные",
  normal: "Обычный приоритет",
  low: "Низкий приоритет",
  done: "Выполненные",
};
type Group = keyof typeof captions;
export type GroupBy = "date" | "priority";

// Work with calendar days, not local midnight timestamps. Week starts Monday.
export function planningDays(today: string) {
  const day = new Date(today + "T00:00:00Z");
  const shift = (n: number) =>
    new Date(day.getTime() + n * 86400000).toISOString().slice(0, 10);
  const monday = 7 - ((day.getUTCDay() + 6) % 7);
  return {
    today,
    tomorrow: shift(1),
    after: shift(2),
    next: shift(monday),
    later: shift(monday + 7),
  };
}

function groupDate(
  due: string | null,
  days: ReturnType<typeof planningDays>,
): Group {
  if (!due) return "none";
  if (due < days.today) return "overdue";
  if (due === days.today) return "today";
  if (due === days.tomorrow) return "tomorrow";
  if (due === days.after) return "after";
  if (due < days.next) return "week";
  return due < days.later ? "next" : "later";
}

const rank = (task: EmployeeTask) =>
  priorities.indexOf(task.priority ?? "normal");
export function byDeadline(a: EmployeeTask, b: EmployeeTask) {
  return (
    (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") ||
    rank(a) - rank(b)
  );
}

export function groupedTasks(
  tasks: EmployeeTask[],
  grouping: GroupBy,
  today: string,
) {
  const groups = new Map<Group, EmployeeTask[]>();
  const days = planningDays(today);
  for (const task of tasks) {
    const key = task.completed
      ? "done"
      : grouping === "priority"
        ? (task.priority ?? "normal")
        : groupDate(task.due_date, days);
    const rows = groups.get(key);
    if (rows) rows.push(task);
    else groups.set(key, [task]);
  }
  return (Object.keys(captions) as Group[]).flatMap((key) => {
    const rows = groups.get(key);
    if (!rows) return [];
    rows.sort(
      key === "done"
        ? (a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? "")
        : byDeadline,
    );
    return [{ key, title: captions[key], rows }];
  });
}
