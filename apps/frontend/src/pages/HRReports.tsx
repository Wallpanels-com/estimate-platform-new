import ResumeReviews from "../components/ResumeReviews";
import CountUp from "../components/CountUp";
import { useState, useRef, useLayoutEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { post, request, errorMessage } from "../lib/api";
import { useHRStatuses, defaultStatuses, statusLabel } from "../lib/hrStatuses";
import { WorkspaceTabs } from "../components/WorkspaceTabs";
import { channels, SourceIcon } from "../components/IntakeControls";
import { Filter } from "../components/crm/Filter";
import { CandidateStatusMark } from "../components/HRStatusSelect";
import { scaleLinear } from "d3-scale";
import { line, curveMonotoneX } from "d3-shape";
import Select from "../components/Select";
import { RotateCcw, Pencil, Check, X, Plus } from "lucide-react";
import DatePicker from "../components/sales/DatePicker";
import { Loading, ErrorNotice } from "../components/ui";
import ChartCopy from "../components/ChartCopy";
import "./hr-preview.css";
import "./hr-reports.css";
const base = [
  "new",
  "sent",
  "replied",
  "processed",
  "waiting",
  "interviews",
] as const;
type Metric = (typeof base)[number] | `status:${string}` | "transitions";
type Row = { key: string } & Record<Metric, number>;
type Report = {
  totals: Record<Metric, number>;
  daily: Row[];
  vacancies: Row[];
  sources: Row[];
  stages: Row[];
  jobs: {
    id: string;
    name: string;
    count: number;
    muted: boolean;
    archived: boolean;
  }[];
  channels: string[];
  reviews: { source: string; quantity: number }[];
};
const icons = [UserPlus, Send, MessagesSquare, CheckCheck, Clock3, Video];
const colors = [
  "#252421",
  "#b65524",
  "#47699b",
  "#735188",
  "#a57a29",
  "#037979",
  "#b33f63",
  "#326c87",
  "#6c6031",
  "#7648a5",
  "#aa542f",
  "#436080",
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
  const client = useQueryClient();
  const cardKey = ["hr-report-cards", user?.id];
  const cards = useQuery({
    queryKey: cardKey,
    queryFn: ({ signal }) => request<string[]>("/hr/reports/cards", { signal }),
  });
  const [editing, edit] = useState(false);
  const statuses = useHRStatuses();
  const stagesList = statuses.data || defaultStatuses;
  const declined =
    stagesList.find((row) =>
      /^(отказано|отказ|отказали)$/i.test(row.name_ru.trim()),
    )?.key || stagesList.find((row) => row.key === "rejected")?.key;
  const saved = (cards.data || []).filter((k) => k !== declined);
  const metrics: Metric[] = [
    ...base,
    ...(declined ? [`status:${declined}` as const] : []),
    ...saved.map((k) => `status:${k}` as const),
  ];
  const color = (m: Metric) =>
    m === "transitions"
      ? colors[1]
      : colors[metrics.indexOf(m) % colors.length];
  const label = (m: Metric) =>
    m === "transitions"
      ? s("Кандидаты", "Applicants")
      : m.startsWith("status:")
        ? stageName(m.slice(7))
        : labels[metrics.indexOf(m)];
  const [preset, pick] = useState(7),
    [from, setFrom] = useState(day(kyiv(), -6)),
    [to, setTo] = useState(kyiv()),
    [jobs, choose] = useState<string[]>([]),
    [sources, filter] = useState<string[]>([]),
    [stages, setStages] = useState<string[]>([]),
    [expanded, expand] = useState<Record<string, boolean>>({}),
    [selection, set] = useState<Metric[]>(["new", "sent", "replied"]),
    [hover, point] = useState(-1);
  const active = selection.filter((m) => metrics.includes(m));
  const chosen: Metric[] = active.length ? active : ["new"];
  const save = useMutation({
    mutationFn: (keys: string[]) =>
      post<string[]>("/hr/reports/cards", { stages: keys }),
    onMutate: async () => {
      await client.cancelQueries({ queryKey: cardKey });
    },
    onSuccess: (keys) => {
      client.setQueryData(cardKey, keys);
      const added = keys.find((k) => !saved.includes(k));
      const keep = chosen.filter(
        (m) =>
          !m.startsWith("status:") ||
          m.slice(7) === declined ||
          keys.includes(m.slice(7)),
      );
      if (added) keep.push(`status:${added}`);
      set(keep.length ? keep : ["new"]);
      if (added || !keys.length) edit(false);
    },
  });
  const today = kyiv(),
    start = preset === -1 ? from : day(today, preset === 0 ? -1 : 1 - preset),
    end = preset === -1 ? to : preset === 0 ? day(today, -1) : today;
  const valid = !!start && !!end && start <= end && day(start, 365) >= end;
  const params = new URLSearchParams({ start, end });
  jobs.forEach((v) => params.append("vacancy", v));
  sources.forEach((v) => params.append("channel", v));
  stages.forEach((v) => params.append("stage", v));
  const report = useQuery({
    queryKey: ["hr-report", user?.id, params.toString()],
    queryFn: ({ signal }) =>
      request<Report>("/hr/reports?" + params, { signal }),
    enabled: valid,
    retry: 1,
    staleTime: 15000,
    refetchInterval: 60000,
  });
  const d = report.data;
  const lastData = useRef<Report>();
  useLayoutEffect(() => {
    if (d) lastData.current = d;
  }, [d]);
  const available = d || lastData.current;
  const stageName = (id: string) =>
    id === declined
      ? s("Отказано", "Rejected")
      : id === "sheet"
        ? s("Из таблицы", "Imported")
        : statusLabel(statuses.data || defaultStatuses, id, language);
  const plot = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(800);
  useLayoutEffect(() => {
    const node = plot.current;
    if (!node) return;
    const observer = new ResizeObserver(() =>
      resize(Math.max(160, node.clientWidth)),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [!!d]);
  const date = (key: string) => key.split("-").reverse().join(".");
  const sourceName = (key: string) =>
    key === "manual"
      ? s("Вручную", "Manual")
      : key === "other"
        ? s("Другое", "Other")
        : channels[key === "workua" ? "work" : key] || key;
  const jobName = (id: string) =>
    available?.jobs.find((j) => j.id === id)?.name || id;
  const context = [
    date(start) + " – " + date(end),
    s("Киев", "Kyiv"),
    jobs.map(jobName).join(", "),
    sources.map(sourceName).join(", "),
    stages.map(stageName).join(", "),
  ]
    .filter(Boolean)
    .join("  /  ");
  const options = [
    ...new Set([
      ...(statuses.data || defaultStatuses).map((a) => a.key),
      "sheet",
    ]),
  ];
  const remaining = options.filter((k) => k !== declined && !saved.includes(k));
  const peak = (rows: Row[], series = chosen) =>
    Math.max(1, ...rows.map((r) => Math.max(...series.map((m) => r[m] ?? 0))));
  const title = s("Динамика по дням", "Daily activity");
  const data = d?.daily || [],
    max = peak(data);
  const amount = (n: number) => n.toLocaleString(ru ? "ru" : "en");
  const left = Math.max(36, amount(max).length * 9 + 18),
    right = width - 22;
  const x = scaleLinear([0, Math.max(1, data.length - 1)], [left, right]);
  const pos = (i: number) => (data.length === 1 ? (left + right) / 2 : x(i));
  // A bulk import can dwarf every other series. Keep linear scales and
  // common dates, with an independent, labelled axis for the smaller series.
  const main: Metric[] = [],
    smaller: Metric[] = [];
  for (const m of chosen) {
    const peak = Math.max(0, ...data.map((row) => row[m] ?? 0));
    (peak * 10 < max ? smaller : main).push(m);
  }
  const panels =
    main.length && smaller.some((m) => data.some((r) => r[m] ?? 0))
      ? [main, smaller]
      : [chosen];
  const dates = Math.max(
    2,
    Math.min(data.length, Math.floor((right - left) / 85) + 1),
  );
  const ticks = [
    ...new Set(
      Array.from({ length: dates }, (_, i) =>
        Math.round((i * (data.length - 1)) / (dates - 1)),
      ),
    ),
  ];
  const groups = (title: string, rows: Row[], name: (v: string) => string) => {
    const series: Metric[] = rows === d?.stages ? ["transitions"] : chosen;
    const sorted = [...rows]
      .sort((a, b) => (b[series[0]] || 0) - (a[series[0]] || 0))
      .filter((r) => series.some((m) => r[m] ?? 0));
    const high = peak(sorted, series);
    const limit = 5;
    const shown = expanded[title] ? sorted : sorted.slice(0, limit);
    return (
      <section className="hrr-panel">
        <ChartCopy title={title} period={context}>
          <h2 data-copy-title="">{title}</h2>
          {legend(false, series)}
          {shown.map((row) => (
            <div
              key={row.key}
              className="hrr-row"
              tabIndex={0}
              title={series
                .map((m) => label(m) + " " + (row[m] ?? 0))
                .join(" / ")}
            >
              <strong>
                {rows === d?.sources ? (
                  <SourceIcon id={row.key === "workua" ? "work" : row.key} />
                ) : rows === d?.stages ? (
                  <CandidateStatusMark status={row.key} />
                ) : null}
                {name(row.key)}
              </strong>
              <div className="hrr-values">
                {series.map((m) => (
                  <div
                    className="hrr-track"
                    key={m}
                    aria-label={label(m) + " " + (row[m] ?? 0)}
                  >
                    <div>
                      <i
                        style={{
                          width: (100 * (row[m] ?? 0)) / high + "%",
                          background: color(m),
                        }}
                      />
                    </div>
                    <b>{row[m] ?? 0}</b>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {sorted.length > limit && (
            <button
              data-copy-control=""
              className="hrr-more"
              onClick={() => expand((e) => ({ ...e, [title]: !e[title] }))}
              aria-expanded={!!expanded[title]}
            >
              {expanded[title]
                ? s("Свернуть", "Show less")
                : s("Показать все", "Show all") + " (" + sorted.length + ")"}
            </button>
          )}
          {!sorted.length && (
            <p>
              {s("По выбранным метрикам нет событий", "No matching events")}
            </p>
          )}
        </ChartCopy>
      </section>
    );
  };
  const legend = (totals = false, series = chosen) => (
    <div className="hrr-legend">
      {series.map((m) => (
        <span key={m}>
          <i style={{ background: color(m) }} />
          {label(m)}
          {totals && d && (
            <b>{(d.totals[m] ?? 0).toLocaleString(ru ? "ru" : "en")}</b>
          )}
        </span>
      ))}
    </div>
  );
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
        <Filter
          label={s("Вакансия", "Vacancy")}
          all={s("Все вакансии", "All vacancies")}
          vacancyList
          values={jobs}
          change={choose}
          options={(available?.jobs || []).map((j) => ({
            label:
              j.name +
              (j.archived
                ? s(" (архив)", " (archived)")
                : j.muted
                  ? s(" (скрыта)", " (hidden)")
                  : ""),
            value: j.id,
            count: j.count,
          }))}
        />
        <Filter
          label={s("Источник", "Source")}
          all={s("Все источники", "All sources")}
          values={sources}
          change={filter}
          options={(available?.channels || []).map((value) => ({
            value,
            label: sourceName(value),
            icon: <SourceIcon id={value === "workua" ? "work" : value} />,
          }))}
        />
        <div className="hrr-tools">
          <Filter
            label={s("Статус кандидата", "Candidate status")}
            all={s("Все статусы", "All statuses")}
            values={stages}
            change={setStages}
            options={options.map((value) => ({
              value,
              label: stageName(value),
              icon: <CandidateStatusMark status={value} />,
            }))}
          />
        </div>
        {!!(jobs.length + sources.length + stages.length) && (
          <button
            className="hrr-more"
            onClick={() => {
              choose([]);
              filter([]);
              setStages([]);
            }}
          >
            <RotateCcw size={14} />
            {s("Сбросить", "Reset")}
          </button>
        )}
      </div>
      {cards.isError && (
        <ErrorNotice retry={() => void cards.refetch()}>
          {errorMessage(cards.error)}
        </ErrorNotice>
      )}
      {save.isError && (
        <ErrorNotice retry={() => save.reset()}>
          {errorMessage(save.error)}
        </ErrorNotice>
      )}
      {!valid ? (
        <p>{s("Выберите период до 366 дней", "Choose up to 366 days")}</p>
      ) : report.isError ? (
        <ErrorNotice retry={() => void report.refetch()}>
          {errorMessage(report.error)}
        </ErrorNotice>
      ) : (
        <>
          <div className="hrr-summary">
            <div className="hrr-metrics">
              {metrics.map((m, i) => {
                const Icon = icons[i],
                  on = chosen.includes(m),
                  removable =
                    editing &&
                    m.startsWith("status:") &&
                    m.slice(7) !== declined;
                return (
                  <button
                    aria-pressed={removable ? undefined : on}
                    aria-label={
                      removable
                        ? s("Убрать карточку ", "Remove card ") + label(m)
                        : undefined
                    }
                    className={removable ? "hrr-remove" : undefined}
                    disabled={!d || (removable && save.isPending)}
                    key={m}
                    style={{ borderColor: on ? color(m) : "transparent" }}
                    onClick={() =>
                      removable
                        ? save.mutate(saved.filter((k) => k !== m.slice(7)))
                        : set(
                            on
                              ? chosen.length === 1
                                ? chosen
                                : chosen.filter((v) => v !== m)
                              : [...chosen, m],
                          )
                    }
                  >
                    {removable ? (
                      <X size={18} aria-hidden />
                    ) : Icon ? (
                      <Icon size={19} style={{ color: color(m) }} />
                    ) : (
                      <CandidateStatusMark status={m.slice(7)} />
                    )}
                    <b>
                      {d ? <CountUp value={d.totals[m] ?? 0} /> : <i className="sk-mark sk-total" />}
                    </b>
                    <span>{label(m)}</span>
                  </button>
                );
              })}
            </div>
            <div className="hrr-card-tools">
              <div className="hrr-add">
                <Select
                  actionLabel={s("Добавить статус", "Add status")}
                  aria-label={s("Добавить статус", "Add status")}
                  menuWidth={290}
                  sideAnchor=".hrr-card-tools"
                  disabled={
                    !d ||
                    !cards.data ||
                    save.isPending ||
                    !remaining.length ||
                    saved.length >= 100
                  }
                  value=""
                  onChange={(event) =>
                    save.mutate([...saved, event.currentTarget.value])
                  }
                  renderIcon={(key) => <CandidateStatusMark status={key} />}
                >
                  <option value="">—</option>
                  {remaining.map((key) => (
                    <option key={key} value={key}>
                      {stageName(key)}
                    </option>
                  ))}
                </Select>
                <Plus size={18} aria-hidden />
              </div>
              <button
                className="hrr-edit"
                disabled={!d || !saved.length || save.isPending}
                aria-pressed={editing}
                aria-label={s("Изменить карточки", "Edit cards")}
                title={s("Изменить карточки", "Edit cards")}
                onClick={() => edit(!editing)}
              >
                {editing ? <Check size={17} /> : <Pencil size={16} />}
              </button>
            </div>
          </div>
          <details>
            <summary>
              {s("Как считаются показатели", "How metrics work")}
            </summary>
            {s(
              "Новые — по дате добавления анкеты. Статусы — в день назначения по Киеву. Обработано — отправлено письмо или назначен рабочий статус. Без обработки — новые анкеты без этих действий до конца выбранного дня или периода. Каждую анкету учитываем один раз за день и один раз за период по каждому показателю, включая скрытые. Фильтр учитывает статус на момент события. Показатели пересекаются. Если кандидату написали и отказали, в «Обработано» он попадёт один раз. Видеоинтервью учитывается в день завершения.",
              "New applications count on arrival. Statuses count on the day assigned in Kyiv. Processed means emailed or assigned a working status. Unprocessed counts new applications without either action by the end of the day or period. Each metric counts an application once per day and once per period, including hidden applications. Filters use the status at the time of each event. Metrics overlap. An applicant emailed and rejected counts only once as processed. Video interviews count on completion.",
            )}
          </details>
          {!d ? <Loading layout="plot" /> : <>
          <section className="hrr-panel">
            <ChartCopy title={title} period={context}>
              <h2 data-copy-title="">{title}</h2>
              <p data-copy-title="">{context}</p>
              <div ref={plot}>
                {panels.map((series, index) => {
                  const high = Math.max(
                    1,
                    ...data.flatMap((row) => series.map((m) => row[m] ?? 0)),
                  );
                  const y = scaleLinear([0, high], [205, 16]).nice(4);
                  return (
                    <div className="hrr-series" key={index}>
                      {legend(true, series)}
                      <div className="hrr-plot" onMouseLeave={() => point(-1)}>
                        <svg
                          width={width}
                          height="242"
                          aria-label={
                            title + " — " + series.map(label).join(", ")
                          }
                          role="img"
                        >
                          {y
                            .ticks(4)
                            .filter(Number.isInteger)
                            .map((v) => (
                              <g key={v}>
                                <line
                                  x1={left}
                                  x2={right}
                                  y1={y(v)}
                                  y2={y(v)}
                                  stroke="#eae7e5"
                                  strokeDasharray={v ? "3 5" : undefined}
                                />
                                <text
                                  x={left - 12}
                                  y={y(v) + 4}
                                  textAnchor="end"
                                >
                                  {amount(v)}
                                </text>
                              </g>
                            ))}
                          {ticks.map(
                            (i) =>
                              data[i] && (
                                <text
                                  key={i}
                                  x={pos(i)}
                                  y="232"
                                  textAnchor="middle"
                                >
                                  {date(data[i].key).slice(0, 5)}
                                </text>
                              ),
                          )}
                          {data[hover] && (
                            <line
                              data-copy-control=""
                              x1={pos(hover)}
                              x2={pos(hover)}
                              y1={12}
                              y2={205}
                              stroke="#bcb5ad"
                              strokeDasharray="3 3"
                            />
                          )}
                          {series.map((m) => (
                            <g key={m} stroke={color(m)} fill="white">
                              <path
                                d={
                                  line<Row>()
                                    .x((_, i) => pos(i))
                                    .y((r) => y(r[m] ?? 0))
                                    .curve(curveMonotoneX)(data) || ""
                                }
                                fill="none"
                                strokeWidth="2.4"
                                strokeLinecap="round"
                              />
                              {data.map((r, i) =>
                                data.length <= Math.min(31, width / 18) ||
                                i === hover ? (
                                  <circle
                                    data-copy-control={
                                      data.length > Math.min(31, width / 18)
                                        ? ""
                                        : undefined
                                    }
                                    key={i}
                                    cx={pos(i)}
                                    cy={y(r[m] ?? 0)}
                                    r={3.6}
                                    strokeWidth="2"
                                  />
                                ) : null,
                              )}
                            </g>
                          ))}
                        </svg>
                        <div
                          className="hrr-hits"
                          style={{ left, right: width - right }}
                        >
                          {data.map((r, i) => (
                            <button
                              key={r.key}
                              style={{
                                flexGrow:
                                  data.length > 1 &&
                                  (i === 0 || i === data.length - 1)
                                    ? 0.5
                                    : 1,
                              }}
                              onFocus={() => point(i)}
                              onMouseEnter={() => point(i)}
                              onClick={() => point(i)}
                              onBlur={() => point(-1)}
                              aria-label={
                                date(r.key) +
                                " " +
                                series
                                  .map((m) => label(m) + " " + (r[m] ?? 0))
                                  .join(", ")
                              }
                            />
                          ))}
                        </div>
                        {data[hover] && (
                          <div
                            role="tooltip"
                            style={{
                              left:
                                Math.max(
                                  0,
                                  Math.min(100, (100 * pos(hover)) / width),
                                ) + "%",
                              transform:
                                "translateX(-" +
                                (100 * pos(hover)) / width +
                                "%)",
                            }}
                          >
                            <strong>{date(data[hover].key)}</strong>
                            {series.map((m) => (
                              <div key={m}>
                                {label(m)} <b>{data[hover][m] ?? 0}</b>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </ChartCopy>
          </section>
          <ResumeReviews
            key={[start, end, ...jobs].join("/")}
            start={start}
            end={end}
            selected={jobs}
            boards={d.reviews || []}
            jobs={d.jobs}
          />
          <div className="hrr-grid">
            {groups(s("Вакансии", "Vacancies"), d.vacancies, jobName)}
            {groups(s("Источники", "Sources"), d.sources, sourceName)}
            {groups(
              s("Назначенные статусы", "Assigned statuses"),
              d.stages,
              stageName,
            )}
          </div>
          </>}
        </>
      )}
    </div>
  );
}
