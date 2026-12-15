import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarRange,
  ChartNoAxesCombined,
  UsersRound,
  ChartBarDecreasing,
  ClipboardCheck,
  MessageCircle,
  RefreshCw,
  FileText,
  Info,
  CircleAlert,
  ChevronRight,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { request } from "../lib/api";
import { useSalesText } from "../components/sales/shared";
import { Activity, Strip, Team, Bars } from "../components/crm/Charts";
import { Drawer, RecordItem, type View } from "../components/crm/Details";
import {
  today,
  offset,
  date,
  duration,
  label,
  num,
  pct,
  personName,
  partial,
  type Report,
  type Open,
  type PanelProps,
} from "../components/crm/model";
import "./crm-reports.css";

export default function CRMReports() {
  const { user } = useAuth();
  return user?.crm_reports_enabled ? (
    <Workspace key={user.id} userId={user.id} />
  ) : (
    <Navigate to="/" replace />
  );
}
function Workspace({ userId }: { userId: string }) {
  const s = useSalesText();
  const [tab, select] = useState(0),
    [days, range] = useState(1),
    [now, setNow] = useState(today);
  const [from, setFrom] = useState(now),
    [to, setTo] = useState(now);
  const [person, choose] = useState(""),
    [source, setSource] = useState(""),
    [pipeline, setPipe] = useState("");
  const [view, show] = useState<View | null>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(today()), 30000);
    return () => clearInterval(id);
  }, []);
  const first =
    days === -1
      ? from
      : days === 0
        ? "1970-01-01"
        : days === -2
          ? offset(now, -1)
          : days === 31
            ? now.slice(0, 8) + "01"
            : offset(now, 1 - days);
  const last = days === -1 ? to : days === -2 ? offset(now, -1) : now;
  const valid =
    !!first && !!last && first <= last && last <= now && first >= "1970-01-01";
  const query = new URLSearchParams({
    first,
    last,
    person,
    pipeline,
    source,
  }).toString();
  const res = useQuery({
    queryKey: ["crm", userId, query],
    queryFn: ({ signal }) =>
      request<Report>("/crm-reports?" + query, { signal }, 90000),
    enabled: valid,
    refetchInterval: view ? false : days === 0 ? 300000 : 30000,
    staleTime: 12000,
  });
  const r = res.data;
  const [options, remember] = useState<Report>();
  useEffect(() => {
    if (r) remember(r);
  }, [r]);
  const lookups = r || options;
  const open: Open = (metric, id = person) => show({ metric, person: id });
  const sections = [
    s("Обзор", "Overview"),
    s("Менеджеры", "Managers"),
    s("Воронка", "Pipeline"),
    s("Проверка карточек", "Card checks"),
    s("Общение", "Conversations"),
  ];
  const dates = [
    s("Сегодня", "Today"),
    s("Вчера", "Yesterday"),
    s("7 дней", "7 days"),
    s("30 дней", "30 days"),
    s("Этот месяц", "This month"),
    s("Всё время", "All time"),
    s("Период", "Custom"),
  ];
  const period =
    days === 0
      ? dates[5]
      : valid
        ? (first === last ? "" : date(first, s, false) + " – ") +
          date(last, s, false)
        : "";
  const props = r && { r, s, open };
  const focus = (id: string) => {
    choose(id);
    select(1);
    window.scrollTo({ top: 0 });
  };
  return (
    <div className="crm cr-page">
      <header className="cr-header">
        <h1>{s("Отчёты CRM", "CRM reports")}</h1>
        <button
          className="cr-status"
          disabled={!r}
          onClick={() => open("method")}
        >
          <i className={r && partial(r) ? "cr-pending" : ""} />
          {r?.meta.last
            ? new Date(r.meta.last).toLocaleTimeString("en-GB", {
                timeZone: "America/New_York",
                hour: "2-digit",
                minute: "2-digit",
              })
            : "—"}{" "}
          NY <Info size={14} />
        </button>
        <div className="cr-actions">
          <button
            className="cr-btn"
            disabled={!valid || res.isFetching}
            aria-label={s("Обновить", "Refresh")}
            onClick={() => res.refetch()}
          >
            <RefreshCw size={16} />
          </button>
          <button
            className="cr-btn cr-primary"
            disabled={!r}
            onClick={() => open("report")}
          >
            <FileText size={16} />
            {s("Сформировать отчёт", "Create report")}
          </button>
        </div>
      </header>
      <nav className="cr-tabs" aria-label={s("Отчёты CRM", "CRM reports")}>
        {sections.map((x, i) => {
          const Icon = [
            ChartNoAxesCombined,
            UsersRound,
            ChartBarDecreasing,
            ClipboardCheck,
            MessageCircle,
          ][i];
          return (
            <button
              key={i}
              aria-current={tab === i ? "page" : undefined}
              onClick={() => select(i)}
            >
              <Icon size={16} />
              {x}
            </button>
          );
        })}
      </nav>
      <div className="cr-filters">
        <div className="cr-range">
          {dates.map((x, i) => {
            const n = [1, -2, 7, 30, 31, 0, -1][i];
            return (
              <button
                key={n}
                aria-pressed={days === n}
                onClick={() => range(n)}
              >
                {n === -1 && <CalendarRange size={14} />}
                {x}
              </button>
            );
          })}
        </div>
        {days === -1 && (
          <div className="cr-dates">
            <input
              type="date"
              aria-label={s("От", "From")}
              value={from}
              max={now}
              onChange={(e) => setFrom(e.target.value)}
            />
            –
            <input
              type="date"
              aria-label={s("До", "Through")}
              value={to}
              max={now}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
        )}
        <div className="cr-selects">
          <select
            aria-label={s("Менеджер", "Manager")}
            value={person}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{s("Все менеджеры", "All managers")}</option>
            {lookups &&
              [...new Set([...Object.keys(lookups.people), "unknown", person])]
                .filter(Boolean)
                .sort((a, b) =>
                  personName(lookups, a, s).localeCompare(
                    personName(lookups, b, s),
                  ),
                )
                .map((id) => (
                  <option key={id} value={id}>
                    {personName(lookups, id, s)}
                  </option>
                ))}
          </select>
          <select
            aria-label={s("Воронка", "Pipeline")}
            value={pipeline}
            onChange={(e) => setPipe(e.target.value)}
          >
            <option value="">{s("Обе воронки", "Both pipelines")}</option>
            <option value="PIPELINE">{s("Основная", "Main pipeline")}</option>
            <option value="Cheap Leads PIPELINE">Cheap Leads</option>
          </select>
          <select
            aria-label={s("Источник", "Source")}
            value={source}
            onChange={(e) => setSource(e.target.value)}
          >
            <option value="">{s("Все источники", "All sources")}</option>
            {lookups?.sources.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </div>
      </div>
      {!valid ? (
        <p role="alert">
          {s("Проверьте даты периода", "Check the date range")}
        </p>
      ) : res.isError ? (
        <div role="alert">
          {s("Не удалось получить отчёт.", "Unable to load report.")}{" "}
          <button className="cr-btn" onClick={() => res.refetch()}>
            {s("Повторить", "Retry")}
          </button>
        </div>
      ) : !r || !props ? (
        <div className="cr-skeleton" role="status">
          <span>{s("Собираем события CRM…", "Loading CRM activity…")}</span>
        </div>
      ) : (
        <>
          {partial(r) && (
            <button className="cr-progress" onClick={() => open("method")}>
              <CircleAlert size={15} />
              {r.meta.errors.length
                ? s("Есть задержки синхронизации", "Synchronization delayed")
                : !r.meta.complete
                  ? s("Загружается архив", "Archive loading")
                  : s("Данные уточняются", "Partial data")}{" "}
              · {s("Проверить полноту", "Check coverage")}
              <ChevronRight size={15} />
            </button>
          )}
          {person && (
            <div className="cr-person">
              <strong>{personName(r, person, s)}</strong>
              <button onClick={() => choose("")}>
                {s("Показать всех", "Show all")}
              </button>
            </div>
          )}
          {(tab === 0 || tab === 1) && (
            <>
              <Strip
                {...props}
                keys={[
                  "leads",
                  "calls",
                  "reached",
                  "qualified",
                  "booked",
                  "messages",
                ]}
              />
              {tab === 0 && (
                <div className="cr-pair">
                  <Activity {...props} first={first} last={last} />
                  <Conversion {...props} />
                </div>
              )}
              <Team {...props} choose={focus} wide={tab === 1} />
              {tab === 1 && (
                <>
                  <div className="cr-pair">
                    <Activity {...props} first={first} last={last} />
                    <Conversion {...props} />
                  </div>
                  <Communications {...props} />
                </>
              )}
              <Alerts {...props} />
            </>
          )}
          {tab === 2 && <Pipeline {...props} />}
          {tab === 3 && (
            <>
              <Strip
                {...props}
                keys={["cards", "checked", "missing", "skipped", "issues"]}
              />
              <div className="cr-pair">
                <Bars
                  {...props}
                  title={s("Заполнение карточек", "Card completeness")}
                  keys={[
                    "missing",
                    "flag_missing",
                    "date_missing",
                    "skipped",
                    "unassigned",
                    "no_reason",
                  ]}
                  note={s(
                    "Текущее состояние карточек с событиями за период. Причины могут пересекаться.",
                    "Current state of active cards. Reasons may overlap.",
                  )}
                />
                <Alerts {...props} />
              </div>
            </>
          )}
          {tab === 4 && (
            <>
              <Strip
                {...props}
                keys={[
                  "dialogs",
                  "messages",
                  "incoming",
                  "waiting",
                  "callback",
                ]}
              />
              <Communications {...props} />
              <Alerts {...props} />
            </>
          )}
          <Drawer
            {...{ view, r, s, period, userId, query }}
            close={() => show(null)}
          />
        </>
      )}
    </div>
  );
}
function Conversion({ r, s, open }: PanelProps) {
  const t = r.totals;
  return (
    <section className="cr-panel cr-conversion">
      <h2>{s("Квалификация после дозвона", "Qualification after contact")}</h2>
      <button className="cr-ratio" onClick={() => open("converted")}>
        <strong>{pct(t.converted, t.reached)}</strong>
        <span>
          {num(t.converted)} {s("из", "of")} {num(t.reached)}{" "}
          {s("контактов", "contacts")}
        </span>
      </button>
      <div className="cr-meter">
        <i
          style={{
            transform: "scaleX(" + (t.converted || 0) / (t.reached || 1) + ")",
          }}
        />
      </div>
      {["reached", "converted"].map((k) => (
        <button className="cr-kv" key={k} onClick={() => open(k)}>
          {k === "converted"
            ? s("Из них квалифицировано", "Qualified after contact")
            : label(k, s, r)}
          <b>{num(t[k])}</b>
        </button>
      ))}
      <p>
        {s(
          "Уникальные контакты за период. Повторные звонки считаются один раз.",
          "Distinct contacts in the period. Repeat calls count once.",
        )}
      </p>
    </section>
  );
}
function Alerts({ r, s, open }: PanelProps) {
  return (
    <section className="cr-panel">
      <div className="cr-heading">
        <h2>{s("Где стоит проверить этап", "Stage review")}</h2>
        <button className="cr-btn" onClick={() => open("signals")}>
          {s("Все сигналы", "All signals")} · {num(r.totals.signals)}
        </button>
      </div>
      {r.alerts.length ? (
        <div className="cr-alerts">
          {r.alerts.map((h, i) => (
            <RecordItem key={i} {...{ h, r, s }} />
          ))}
        </div>
      ) : (
        <p>
          {s(
            "За выбранный период расхождений по тексту не найдено.",
            "No matching text signals for this period.",
          )}
        </p>
      )}
    </section>
  );
}
function Pipeline(p: PanelProps) {
  const { r, s } = p;
  return (
    <>
      <Strip
        {...p}
        keys={["leads", "qualified", "design", "project", "lost"]}
      />
      <div className="cr-pair">
        <Bars
          {...p}
          title={s("Судьба новых сделок", "New deal outcomes")}
          note={s(
            "Доля созданных в периоде сделок, достигших этапа к концу периода. Пропущенные этапы не добавляем.",
            "Share of new deals reaching each stage by period end. Skipped stages are not inferred.",
          )}
          base="leads"
          keys={[
            "leads",
            "cohort_qualified",
            "cohort_design_appt",
            "cohort_design",
            "cohort_project",
            "cohort_deposit",
          ]}
        />
        <Bars
          {...p}
          title={s("Движение по этапам", "Stage activity")}
          note={s(
            "Первый известный переход каждой сделки, включая созданные раньше.",
            "First known entry by deal, including older deals.",
          )}
          keys={[
            "scheduled_call",
            "qualified",
            "design_appt",
            "design",
            "project_appt",
            "project",
            "deposit",
            "lost",
            "abandoned",
            "reopened",
          ]}
        />
      </div>
      <Bars
        {...p}
        title={s(
          "Где сейчас сделки с активностью",
          "Current stages of active deals",
        )}
        keys={[...r.stages]
          .sort((a, b) => r.totals[b.key] - r.totals[a.key])
          .map((a) => a.key)}
      />
    </>
  );
}
function Communications(p: PanelProps) {
  const { s, r, open } = p;
  return (
    <>
      <section className="cr-panel">
        <div className="cr-heading">
          <h2>{s("Переписки", "Conversations")}</h2>
          <button onClick={() => open("replies")}>
            {s("Медиана ответа", "Median reply")} · {duration(r.totals.median)}
          </button>
        </div>
        <p>
          {s(
            "От первого входящего до ручного ответа в той же переписке за период. Автоматизация не закрывает ожидание.",
            "First incoming message to a manual reply in the period. Automated messages do not count as replies.",
          )}
        </p>
        <div className="cr-grid">
          {[
            "dialogs",
            "incoming",
            "messages",
            "waiting",
            "comments",
            "internal",
            "automated",
            "unverified",
            ...Object.keys(r.totals).filter((k) => k.startsWith("channel_")),
          ].map((k) => (
            <button className="cr-kv" key={k} onClick={() => open(k)}>
              {label(k, s, r)}
              <b>{num(r.totals[k])}</b>
            </button>
          ))}
        </div>
      </section>
      <div className="cr-pair">
        <Bars
          {...p}
          title={s("Телефония", "Phone activity")}
          note={
            s("Суммарное время соединений", "Total connected time") +
            " · " +
            duration(r.totals.seconds)
          }
          keys={[
            "calls",
            "connections",
            "unconfirmed",
            "inbound_calls",
            "missed",
            "callback",
            "robot_calls",
          ]}
        />
        <Bars
          {...p}
          title={s("Записи в календаре", "Calendar bookings")}
          note={s(
            "Записи и их типы — по дате создания. Посещение и отмена — по дате встречи.",
            "Bookings by creation date. Attendance and cancellations by scheduled date.",
          )}
          keys={[
            "booked",
            "meeting",
            "phone_booking",
            "other_booking",
            "scheduled",
            "attended",
            "noshow",
            "cancelled",
          ]}
        />
      </div>
    </>
  );
}
