export type Text = (ru: string, en: string) => string;
export type Metrics = Record<string, number>;
export type Member = { id: string; metrics: Metrics };
export type Item = {
  checks?: { label: string; filled: boolean }[];
  contact_owner?: string;
  call_ref?: string;
  last_call?: { ref: string; actor: string; seconds: number; at: string };
  context?: { topic: string; customer: boolean; at: string };
  at: string;
  cid: string;
  name: string;
  actor: string;
  thread?: string;
  direction?: "inbound" | "outbound" | null;
  kind: string;
  text: string;
  seconds: number;
  basis: string;
  appointment?: string;
  host?: string;
  ref: string;
  delivery?: string;
  deals: {
    id: string;
    name: string;
    stage: string;
    pipeline: string;
    status: string;
    owner: string;
    source: string;
  }[];
};
export type Report = {
  meta: {
    last: string | null;
    deals_checked: string | null;
    location: string;
    asof: string;
    complete: boolean;
    calendars: boolean;
    forms: boolean;
    scanned: number;
    pending: number;
    gaps: number;
    messages: number;
    errors: string[];
  };
  totals: Metrics;
  team: Member[];
  trend: Record<string, Metrics>;
  hours: Record<string, Metrics>;
  people: Record<string, string>;
  sources: string[];
  pipelines: string[];
  stages: { name: string; key: string; pipeline?: string }[];
  alerts: Item[];
};
export type Open = (key: string, person?: string, bucket?: string) => void;
export type PanelProps = {
  copyPeriod?: string;
  rankingPeriod?: string;
  r: Report;
  open: Open;
  s: Text;
};
export const pipelineLabel = (pipeline: string | null, s: Text) =>
  pipeline === "Cheap Leads PIPELINE"
    ? "Cheap Leads"
    : pipeline || s("Все воронки", "All pipelines");
