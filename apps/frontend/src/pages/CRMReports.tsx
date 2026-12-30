import MetricIcon from "../components/MetricIcon";
import { ReportChart, timeline, type Series } from "../components/crm/Charts";
import { Pair } from "../components/StableLabel";
import Select from "../components/Select";
import DatePicker from "../components/sales/DatePicker";
import { Filter } from "../components/crm/Filter";
import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarRange,
  X,
  RefreshCw,
  FileText,
} from "../components/StudioIcons";
import { useAuth } from "../lib/auth";
import {
  reportQuery,
  reportScope,
  marketingPeriod,
  marketingQuery,
} from "../components/crm/reportQuery";
import { useSalesText } from "../components/sales/shared";
import { Activity, Strip, Team, Bars } from "../components/crm/Charts";
import {
  Drawer,
  RecordItem,
  recordKey,
  type View,
} from "../components/crm/Details";
import {
  today,
  offset,
  date,
  duration,
  elapsed,
  label,
  labels,
  num,
  pct,
  personName,
  stamp,
  timeHint,
  pipelineLabel,
  type Report,
  type Open,
  type PanelProps,
} from "../components/crm/model";
import "./crm-reports.css";
import { Marketing } from "../components/crm/Marketing";
import { initialFilters } from "../components/crm/marketingModel";

export default function CRMReports() {
  const { user } = useAuth();
  return user?.crm_reports_enabled ? (
    <Workspace key={reportScope(user)} userId={reportScope(user)} />
  ) : (
    <Navigate to="/" replace />
  );
}
const overviewMetrics = [
  "leads",
  "calls",
  "reached",
  "qualified",
  "booked",
  "messages",
];
const reportMetrics = [
  overviewMetrics,
  overviewMetrics,
  ["leads", "qualified", "design", "project", "lost"],
  ["cards", "checked", "missing", "skipped", "issues"],
  ["dialogs", "messages", "incoming", "waiting", "callback"],
];

