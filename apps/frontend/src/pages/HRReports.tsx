import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  UserPlus,
  Send,
  MessagesSquare,
  CheckCheck,
  Clock3,
  Video,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { request, errorMessage } from "../lib/api";
import { useHRStatuses, defaultStatuses, statusLabel } from "../lib/hrStatuses";
import { WorkspaceTabs } from "../components/WorkspaceTabs";
import { channels } from "../components/IntakeControls";
import Select from "../components/Select";
import DatePicker from "../components/sales/DatePicker";
import { Loading, ErrorNotice } from "../components/ui";
import ChartCopy from "../components/ChartCopy";
import "./hr-preview.css";
import "./hr-reports.css";
const metrics = [
  "new",
  "sent",
  "replied",
  "processed",
  "waiting",
  "interviews",
] as const;
type Metric = (typeof metrics)[number];
type Row = { key: string } & Record<Metric, number>;
type Report = {
  totals: Record<Metric, number>;
  daily: Row[];
  vacancies: Row[];
  sources: Row[];
  stages: Row[];
  jobs: { id: string; name: string }[];
  channels: string[];
};
const icons = [UserPlus, Send, MessagesSquare, CheckCheck, Clock3, Video];
const colors = [
  "#252421",
  "#b65524",
  "#47699b",
  "#735188",
  "#a57a29",
  "#037979",
];
function day(key: string, delta: number) {
  const date = new Date(key + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}
const kyiv = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv" }).format(
    new Date(),
  );