export const zone = "America/New_York";
export const today = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export const offset = (d: string, n: number) =>
  new Date(Date.parse(d + "T12:00:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
export const date = (d: string, s: Text, clock = true) =>
  new Date(d.length === 10 ? d + "T12:00:00Z" : d).toLocaleString(
    s("ru-RU", "en-US"),
    {
      // Calendar labels are report dates. Instants are read in device time.
      timeZone: d.length === 10 ? zone : undefined,
      day: "numeric",
      month: "short",
      year: "numeric",
      ...(clock
        ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
        : {}),
    },
  );
const localClock = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const localDay = new Intl.DateTimeFormat("sv-SE");
export const clock = (at: string) => localClock.format(new Date(at));
export const calendarDay = (at: string) => localDay.format(new Date(at));
export const stamp = (at: string, s: Text) =>
  calendarDay(at) === localDay.format(new Date()) ? clock(at) : date(at, s);
export const timeHint = (s: Text) =>
  s("Период по Нью-Йорку, время местное", "New York dates, local times");

const numbers = new Intl.NumberFormat("ru");
export const num = (v: number) => numbers.format(v || 0);
export const pct = (a: number, b: number) =>
  b ? ((100 * (a || 0)) / b).toFixed(1).replace(/\.0$/, "") + "%" : "—";
export function elapsed(n: number, s: Text) {
  if (n == null) return "—";
  return [
    n >= 3600 ? Math.floor(n / 3600) + s(" ч", " h") : "",
    n >= 60 ? (Math.floor(n / 60) % 60) + s(" мин", " min") : "",
    n % 60 || n < 60 ? (n % 60) + s(" с", " sec") : "",
  ]
    .filter(Boolean)
    .join(" ");
}
export const duration = (n: number) =>
  n == null
    ? "—"
    : (n >= 3600 ? Math.floor(n / 3600) + ":" : "") +
      String(Math.floor(n / 60) % 60).padStart(2, "0") +
      ":" +
      String(n % 60).padStart(2, "0");
export const personName = (r: Report, id: string, s: Text) =>
  id === "unknown" || !id
    ? s("Не определён", "Unattributed")
    : r.people[id] && r.people[id] !== "—"
      ? r.people[id]
      : s("Сотрудник", "User") + " " + id.slice(-5);
export const partial = (r: Report) =>
  !!r.meta.gaps ||
  !r.meta.complete ||
  !r.meta.calendars ||
  !r.meta.forms ||
  !!r.meta.errors.length ||
  !!r.meta.messages ||
  !r.meta.deals_checked ||
  Date.now() - Date.parse(r.meta.deals_checked) > 180000 ||
  !r.meta.last ||
  Date.now() - Date.parse(r.meta.last) > 180000;
export const labels = (s: Text): Record<string, string> => ({
  internal: s("Служебные уведомления", "Internal alerts"),
  reopened: s("Открыты повторно", "Reopened"),
  leads: s("Новые сделки", "New deals"),
  calls: s("Исходящие звонки", "Outbound calls"),
  connections: s("Соединения", "Connections"),
  reached: s("Контакты с соединением", "Connected contacts"),
  qualified: s("Квалификации", "Qualified"),
  converted: s("После соединения", "After connection"),
  unconfirmed_qualification: s(
    "Квалификация не подтверждена",
    "Qualification not confirmed",
  ),
  booked: s("Создано записей", "Bookings made"),
  scheduled: s("На дату встречи", "By scheduled date"),
  meeting: s("Встречи", "Meetings"),
  phone_booking: s("Записи на звонок", "Phone bookings"),
  other_booking: s("Другие записи", "Other bookings"),
  attended: s("Состоялись", "Attended"),
  noshow: s("Неявки", "No-shows"),
  cancelled: s("Отменены", "Cancelled"),
  signals: s("Сигналы из диалогов", "Conversation signals"),
  cards: s("Активные за период", "Deals with activity"),
  checked: s("Проверено анкет", "Forms reviewed"),
  missing: s("Не хватает полей", "Missing fields"),
  issues: s("Карточки на проверку", "Deals to review"),
  flag_missing: s("Нет отметки QUALIFIED", "Missing QUALIFIED flag"),
  date_missing: s("Отметка без даты перехода", "Flag without stage date"),
  skipped: s("Нет истории квалификации", "No qualification history"),
  unassigned: s("Нет ответственного", "Unassigned"),
  no_reason: s("Нет причины потери", "Missing loss reason"),
  inbound_calls: s("Входящие звонки", "Inbound calls"),
  answered: s("Соединения в обе стороны", "All connected calls"),
  unconfirmed: s("Без соединения или данных", "Unconfirmed calls"),
  missed: s("Пропущенные", "Missed"),
  callback: s("Без перезвона", "No callback"),
  robot_calls: s("Автозвонки", "Automated calls"),
  messages: s("Ручные сообщения", "Manual messages"),
  incoming: s("От клиентов", "From customers"),
  dialogs: s("Переписки", "Conversations"),
  longest: s("Самое долгое ожидание", "Longest wait"),
  unanswered: s("Сообщения без ответа", "Unanswered messages"),
  last_activity: s(
    "Последний звонок или сообщение менеджера",
    "Last outbound call or manual message",
  ),
  waiting: s("Ждут ответа", "Awaiting reply"),
  replies: s("Ответы менеджеров", "Human replies"),
  automated: s("Авторассылки", "Automated sends"),
  unverified: s(
    "Автор или доставка не подтверждены",
    "Unverified author or delivery",
  ),
  comments: s("Внутренние заметки", "Internal comments"),
  design_appt: s("Презентация дизайна", "Design appointment"),
  scheduled_call: s("Этап Calendar Call", "Calendar Call stage"),
  design: s("Продан дизайн", "Design sold"),
  project_appt: s("Встреча по проекту", "Project appointment"),
  project: s("Продан проект", "Project sold"),
  deposit: s("Получен депозит", "Deposit received"),
  lost: s("Потеряно", "Lost"),
  abandoned: s("Оставлены", "Abandoned"),
  won: s("Выиграно", "Won"),
  pause: s(
    "Клиент отложил проект или отказался",
    "Customer paused or declined",
  ),
  optout: s("Просьба прекратить контакт", "Opt-out request"),
  call_hint: s("Клиент попросил перезвонить", "Customer requested a call"),
  call_commitment: s("Менеджер подтвердил звонок", "Rep confirmed a call"),
  meeting_hint: s("Есть признаки записи на встречу", "Possible meeting booked"),
  payment_hint: s("Упоминается платёж", "Payment mentioned"),
  contact_hint: s("Клиент уже обсуждает проект", "Client discussing project"),
  author: s("Автор события", "Event author"),
  owner: s("Ответственный", "Responsible rep"),
  current: s("Текущий ответственный", "Current owner"),
  creator: s("Автор записи по календарю", "Calendar creator"),
  host: s("Ведущий встречи", "Meeting host"),
  unknown: s("Автор не определён", "Unknown author"),
  system: s("Автоматизация или самозапись", "System or self-booking"),
  snapshot: s("По дате этапа (ответственный)", "Stage date (owner)"),
  observed: s(
    "Переход замечен порталом (ответственный)",
    "Observed change (owner)",
  ),
  history: s("История GHL (ответственный)", "GHL history (owner)"),
  status: s("По дате статуса (ответственный)", "Status date (owner)"),
  caller: s(
    "Последнее соединение перед квалификацией",
    "Last connection before qualification",
  ),
  delivered: s("Доставлено", "Delivered"),
  sent: s("Отправлено", "Sent"),
  undelivered: s("Не доставлено", "Not delivered"),
  received: s("Получено", "Received"),
  completed: s("Завершён", "Completed"),
  connected: s("Соединение", "Connected"),
  "no-answer": s("Нет ответа", "No answer"),
  voicemail: s("Голосовая почта", "Voicemail"),
  busy: s("Занято", "Busy"),
  failed: s("Ошибка", "Failed"),
  canceled: s("Отмена", "Canceled"),
  new: s("Создана сделка", "New deal"),
});
export function label(key: string, s: Text, r: Report): string {
  const l = labels(s);
  function stageLabel(k: string) {
    const stage = r.stages.find((x) => x.key === k);
    if (
      !stage?.pipeline ||
      !r.stages.some((x) => x.name === stage.name && x.key !== stage.key)
    )
      return stage?.name;
    return stage.name + " (" + pipelineLabel(stage.pipeline, s) + ")";
  }
  return key
    .split("|")
    .map(
      (k) =>
        l[k] ||
        stageLabel(k) ||
        l[k.replace("cohort_", "")] ||
        k.replace("channel_", ""),
    )
    .join(", ");
}
export const fields = [
  "calls",
  "reached",
  "qualified",
  "converted",
  "meeting",
  "messages",
  "waiting",
  "issues",
];