function ReportLoading({
  tab,
  s,
}: {
  tab: number;
  s: Parameters<typeof labels>[0];
}) {
  const text = labels(s);
  return (
    <div
      className="pulse-loading sk-root cr-loading"
      role="status"
      aria-label={s("Загрузка отчёта", "Loading report")}
      data-layout="chart"
    >
      <div className="cr-strip" aria-hidden="true">
        {reportMetrics[tab].map((key) => (
          <button
            type="button"
            key={key}
            disabled
            className="pulse-ghost pulse-metric"
          >
            <MetricIcon metric={key} />
            <span>{text[key]}</span>
            <strong>
              <i className="sk-mark sk-total" />
            </strong>
          </button>
        ))}
      </div>
      {tab === 0 ? (
        <div className="cr-pair">
          <div className="pulse-ghost pulse-bars" />
          <div className="pulse-ghost pulse-ring" />
        </div>
      ) : tab === 2 ? (
        <div className="cr-pair">
          <div className="pulse-ghost" />
          <div className="pulse-ghost" />
        </div>
      ) : tab === 3 ? (
        <div className="cr-checks">
          <div className="pulse-ghost" />
        </div>
      ) : (
        <div className={tab === 4 ? "pulse-ghost sk-replies" : "pulse-ghost"} />
      )}
    </div>
  );
}
function Workspace({ userId }: { userId: string }) {
  const s = useSalesText();
  const preview = useAuth().user?.crm_reports_enabled === true;
  const [search, setSearch] = useSearchParams();
  const [otherTab, setOther] = useState(0);
  const tab = search.get("tab") === "marketing" ? 5 : otherTab;
  const [marketingFilters, setMarketing] = useState(initialFilters);
  function select(next: number) {
    if (next !== 5) setOther(next);
    if (tab === 5 || next === 5) {
      const params = new URLSearchParams(search);
      if (next === 5) params.set("tab", "marketing");
      else params.delete("tab");
      setSearch(params, { replace: true });
    }
  }
  const [days, range] = useState(1),
    [now, setNow] = useState(today);
  const [from, setFrom] = useState(now),
    [to, setTo] = useState(now);
  const [people, choose] = useState<string[]>([]),
    [sources, setSources] = useState<string[]>([]),
    [pipeline, setPipe] = useState("");
  const [metrics, setMetrics] = useState(["calls"]);
  const [time, toggle] = useState(false);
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
  const params = new URLSearchParams({ first, last, pipeline });
  for (const person of [...people].sort()) params.append("person", person);
  for (const source of [...sources].sort()) params.append("source", source);
  const query = params.toString();
  // Marketing filters managers locally. Keep the same result when only
  // the manager selection changes, including on the data quality tab.
  const marketParams = new URLSearchParams(params);
  marketParams.delete("person");
  const refresh = useRef(false);
  const res = useQuery({
    ...reportQuery(userId, query, preview, refresh),
    refetchOnWindowFocus: last === now,
    enabled: valid && tab !== 5,
    refetchInterval: !preview
      ? view
        ? false
        : days === 0
          ? 300000
          : 30000
      : last < now || view?.metric === "report"
        ? false
        : days === 0 || Date.parse(last) - Date.parse(first) > 90 * 86400000
          ? 90000
          : tab === 4 || view?.metric === "dialogs"
            ? 10000
            : 16000,
  });
  const reloadMarketing = useRef(false);
  const market = useQuery({
    ...marketingQuery(
      userId,
      tab === 3 ? marketParams.toString() : marketingPeriod(first, last),
      reloadMarketing,
    ),
    enabled: valid && (tab === 5 || tab === 3),
    refetchInterval: last === now ? (days === 0 ? 180000 : 60000) : false,
  });
  const active = tab === 5 ? market : res;
  const r = res.data;
  const [options, remember] = useState<Report>();
  useEffect(() => {
    if (r) remember(r);
  }, [r]);
  const lookups = r || options;
  const pipelines = lookups?.pipelines ?? [];
  useEffect(() => {
    if (pipeline && r?.pipelines && !r.pipelines.includes(pipeline))
      setPipe("");
  }, [pipeline, r]);
  const open: Open = (metric, id, bucket) =>
    show({ metric, person: id ? [id] : people, bucket });
  const filtered = !!(sources.length || pipeline || people.length);
  const managerOptions = lookups
    ? [...new Set([...Object.keys(lookups.people), "unknown", ...people])]
        .filter(Boolean)
        .map((value) => ({ value, label: personName(lookups, value, s) }))
        .sort((a, b) => a.label.localeCompare(b.label))
    : [];
  const sourceOptions = [
    ...new Set([...(lookups?.sources || []), ...sources]),
  ].map((value) => ({
    value,
    label: value === "—" ? s("Без источника", "Unknown source") : value,
  }));

  const sections = [
    ["Обзор", "Overview"],
    ["Менеджеры", "Managers"],
    ["Воронка", "Pipeline"],
    ["Проверка карточек", "Card checks"],
    ["Общение", "Conversations"],
    ["Маркетинг", "Marketing"],
  ];
  const presets = [1, -2, 7, 30, 31, 0, -1];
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
  const rankingPeriod = !preview
    ? undefined
    : [
        period,
        pipeline,
        ...sources.map(
          (v) => sourceOptions.find((opt) => opt.value === v)?.label || v,
        ),
      ]
        .filter(Boolean)
        .join(", ");
  const copyPeriod =
    rankingPeriod &&
    [rankingPeriod, ...people.map((id) => r && personName(r, id, s))]
      .filter(Boolean)
      .join(", ");
  const series = useMemo(
    () => (r && valid ? timeline(r, first, last) : []),
    [r, valid, first, last],
  );
  const props = r && {
    series,
    rankingPeriod,
    r,
    s,
    open,
    metrics,
    setMetrics,
    query,
    copyPeriod,
    review: (initial: string) =>
      show({ metric: "signals", person: people, initial }),
  };
  const focus = (id: string) => {
    toggle(true);
    choose([id]);
    select(1);
    window.scrollTo({ top: 0 });
  };
  return (
    <div className="crm cr-page">
      <header className="cr-header">
        <h1>
          <Pair ru="Отчёты CRM" en="CRM reports" />
        </h1>
        <div className="cr-actions">
          <button
            className="cr-btn cr-refresh"
            aria-busy={active.isFetching}
            disabled={!valid || active.isFetching}
            aria-label={s("Обновить", "Refresh")}
            onClick={() => {
              if (tab === 3 || tab === 5) {
                reloadMarketing.current = true;
                void market.refetch();
              }
              if (tab !== 5) {
                refresh.current = true;
                void res.refetch();
              }
            }}
          >
            <RefreshCw size={16} />
          </button>
          {tab !== 5 && (
            <button
              className="cr-btn cr-primary"
              disabled={!r || !valid}
              onClick={() => open("report")}
            >
              <FileText size={16} />
              <Pair ru="Сформировать отчёт" en="Create report" />
            </button>
          )}
        </div>
      </header>
      <nav className="cr-tabs" aria-label={s("Отчёты CRM", "CRM reports")}>
        {sections.map((x, i) => (
          <button
            key={x[1]}
            aria-current={tab === i ? "page" : undefined}
            onClick={() => select(i)}
          >
            <Pair ru={x[0]} en={x[1]} />
          </button>
        ))}
      </nav>
      <div className="cr-filters">
        <div className="cr-mobile-nav">
          <Select
            aria-label={s("Раздел", "Section")}
            value={tab}
            onChange={(e) => select(Number(e.target.value))}
          >
            {sections.map((title, i) => (
              <option key={title[1]} value={i}>
                {s(title[0], title[1])}
              </option>
            ))}
          </Select>
          <Select
            aria-label={s("Период", "Date range")}
            value={days}
            onChange={(e) => range(Number(e.target.value))}
          >
            {dates.map((title, i) => (
              <option key={title} value={presets[i]}>
                {title}
              </option>
            ))}
          </Select>
        </div>
        <div className="cr-range">
          {dates.map((x, i) => {
            const n = presets[i];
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
        {tab !== 5 && (
          <div className="cr-selects">
            <Filter
              label={s("Менеджеры", "Managers")}
              all={s("Все менеджеры", "All managers")}
              values={people}
              change={(ids) => {
                choose(ids);
                toggle(ids.length === 1);
              }}
              options={managerOptions}
            />
            <Select
              className={pipeline ? "cr-active" : ""}
              aria-label={s("Воронка", "Pipeline")}
              value={pipeline}
              onChange={(e) => setPipe(e.target.value)}
            >
              <option value="">{pipelineLabel("", s)}</option>
              {pipelines.map((name) => (
                <option value={name} key={name}>
                  {pipelineLabel(name, s)}
                </option>
              ))}
            </Select>
            <Filter
              label={s("Источники", "Sources")}
              all={s("Все источники", "All sources")}
              values={sources}
              change={setSources}
              options={sourceOptions}
            />
            {filtered && (
              <button
                className={preview ? "cr-reset cr-clear" : "cr-reset"}
                aria-label={s("Сбросить фильтры", "Clear filters")}
                title={s("Сбросить фильтры", "Clear filters")}
                onClick={() => {
                  choose([]);
                  toggle(false);
                  setPipe("");
                  setSources([]);
                }}
              >
                <X size={16} />
                {preview && s("Сбросить", "Reset")}
              </button>
            )}
          </div>
        )}
        {days === -1 && (
          <div className="cr-dates">
            <DatePicker
              label={s("С", "From")}
              value={from}
              limit={now}
              onChange={setFrom}
            />
            <DatePicker
              label={s("По", "To")}
              value={to}
              limit={now}
              onChange={setTo}
            />
          </div>
        )}
      </div>
      {tab !== 5 && preview && filtered && (
        <div className="cr-applied">
          {people.map((id) => (
            <button
              key={id}
              onClick={() => {
                const ids = people.filter((x) => x !== id);
                choose(ids);
                toggle(ids.length === 1);
              }}
            >
              {managerOptions.find((o) => o.value === id)?.label || id}
              <X size={13} />
            </button>
          ))}
          {sources.map((id) => (
            <button
              key={id}
              onClick={() => setSources(sources.filter((x) => x !== id))}
            >
              {sourceOptions.find((o) => o.value === id)?.label || id}
              <X size={13} />
            </button>
          ))}
          {pipeline && (
            <button onClick={() => setPipe("")}>
              {pipelineLabel(pipeline, s)}
              <X size={13} />
            </button>
          )}
        </div>
      )}
      {!valid ? (
        <p role="alert">
          {s("Проверьте даты периода", "Check the date range")}
        </p>
      ) : tab === 5 ? (
        <>
          {market.isError && (
            <p role="alert">
              {market.data
                ? s(
                    "Не удалось обновить отчёт. Показаны последние загруженные данные.",
                    "Refresh failed. Showing the last loaded report.",
                  )
                : s(
                    "Не удалось загрузить данные маркетинга.",
                    "Could not load marketing data.",
                  )}{" "}
              <button className="cr-btn" onClick={() => market.refetch()}>
                {s("Повторить", "Retry")}
              </button>
            </p>
          )}
          {(market.data || !market.isError) && (
            <Marketing
              data={market.data}
              period={period}
              filters={marketingFilters}
              change={setMarketing}
            />
          )}
        </>
      ) : res.isError && !r ? (
        <div role="alert">
          {s("Не удалось получить отчёт.", "Unable to load report.")}{" "}
          <button className="cr-btn" onClick={() => res.refetch()}>
            {s("Повторить", "Retry")}
          </button>
        </div>
      ) : !r || !props ? (
        <ReportLoading tab={tab} s={s} />
      ) : (
        <>
          {res.isError && (
            <p role="alert">
              {s(
                "Обновление не удалось. Показаны последние загруженные данные.",
                "Refresh failed. Showing the last available data.",
              )}
            </p>
          )}
          {(tab === 0 || tab === 1) && (
            <>
              <Strip {...props} keys={reportMetrics[0]} />
              {tab === 0 && (
                <div className="cr-pair">
                  <Activity
                    {...props}
                    first={first}
                    last={last}
                    time={time}
                    toggle={toggle}
                  />
                  <Conversion {...props} />
                </div>
              )}
              <Team {...props} choose={focus} wide={tab === 1} />
              {tab === 1 && (
                <>
                  <div className="cr-pair">
                    <Activity
                      {...props}
                      first={first}
                      last={last}
                      time={time}
                      toggle={toggle}
                    />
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
              <Strip {...props} keys={reportMetrics[3]} />
              <div className="cr-checks">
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
                {preview && r.team.some((m) => m.metrics.issues) && (
                  <section className="cr-panel">
                    <h2>
                      {s(
                        "Карточки на проверку по менеджерам",
                        "Deals to review by manager",
                      )}
                    </h2>
                    {r.team
                      .filter((m) => m.metrics.issues)
                      .sort((a, b) => b.metrics.issues - a.metrics.issues)
                      .map((m) => (
                        <button
                          className="cr-kv"
                          key={m.id}
                          onClick={() => open("issues", m.id)}
                        >
                          {personName(r, m.id, s)}
                          <b>{num(m.metrics.issues)}</b>
                        </button>
                      ))}
                  </section>
                )}
                <Alerts {...props} />
              </div>
              {(market.data || !market.isError) && (
                <Marketing
                  data={market.data}
                  period={period}
                  filters={{ ...initialFilters, pipeline: [], owner: people }}
                />
              )}
              {market.isError && (
                <p role="alert">
                  {s(
                    "Дополнительные проверки недоступны",
                    "Additional checks unavailable",
                  )}
                </p>
              )}
            </>
          )}
          {tab === 4 && (
            <>
              <Strip {...props} keys={reportMetrics[4]} />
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
function Conversion({ r, s, open, copyPeriod }: PanelProps) {
  const title = s("Квалификация после звонка", "Qualification after a call");
  const t = r.totals;
  return (
    <section className="cr-panel cr-conversion">
      <ReportChart title={title} period={copyPeriod || ""}>
        <h2 data-copy-control="">{title}</h2>
        <div className="cr-outcome">
          <button
            className="cr-ratio"
            onClick={() => open("converted")}
            aria-label={
              s("Квалифицированы", "Qualified") +
              " " +
              pct(t.converted, t.reached)
            }
          >
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <circle cx="50" cy="50" r="42" />
              <circle
                cx="50"
                cy="50"
                r="42"
                pathLength="100"
                strokeDasharray="100"
                strokeDashoffset={
                  100 - (t.reached ? (100 * (t.converted || 0)) / t.reached : 0)
                }
              />
            </svg>
            <strong>{pct(t.converted, t.reached)}</strong>
          </button>
          <div className="cr-breakdown">
            <button onClick={() => open("converted")}>
              <span>{s("Квалифицированы", "Qualified")}</span>
              <b>{num(t.converted)}</b>
            </button>
            <button onClick={() => open("unconfirmed_qualification")}>
              <span>{s("Не подтверждено", "Not confirmed")}</span>
              <b>{num(t.reached - (t.converted || 0))}</b>
            </button>
          </div>
        </div>
        {["calls", "connections", "reached"].map((k) => (
          <button className="cr-kv" key={k} onClick={() => open(k)}>
            {
              {
                calls: s("Попытки звонка", "Attempts"),
                connections: s("Соединения", "Connections"),
                reached: s("Уникальные контакты", "Unique contacts"),
              }[k]
            }
            <b>{num(t[k])}</b>
          </button>
        ))}
      </ReportChart>
    </section>
  );
}
function Alerts({
  r,
  s,
  open,
  query,
  review,
}: PanelProps & { query: string; review: (initial: string) => void }) {
  return (
    <section className="cr-panel">
      <div className="cr-heading">
        <h2>{s("Проверить этап сделки", "Stage review")}</h2>
        <button className="cr-btn" onClick={() => open("signals")}>
          {s("Все сигналы", "All signals")} <b>{num(r.totals.signals)}</b>
        </button>
      </div>
      {r.alerts.length ? (
        <div className="cr-alerts">
          {r.alerts.map((h, i) => (
            <RecordItem
              review={() => review(recordKey(h))}
              key={h.cid + h.at + i}
              {...{ h, r, s, query }}
            />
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
function Pipeline(p: PanelProps & { series: Series }) {
  const { r, s } = p;
  return (
    <>
      <Strip {...p} keys={reportMetrics[2]} />
      <div className="cr-pair">
        <Bars
          {...p}
          title={s("Результаты новых сделок", "New deal outcomes")}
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
  const preview = useAuth().user?.crm_reports_enabled === true;
  const { s, r, open } = p;
  return (
    <>
      <section className="cr-panel">
        <div className="cr-heading">
          <h2>{s("Скорость ответа", "Reply times")}</h2>
          {preview ? (
            <button className="cr-btn" onClick={() => open("method")}>
              {r.meta.last
                ? s("Проверка диалогов ", "Inbox checked ") +
                  stamp(r.meta.last, s)
                : s("Нет данных о проверке", "Check time unavailable")}
            </button>
          ) : (
            <button onClick={() => open("replies")}>
              {s("Медиана ответа", "Median reply")}{" "}
              {duration(r.totals.median)}
            </button>
          )}
        </div>
        <p>
          {s(
            "Переписки включают сообщения, звонки и заметки за период. Непрочитанные в CRM считаются отдельно.",
            "Conversations include messages, calls and notes in the period. CRM unread counts are separate.",
          )}{" "}
          {timeHint(s)}.
        </p>
        {preview && (
          <>
            <div className="cr-entries">
              {[
                [
                  "replies",
                  s("Медиана первого ответа", "Median first reply"),
                  elapsed(r.totals.median, s),
                ],
                [
                  "replies",
                  s("Среднее время ответа", "Average reply time"),
                  elapsed(r.totals.average, s),
                ],
                [
                  "waiting",
                  s("Диалоги без ответа", "Awaiting reply"),
                  num(r.totals.waiting),
                ],
                [
                  "longest",
                  label("longest", s, r),
                  elapsed(r.totals.longest, s),
                ],
                [
                  "unanswered",
                  label("unanswered", s, r),
                  num(r.totals.unanswered),
                ],
                [
                  "last_activity",
                  label("last_activity", s, r),
                  r.totals.last_activity
                    ? date(
                        new Date(r.totals.last_activity * 1000).toISOString(),
                        s,
                      )
                    : "—",
                ],
              ].map(([k, title, value]) => (
                <button className="cr-kv" key={title} onClick={() => open(k)}>
                  {title}
                  <b>{value}</b>
                </button>
              ))}
            </div>
          </>
        )}
        <p>
          {s(
            "Время ответа считаем до первого ручного сообщения менеджера. Автоответы не учитываем.",
            "Reply times measure the first manual response. Automated replies do not count.",
          )}
        </p>
        <div className="cr-grid">
          {[
            "incoming",
            "messages",
            ...(preview ? [] : ["waiting"]),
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
            " " +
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
