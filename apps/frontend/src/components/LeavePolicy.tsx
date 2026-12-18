import { ModalPresence } from "./ui";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  Settings2,
  ChevronRight,
  Stethoscope,
  Sun,
  History,
  Plus,
  X,
  Search,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { request, errorMessage } from "../lib/api";
import {
  employeeToday,
  leaveTypes,
  type LeaveType,
} from "../lib/employeePilot";
import { previewDate } from "../lib/hrPreview";
import { Dialog, Field } from "./EmployeeRequestDialog";
import Select from "./Select";
import { StudioInput } from "./StudioDate";
import { useStudio } from "./studioContext";
import "./leave-policy.css";

type Policy = {
  published: boolean;
  fixed: string;
  hourly: string;
  sick: string;
  hourly_sick: string;
  monthly: string;
  wait: number;
  month_limit: string | null;
  consecutive: number;
  short_notice: number;
  medium_notice: number;
  long_notice: number;
  certificate: number;
  half_days: boolean;
  enabled: LeaveType[];
  weekends: number[];
  holidays: string[];
  notes: string;
};
type Terms = {
  contract: "fixed" | "hourly" | "unset" | "external";
  hired: string | null;
  vacation: string | null;
  sick: string | null;
  monthly: string | null;
  wait: number | null;
  vacation_delta: string;
  sick_delta: string;
  paid: boolean | null;
  holidays_paid: boolean | null;
  agreement: string;
};
type Allocation = {
  total: number;
  used: number;
  planned: number;
  left: number;
  available: number;
  excess: number;
};
type Balance = {
  annual: Allocation;
  sick: Allocation;
  eligible: string;
  earned: number;
  monthly: number | null;
  paid: boolean;
  holidays_paid: boolean;
};
type Person = {
  name: string;
  id: string;
  version: number;
  terms: Terms;
  balance: Balance | null;
};
type Team = {
  version: number;
  policy: Policy;
  people: Person[];
  history: {
    scope: string;
    version: number;
    reason: string;
    created_at: string;
    author: string;
    data: Terms | Policy;
  }[];
};
type Profile = Person & { policy: Policy; year: number };
const endpoint = "/employee-pilot/leave-policy";
const startYear = Math.max(2027, Number(employeeToday().slice(0, 4)));
const fmt = (v: number | string) =>
  Number(v).toLocaleString("ru-RU", { maximumFractionDigits: 2 });