export default function HRReports() {
  const { language } = useI18n(),
    { user } = useAuth(),
    ru = language === "ru",
    s = (a: string, b: string) => (ru ? a : b);
  const labels = [
    s("Новые кандидаты", "New applicants"),
    s("Написали", "Contacted"),
    s("Ответили", "Replied"),
    s("Обработано", "Processed"),
    s("Без обработки", "Unprocessed"),
    s("Прошли интервью", "Completed interviews"),
  ];
  const label = (m: Metric) => labels[metrics.indexOf(m)];
  const [preset, pick] = useState(7),
    [from, setFrom] = useState(day(kyiv(), -6)),
    [to, setTo] = useState(kyiv()),
    [job, choose] = useState(""),
    [source, filter] = useState(""),
    [chosen, set] = useState<Metric[]>(["new", "sent", "replied"]),
    [hover, point] = useState(-1);
  const today = kyiv(),
    start = preset === -1 ? from : day(today, preset === 0 ? -1 : 1 - preset),
    end = preset === -1 ? to : preset === 0 ? day(today, -1) : today;
  const valid = !!start && !!end && start <= end && day(start, 365) >= end;
  const params = new URLSearchParams({ start, end });
  if (job) params.set("vacancy", job);
  if (source) params.set("channel", source);
  const report = useQuery({
    queryKey: ["hr-report", user?.id, params.toString()],
    queryFn: ({ signal }) =>
      request<Report>("/hr/reports?" + params, { signal }),
    enabled: valid,
    retry: false,
    staleTime: 15000,
    refetchInterval: 60000,
  });
  const statuses = useHRStatuses(),
    d = report.data;
  const date = (key: string) => key.split("-").reverse().join(".");
  const sourceName = (key: string) =>
    key === "manual"
      ? s("Вручную", "Manual")
      : key === "other"
        ? s("Другое", "Other")
        : channels[key] || key;
  const jobName = (id: string) => d?.jobs.find((j) => j.id === id)?.name || id;
  const context = [
    date(start) + " – " + date(end),
    s("Киев", "Kyiv"),
    job && jobName(job),
    source && sourceName(source),
  ]
    .filter(Boolean)
    .join("  /  ");
  const peak = (rows: Row[]) =>
    Math.max(1, ...rows.map((r) => Math.max(...chosen.map((m) => r[m]))));
  const title = s("Динамика по дням", "Daily activity");
  const data = d?.daily || [],
    max = peak(data);
  const pos = (i: number) =>
    data.length === 1 ? 400 : 20 + (760 * i) / (data.length - 1);
  const y = (v: number) => 186 - (160 * v) / max;
  const groups = (title: string, rows: Row[], name: (v: string) => string) => {
    const sorted = [...rows]
      .sort((a, b) => b[chosen[0]] - a[chosen[0]])
      .filter((r) => chosen.some((m) => r[m]));
    const high = peak(sorted);
    return (
      <section className="hrr-panel">
        <ChartCopy title={title} period={context}>
          <h2 data-copy-title="">{title}</h2>
          {legend}
          {sorted.map((row) => (
            <div
              key={row.key}
              className="hrr-row"
              tabIndex={0}
              title={chosen.map((m) => label(m) + " " + row[m]).join(" / ")}
            >
              <strong>{name(row.key)}</strong>
              {chosen.map((m) => (
                <div className="hrr-track" key={m}>
                  <div>
                    <i
                      style={{
                        width: (100 * row[m]) / high + "%",
                        background: colors[metrics.indexOf(m)],
                      }}
                    />
                  </div>
                  <b>{row[m]}</b>
                </div>
              ))}
            </div>
          ))}
          {!sorted.length && (
            <p>
              {s("По выбранным метрикам нет событий", "No matching events")}
            </p>
          )}
        </ChartCopy>
      </section>
    );
  };
  const legend = (
    <div className="hrr-legend">
      {chosen.map((m) => (
        <span key={m}>
          <i style={{ background: colors[metrics.indexOf(m)] }} />
          {label(m)}
        </span>
      ))}
    </div>
  );
  const list = (i: number) =>
    chosen.map((m) => label(m) + " " + data[i][m]).join(" / ");
  return (
    <div className="hrp-workspace hrr">
      <header className="hrp-header">
        <h1>{s("Отчёты HR", "HR reports")}</h1>
      </header>
      <WorkspaceTabs />
      <div className="hrr-filters">
        <div className="hrr-period">
          {[1, 0, 7, 30, -1].map((p, i) => (
            <button
              key={p}
              aria-pressed={preset === p}
              onClick={() => {
                pick(p);
                point(-1);
              }}
            >
              {
                (ru
                  ? ["Сегодня", "Вчера", "7 дней", "30 дней", "Период"]
                  : ["Today", "Yesterday", "7 days", "30 days", "Custom"])[i]
              }
            </button>
          ))}
        </div>
        {preset === -1 && (
          <>
            <DatePicker
              label={s("От", "From")}
              limit={today}
              value={from}
              onChange={setFrom}
            />
            <DatePicker
              label={s("До", "To")}
              limit={today}
              value={to}
              onChange={setTo}
            />
          </>
        )}
        <Select
          value={job}
          aria-label={s("Вакансия", "Vacancy")}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">{s("Все вакансии", "All vacancies")}</option>
          {d?.jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.name}
            </option>
          ))}
        </Select>
        <Select
          value={source}
          aria-label={s("Источник", "Source")}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">{s("Все источники", "All sources")}</option>
          {d?.channels.map((c) => (
            <option key={c} value={c}>
              {sourceName(c)}
            </option>
          ))}
        </Select>
      </div>
      {!valid ? (
        <p>{s("Выберите период до 366 дней", "Choose up to 366 days")}</p>
      ) : report.isError ? (
        <ErrorNotice retry={() => void report.refetch()}>
          {errorMessage(report.error)}
        </ErrorNotice>
      ) : !d ? (
        <Loading />
      ) : (
        <>
          <div className="hrr-metrics">
            {metrics.map((m, i) => {
              const Icon = icons[i],
                on = chosen.includes(m);
              return (
                <button
                  aria-pressed={on}
                  key={m}
                  style={{ borderColor: on ? colors[i] : "transparent" }}
                  onClick={() =>
                    set(
                      on
                        ? chosen.length === 1
                          ? chosen
                          : chosen.filter((v) => v !== m)
                        : [...chosen, m],
                    )
                  }
                >
                  <Icon size={19} style={{ color: colors[i] }} />
                  <b>{d.totals[m]}</b>
                  <span>{label(m)}</span>
                </button>
              );
            })}
          </div>
          <details>
            <summary>
              {s("Как считаются показатели", "How metrics work")}
            </summary>
            {s(
              "Нажмите карточку для выбора метрики. Единица учёта — анкета на вакансию, включая скрытые. Новые — по дате добавления в Estimate. Обработка новых — текущий этап изменён с начального либо есть отправленное письмо. Письма, ответы и завершённые видео — по дате события, включая старые анкеты. Повторные письма одного кандидата считаются один раз за период и один раз за день. Этапы показаны на сегодня.",
              "Click cards to select metrics. Each application counts once, including hidden applications. New means added to Estimate in the period. Processed means new applicants now past the initial stage or emailed. Sent emails, incoming replies and finished videos count on their event dates for all applicants, once per day and once per period. Stages are current.",
            )}
          </details>
          <section className="hrr-panel">
            <ChartCopy
              title={title}
              period={context}
              values={data
                .map(
                  (r) =>
                    date(r.key).slice(0, 5) +
                    "  " +
                    chosen.map((m) => r[m]).join("/"),
                )
                .join("   ·   ")}
            >
              <h2 data-copy-title="">{title}</h2>
              <p data-copy-title="">{context}</p>
              {legend}
              <div className="hrr-plot" onMouseLeave={() => point(-1)}>
                <svg
                  viewBox="0 0 800 210"
                  preserveAspectRatio="none"
                  aria-label={title}
                  role="img"
                >
                  {[0, 0.5, 1].map((p) => (
                    <line
                      x1="20"
                      x2="780"
                      key={p}
                      y1={y(max * p)}
                      y2={y(max * p)}
                      stroke="#eae7e5"
                      strokeDasharray="4 4"
                    />
                  ))}
                  {chosen.map((m) => (
                    <g key={m} stroke={colors[metrics.indexOf(m)]} fill="white">
                      <polyline
                        points={data
                          .map((r, i) => pos(i) + "," + y(r[m]))
                          .join(" ")}
                        fill="none"
                        strokeWidth={2.4}
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                      {data.map((r, i) =>
                        data.length <= 31 || i === hover ? (
                          <circle
                            key={i}
                            cx={pos(i)}
                            cy={y(r[m])}
                            r={i === hover ? 5 : 3}
                            strokeWidth="2"
                          />
                        ) : null,
                      )}
                    </g>
                  ))}
                </svg>
                <span>{max}</span>
                <span>0</span>
                <div className="hrr-hits">
                  {data.map((r, i) => (
                    <button
                      key={i}
                      onFocus={() => point(i)}
                      onMouseEnter={() => point(i)}
                      onClick={() => point(i)}
                      onBlur={() => point(-1)}
                      aria-label={date(r.key) + " " + list(i)}
                    />
                  ))}
                </div>
                {data[hover] && (
                  <div
                    role="tooltip"
                    style={{
                      left: Math.max(0, Math.min(100, pos(hover) / 8)) + "%",
                      transform: "translateX(-" + pos(hover) / 8 + "%)",
                    }}
                  >
                    <strong>{date(data[hover].key)}</strong>
                    {chosen.map((m) => (
                      <div key={m}>
                        {label(m)} <b>{data[hover][m]}</b>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="hrr-dates">
                {data
                  .filter(
                    (r, i) =>
                      !i ||
                      i === data.length - 1 ||
                      i === Math.floor(data.length / 2),
                  )
                  .map((r) => (
                    <span key={r.key}>{date(r.key)}</span>
                  ))}
              </div>
            </ChartCopy>
          </section>
          <div className="hrr-grid">
            {groups(s("Вакансии", "Vacancies"), d.vacancies, jobName)}
            {groups(s("Источники", "Sources"), d.sources, sourceName)}
            {groups(s("Текущие этапы", "Current stages"), d.stages, (key) =>
              key === "sheet"
                ? s("Из таблицы", "Imported")
                : statusLabel(statuses.data || defaultStatuses, key, language),
            )}
          </div>
        </>
      )}
    </div>
  );
}