const contracts = {
  unset: "Расчёт не настроен",
  fixed: "Фиксированная ставка",
  hourly: "Почасовая оплата",
  external: "Отдельный учёт",
};
const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const captions: Record<string, string> = {
  fixed: "Отпуск на ставке",
  hourly: "Отпуск на часовой оплате",
  vacation: "Отпуск за год",
  monthly: "За полный месяц",
  wait: "Стаж в месяцах",
  sick: "Оплачиваемые больничные",
  hourly_sick: "Больничные при почасовой оплате",
  half_days: "Заявки на полдня",
  consecutive: "Обычный максимум подряд",
  month_limit: "Лимит отпуска в месяц",
  short_notice: "1–2 дня, рабочих дней заранее",
  medium_notice: "3–5 дней, календарных дней",
  long_notice: "6+ дней, календарных дней",
  certificate: "Больничный без подтверждения",
  notes: "Правила",
  vacation_delta: "Поправка отпуска",
  sick_delta: "Поправка больничных",
  published: "Опубликовано",
  contract: "Расчёт отпуска",
  paid: "Оплачиваемый отпуск",
  hired: "Начало работы",
  holidays_paid: "Оплачиваемые праздники",
  agreement: "Особые условия",
  weekends: "Выходные",
  holidays: "Праздники",
  enabled: "Доступные виды",
};
export function useLeaveProfile(year: number) {
  const { user } = useAuth();
  const studio = useStudio();
  return useQuery({
    queryKey: ["leave-policy", user?.id, year],
    queryFn: ({ signal }) =>
      request<Profile>(endpoint + "?year=" + year, { signal }),
    enabled:
      studio &&
      year >= 2027 &&
      year <= 2200 &&
      !!user?.employee_sections?.includes("leave"),
    staleTime: 15000,
    retry: 1,
  });
}
function Year({ year, set }: { year: number; set: (year: number) => void }) {
  return (
    <div className="lp-year">
      <Select
        aria-label="Год политики"
        value={String(year)}
        onChange={(e) => set(Number(e.target.value))}
      >
        {Array.from({ length: startYear - 2027 + 4 }, (_, i) => (
          <option key={i} value={2027 + i}>
            {2027 + i}
          </option>
        ))}
      </Select>
    </div>
  );
}
function Rules({ p }: { p: Policy }) {
  return (
    <details className="lp-rules">
      <summary>
        <ChevronRight size={16} />
        {p.published
          ? "Правила удалённой команды"
          : "Проект правил удалённой команды"}
      </summary>
      <div className="lp-text">
        <p>
          Учёт с 1 января по 31 декабря. Выходные (
          {p.weekends.map((i) => weekdays[i]).join(", ") || "нет"}) и
          утверждённые праздники не списываются. Неиспользованные дни отпуска и
          больничные не переносятся, компенсация не начисляется.
        </p>
        <p>
          На ставке — {fmt(p.fixed)} оплачиваемых рабочих дней в год, по{" "}
          {fmt(p.monthly)} за полный месяц. Отпуск после {p.wait} мес. с
          сохранением ставки. Оплачиваются праздники и до {fmt(p.sick)} дней
          болезни, остальные дни без оплаты.
        </p>
        <p>
          Почасовая оплата — {fmt(p.hourly)} дней отпуска без оплаты,{" "}
          {fmt(p.hourly_sick)} оплачиваемых больничных. Оплата фактических
          часов. Отпуск и праздники оплачиваются только по отдельному соглашению
          или закону.
        </p>
        <p>
          Подайте запрос руководителю и администрации заранее. Для 1–2 дней — за{" "}
          {p.short_notice} раб. дн., 3–5 дней — за {p.medium_notice} кал. дн.,
          от 6 дней — за {p.long_notice} кал. дн. Свыше {p.consecutive} рабочих
          дней подряд нужно отдельное согласование.{" "}
          {p.month_limit !== null &&
            "Месячный лимит отпуска — " + fmt(p.month_limit) + " дн."}
        </p>
        <p>
          Получите письменное подтверждение руководителя с учётом сроков
          проектов. Перед уходом обновите статусы, передайте срочные задачи,
          предупредите коллег и отметьте отпуск в календаре. В отпуске работать
          не нужно. Отсутствие без согласования нарушает условия.
        </p>
        <p>
          При болезни предупредите руководителя до начала работы или при первой
          возможности. Свыше {p.certificate} раб. дн. могут запросить
          подтверждение. В экстренном случае сообщите в тот же день. Можно
          согласовать перенос часов, оплачиваемый отпуск из остатка или
          неоплачиваемый выходной.
        </p>
        <p>
          Праздники на год с учётом рынка США и местных требований —{" "}
          {p.holidays.map((d) => previewDate(d)).join(", ") ||
            "даты ещё не добавлены"}
          .
        </p>
        {p.notes && <p>{p.notes}</p>}
      </div>
    </details>
  );
}
function Totals({ b }: { b: Balance }) {
  return (
    <div className="lp-totals">
      {(["annual", "sick"] as const).map((key) => {
        const a = b[key];
        const annual = key === "annual";
        return (
          <article key={key}>
            <h3>
              {annual ? <Sun size={18} /> : <Stethoscope size={18} />}
              {annual
                ? b.paid
                  ? "Оплачиваемый отпуск"
                  : "Неоплачиваемый отпуск"
                : "Оплачиваемые больничные"}
            </h3>
            <div className="lp-counts">
              {Object.entries({
                Лимит: a.total,
                Использовано: annual ? a.used : Math.min(a.used, a.total),
                "В плане": annual
                  ? a.planned
                  : Math.min(a.planned, Math.max(0, a.total - a.used)),
                Остаток: a.left,
              }).map(([label, val]) => (
                <div key={label}>
                  <span>{label}</span>
                  <strong>{fmt(val)}</strong>
                </div>
              ))}
            </div>
            {annual ? (
              <p>
                Начислено {fmt(b.earned)} · доступно сейчас {fmt(a.available)}{" "}
                дн.{" "}
                {employeeToday() < b.eligible &&
                  "Стаж позволяет уйти с " + previewDate(b.eligible) + "."}
              </p>
            ) : (
              <p>
                Сверх лимита {fmt(a.excess)} дн. · праздники{" "}
                {b.holidays_paid ? "оплачиваются" : "не оплачиваются"}
              </p>
            )}
            {annual && a.excess > 0 && (
              <p role="alert">
                Согласовано сверх текущего лимита {fmt(a.excess)} дн.
              </p>
            )}
          </article>
        );
      })}
    </div>
  );
}
export function PersonalLeave() {
  const [year, set] = useState(startYear);
  const q = useLeaveProfile(year);
  const d = q.data;
  const { user } = useAuth();
  return (
    <section className="lp-panel" aria-label="Отпуск и больничные за год">
      <div className="lp-top">
        <h2>
          <CalendarDays size={19} /> Отпуск и больничные за год
        </h2>
        {user?.hr_preview_sections?.includes("leave") && (
          <a className="lp-action" href="/hr-preview/leave">
            Отсутствия команды
          </a>
        )}
        <Year year={year} set={set} />
      </div>
      {q.isError ? (
        <button
          type="button"
          className="lp-action"
          onClick={() => void q.refetch()}
        >
          Повторить загрузку баланса
        </button>
      ) : !d ? (
        <p>Загрузка…</p>
      ) : (
        <>
          {d.balance ? (
            <>
              <Totals b={d.balance} />
              <p>
                {contracts[d.terms.contract]} · В балансе учтены согласованные
                заявки Estimate и поправки HR.
              </p>
              {d.terms.agreement && <p>{d.terms.agreement}</p>}
            </>
          ) : (
            <p>
              {!d.policy.published
                ? "HR пока не включил расчёт за этот год. Подать заявку можно без баланса."
                : d.terms.contract === "external"
                  ? "HR ведёт учёт дней отдельно от Estimate."
                  : "Для расчёта HR нужно указать вашу дату начала работы и тип оплаты."}
            </p>
          )}
          <Rules p={d.policy} />
        </>
      )}
    </section>
  );
}
export function TeamLeave() {
  const { user } = useAuth();
  const canManage = !!(user?.owner_preview || user?.hr_preview_pilot);
  const [year, set] = useState(startYear);
  const [show, toggle] = useState(false);
  const [editor, edit] = useState<Person | "team" | null>(null);
  const [search, filter] = useState("");
  const q = useQuery({
    queryKey: ["leave-policy", user?.id, "team", year],
    queryFn: ({ signal }) =>
      request<Team>(endpoint + "/team?year=" + year, { signal }),
    enabled: show && canManage,
    staleTime: 15000,
    retry: 1,
  });
  const d = q.data;
  const names = new Map(d?.people.map((p) => [p.id, p.name]));
  return (
    <section className="lp-panel lp-team">
      <div className="lp-top">
        <button
          className="lp-title"
          aria-expanded={show}
          onClick={() => toggle(!show)}
        >
          <CalendarDays size={19} />
          Балансы и правила <ChevronRight size={16} />
        </button>
        {show && (
          <>
            <Year year={year} set={set} />
            {d && canManage && (
              <button className="lp-action" onClick={() => edit("team")}>
                <Settings2 size={16} />
                Настроить правила
              </button>
            )}
          </>
        )}
      </div>
      {show &&
        (q.isError ? (
          <button className="lp-action" onClick={() => void q.refetch()}>
            Повторить загрузку балансов
          </button>
        ) : !d ? (
          <p>Загрузка…</p>
        ) : (
          <>
            <p>
              {d.policy.published ? "Расчёт включён" : "Расчёт пока выключен"}.
              Баланс рассчитан для {d.people.filter((p) => p.balance).length} из{" "}
              {d.people.length} сотрудников. Учитываются одобренные заявки и
              поправки HR.
            </p>
            <Rules p={d.policy} />
            <label className="lp-search">
              <Search size={16} />
              <input
                aria-label="Найти сотрудника"
                value={search}
                onChange={(e) => filter(e.target.value)}
                placeholder="Найти сотрудника"
              />
            </label>
            <div className="lp-list">
              <div className="lp-line lp-head">
                <span>Сотрудник</span>
                <span>Отпуск · остаток / лимит</span>
                <span>Больничные · остаток / лимит</span>
                <span>В плане</span>
                <span />
              </div>
              {d.people
                .filter((p) =>
                  p.name
                    .toLocaleLowerCase()
                    .includes(search.trim().toLocaleLowerCase()),
                )
                .sort(
                  (a, b) =>
                    Number(b.id === user?.id) - Number(a.id === user?.id),
                )
                .map((p) => (
                  <button
                    className="lp-line"
                    key={p.id}
                    disabled={!canManage || p.id !== user?.id}
                    onClick={() => edit(p)}
                  >
                    <span>
                      <strong>
                        {p.name}
                        {p.id === user?.id ? " (вы)" : ""}
                      </strong>
                      <small>{contracts[p.terms.contract]}</small>
                    </span>
                    <span>
                      {p.balance
                        ? fmt(p.balance.annual.left) +
                          " / " +
                          fmt(p.balance.annual.total)
                        : "—"}
                    </span>
                    <span>
                      {p.balance
                        ? fmt(p.balance.sick.left) +
                          " / " +
                          fmt(p.balance.sick.total)
                        : "—"}
                    </span>
                    <span>
                      {p.balance ? fmt(p.balance.annual.planned) : "—"}
                    </span>
                    {canManage && p.id === user?.id && (
                      <ChevronRight size={14} />
                    )}
                  </button>
                ))}
            </div>
            <details className="lp-rules">
              <summary>
                <History size={16} />
                История изменений
              </summary>
              {d.history.length === 0 && <p>Изменений пока нет</p>}
              {d.history.map((r) => (
                <details key={r.scope + r.version} className="lp-text">
                  <summary>
                    {r.scope === "team"
                      ? "Правила"
                      : names.get(r.scope) || "Сотрудник"}{" "}
                    · {previewDate(r.created_at, true)} · {r.reason}
                  </summary>
                  <p>
                    Версия {r.version} · {names.get(r.author) || r.author}
                  </p>
                  <dl>
                    {Object.entries(r.data).map(([k, v]) => (
                      <div key={k}>
                        <dt>{captions[k] || k}</dt>
                        <dd>
                          {k === "contract"
                            ? contracts[v as Terms["contract"]]
                            : Array.isArray(v)
                              ? v
                                  .map((s) =>
                                    k === "weekends"
                                      ? weekdays[Number(s)]
                                      : k === "enabled"
                                        ? leaveTypes[s as LeaveType]
                                        : s,
                                  )
                                  .join(", ")
                              : typeof v === "boolean"
                                ? v
                                  ? "Да"
                                  : "Нет"
                                : (v ?? "По правилам")}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              ))}
            </details>
            <ModalPresence>
              {editor && (
                <Editor
                  initial={editor}
                  team={d}
                  year={year}
                  close={() => edit(null)}
                />
              )}
            </ModalPresence>
          </>
        ))}
    </section>
  );
}
function Editor({
  initial,
  team,
  year,
  close,
}: {
  initial: "team" | Person;
  team: Team;
  year: number;
  close: () => void;
}) {
  const client = useQueryClient();
  const [version] = useState(
    initial === "team" ? team.version : initial.version,
  );
  const [p, setP] = useState(team.policy);
  const [t, setT] = useState(initial === "team" ? null : initial.terms);
  const [day, setDay] = useState("");
  const [reason, setReason] = useState("");
  const [err, error] = useState("");
  const [busy, save] = useState(false);
  const submit = async (publish: boolean) => {
    if (busy) return;
    if (!reason.trim()) return error("Укажите основание изменения.");
    if (t && ["fixed", "hourly"].includes(t.contract) && !t.hired)
      return error("Укажите дату начала работы.");
    if (!p.enabled.length || p.weekends.length === 7)
      return error("Проверьте виды отсутствий и выходные.");
    save(true);
    error("");
    try {
      await request(endpoint, {
        method: "PUT",
        body: JSON.stringify({
          year,
          version,
          reason,
          person: initial === "team" ? null : initial.id,
          data: t ?? { ...p, published: p.published || publish },
        }),
      });
      await client.invalidateQueries({ queryKey: ["leave-policy"] });
      close();
    } catch (e) {
      error(errorMessage(e));
    } finally {
      save(false);
    }
  };
  const field = (key: string, optional = false, integer = false) => {
    const value = (t ?? p)[key as keyof (Terms | Policy)] as
      string | number | null;
    return (
      <Field key={key} label={captions[key]}>
        <input
          type="number"
          min={key.endsWith("_delta") ? -366 : 0}
          max={key === "wait" ? 120 : 366}
          step={integer ? 1 : 0.01}
          placeholder={
            key === "month_limit"
              ? "Без ограничения"
              : optional
                ? "По правилам"
                : ""
          }
          required={!optional}
          value={value ?? ""}
          onChange={(e) => {
            const v =
              e.target.value === ""
                ? optional
                  ? null
                  : ""
                : integer
                  ? Number(e.target.value)
                  : e.target.value;
            t ? setT({ ...t, [key]: v }) : setP({ ...p, [key]: v });
          }}
        />
      </Field>
    );
  };
  return (
    <Dialog
      title={
        (initial === "team" ? "Правила отпусков" : initial.name) + " · " + year
      }
      busy={busy}
      error=""
      close={close}
    >
      <form
        className="lp-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(
            (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
              "publish",
          );
        }}
      >
        {t && initial !== "team" ? (
          <>
            {initial.balance && <Totals b={initial.balance} />}
            <Field label="Как рассчитывать дни отпуска">
              <Select
                value={t.contract}
                onChange={(e) =>
                  setT({ ...t, contract: e.target.value as Terms["contract"] })
                }
              >
                {Object.entries(contracts).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            {["hourly", "fixed"].includes(t.contract) && (
              <>
                <Field label="Дата начала работы">
                  <StudioInput
                    type="date"
                    value={t.hired ?? ""}
                    max={year + "-12-31"}
                    onChange={(e) =>
                      setT({ ...t, hired: e.target.value || null })
                    }
                  />
                </Field>
                <div className="lp-grid">
                  {field("vacation", true)}
                  {field("sick", true)}
                  {field("monthly", true)}
                  {field("wait", true, true)}
                </div>
                <div className="lp-grid">
                  {(["paid", "holidays_paid"] as const).map((k) => (
                    <Field key={k} label={captions[k]}>
                      <Select
                        value={String(t[k])}
                        onChange={(e) =>
                          setT({
                            ...t,
                            [k]:
                              e.target.value === "null"
                                ? null
                                : e.target.value === "true",
                          })
                        }
                      >
                        <option value="null">По правилам</option>
                        <option value="true">Да</option>
                        <option value="false">Нет</option>
                      </Select>
                    </Field>
                  ))}
                </div>
                <p>
                  Суммарная поправка за год в днях. Минус уменьшает лимит, плюс
                  увеличивает его. Учитывайте только отсутствия, которых нет в
                  Estimate.
                </p>
                <div className="lp-grid">
                  {field("vacation_delta")}
                  {field("sick_delta")}
                </div>
                <Field label="Комментарий для сотрудника">
                  <textarea
                    maxLength={1000}
                    rows={3}
                    value={t.agreement}
                    onChange={(e) => setT({ ...t, agreement: e.target.value })}
                  />
                </Field>
              </>
            )}
          </>
        ) : (
          <>
            <p>
              {p.published
                ? `После сохранения общие правила на ${year} год изменятся для всей команды. Индивидуальные настройки сотрудников сохранятся.`
                : "Сохраните проект, чтобы проверить правила без изменения балансов. Примените правила, когда они будут готовы для всей команды."}
            </p>
            <section className="lp-part">
              <h3>Лимиты на год, дней</h3>
              <div className="lp-grid">
                {field("fixed")}
                {field("hourly")}
                {field("sick")}
                {field("hourly_sick")}
              </div>
            </section>
            <section className="lp-part">
              <h3>Начисление и использование</h3>
              <div className="lp-grid">
                {field("monthly")}
                {field("wait", false, true)}
                {field("month_limit", true)}
                {field("consecutive", false, true)}
                {field("certificate", false, true)}
              </div>
            </section>
            <section className="lp-part">
              <h3>За сколько дней подать заявку</h3>
              <div className="lp-grid">
                {field("short_notice", false, true)}
                {field("medium_notice", false, true)}
                {field("long_notice", false, true)}
              </div>
            </section>
            <section className="lp-part">
              <h3>Доступные виды отсутствия</h3>
              <div className="lp-tags">
                {(Object.keys(leaveTypes) as LeaveType[]).map((k) => (
                  <button
                    type="button"
                    key={k}
                    aria-pressed={p.enabled.includes(k)}
                    onClick={() =>
                      setP({
                        ...p,
                        enabled: p.enabled.includes(k)
                          ? p.enabled.filter((i) => i !== k)
                          : [...p.enabled, k],
                      })
                    }
                  >
                    {leaveTypes[k]}
                  </button>
                ))}
              </div>
              <label className="lp-check">
                <input
                  type="checkbox"
                  checked={p.half_days}
                  onChange={(e) => setP({ ...p, half_days: e.target.checked })}
                />
                Разрешить заявки на половину дня
              </label>
            </section>
            <section className="lp-part">
              <h3>Выходные и праздники</h3>
              <div className="lp-tags">
                {weekdays.map((label, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={p.weekends.includes(i)}
                    onClick={() =>
                      setP({
                        ...p,
                        weekends: p.weekends.includes(i)
                          ? p.weekends.filter((d) => d !== i)
                          : [...p.weekends, i],
                      })
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
              <Field label="Праздники компании">
                <StudioInput
                  type="date"
                  min={year + "-01-01"}
                  max={year + "-12-31"}
                  value={day}
                  onChange={(e) => setDay(e.target.value)}
                />
              </Field>
              <div className="lp-tags">
                <button
                  type="button"
                  disabled={!day || p.holidays.includes(day)}
                  onClick={() => {
                    setP({ ...p, holidays: [...p.holidays, day].sort() });
                    setDay("");
                  }}
                >
                  <Plus size={15} />
                  Добавить дату
                </button>
                {p.holidays.map((d) => (
                  <button
                    type="button"
                    key={d}
                    onClick={() =>
                      setP({
                        ...p,
                        holidays: p.holidays.filter((x) => x !== d),
                      })
                    }
                  >
                    {previewDate(d)}
                    <X size={14} />
                  </button>
                ))}
              </div>
            </section>
            <Field label="Дополнительные правила для сотрудников">
              <textarea
                rows={4}
                maxLength={2800}
                value={p.notes}
                onChange={(e) => setP({ ...p, notes: e.target.value })}
              />
            </Field>
          </>
        )}
        <Field label="Что изменилось и почему">
          <textarea
            rows={2}
            maxLength={500}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <div className="ep-form-footer">
          {err && (
            <div className="ep-feedback ep-feedback--error" role="alert">
              {err}
            </div>
          )}
          <button
            type="button"
            className="ep-button"
            disabled={busy}
            onClick={close}
          >
            Отмена
          </button>
          <button
            type="submit"
            className="ep-button ep-button--primary"
            disabled={busy}
          >
            {t
              ? "Сохранить"
              : p.published
                ? "Сохранить для команды"
                : "Сохранить проект"}
          </button>
          {!t && !p.published && (
            <button
              type="submit"
              className="ep-button"
              value="publish"
              disabled={busy}
            >
              Применить для команды
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}

function add(day: string, delta: number) {
  return new Date(Date.parse(day + "T12:00Z") + delta * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function requestedDays(
  d: Profile | undefined,
  start: string,
  end: string,
  half: boolean,
) {
  if (!d?.balance || start > end || !start || !end) return null;
  if (start.slice(0, 4) !== end.slice(0, 4))
    return { days: null, returning: "" };
  const duty = (v: string) => {
    const day = (new Date(v + "T12:00Z").getUTCDay() + 6) % 7;
    return !d.policy.weekends.includes(day) && !d.policy.holidays.includes(v);
  };
  let count = 0;
  for (let day = start; day <= end; day = add(day, 1)) if (duty(day)) count++;
  let returning = add(end, 1);
  while (duty(returning) === false) returning = add(returning, 1);
  return { days: half ? count / 2 : count, returning };
}
