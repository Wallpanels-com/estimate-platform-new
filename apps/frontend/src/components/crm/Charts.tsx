import CountUp from "../CountUp";
import ChartCopy from "../ChartCopy";
import type { ComponentProps } from "react";
import { Sparkline } from "./Sparkline";
import MetricIcon from "../MetricIcon";
import { useState } from "react";
import { Filter } from "./Filter";
import { ArrowDown, ArrowUp, Clock3 } from "../StudioIcons";
import { ChartColumn } from "lucide-react";
import {
  fields,
  label,
  num,
  pct,
  personName,
  offset,
  zone,
  type PanelProps,
  type Metrics,
} from "./model";

export function ReportChart(props: ComponentProps<typeof ChartCopy>) {
  return props.period ? <ChartCopy {...props} /> : <>{props.children}</>;
}
export type Series = ReturnType<typeof timeline>;
export function Strip({
  r,
  open,
  s,
  keys,
  series,
}: { keys: string[]; series: Series } & PanelProps) {
  const t = r.totals;
  return (
    <div className="cr-strip">
      {keys.map((k) => {
        return (
          <button key={k} data-tooltip="off" onClick={() => open(k)}>
            <MetricIcon metric={k} />
            <span>{label(k, s, r)}</span>
            <strong>
              <CountUp value={t[k] || 0} format={num} />
            </strong>
            <Sparkline series={series} metric={k} total={t[k] || 0} s={s} />
          </button>
        );
      })}
    </div>
  );
}
export function timeline(r: PanelProps["r"], first: string, last: string) {
  if (first === last) {
    // The snapshot ends at the current instant or midnight of the following day.
    const asOf = new Date(r.meta.asof);
    const partial =
      Number.isFinite(+asOf) &&
      asOf.toLocaleDateString("sv-SE", { timeZone: zone }) === first;
    const length = partial
      ? Number(
          asOf.toLocaleTimeString("en-GB", {
            timeZone: zone,
            hour: "2-digit",
            hourCycle: "h23",
          }),
        ) + 1
      : 24;
    return Array.from({ length }, (_, hour) => {
      const title = String(hour).padStart(2, "0") + ":00";
      return {
        bucket: first + "T" + title.slice(0, 2),
        title,
        values: r.hours[hour] ?? {},
      };
    });
  }

  const groups: Record<string, Metrics> = {};
  const start =
    first === "1970-01-01" ? Object.keys(r.trend).sort()[0] || last : first;
  const monthly = Date.parse(last) - Date.parse(start) > 65 * 86400000;
  for (let day = start; day <= last; day = offset(day, 1)) {
    const group: Metrics = (groups[monthly ? day.slice(0, 7) : day] ??= {});
    for (const [key, value] of Object.entries(r.trend[day] || {}))
      group[key] = (group[key] || 0) + value;
  }
  return Object.entries(groups).map(([bucket, values]) => ({
    bucket,
    values,
    title: monthly
      ? bucket.slice(5) + "/" + bucket.slice(2, 4)
      : bucket.slice(8) + "." + bucket.slice(5, 7),
  }));
}
// Keep a metric's color stable as the user adds or removes other series.
const palette: Record<string, string> = {
  calls: "#282622",
  reached: "#D1804F",
  qualified: "#597BA4",
  connections: "#AD8942",
  messages: "#8172a1",
  booked: "#d99791",
  leads: "#9C9590",
};
const measures = Object.keys(palette);
type ChartProps = PanelProps & {
  series: Series;
  metrics: string[];
  first: string;
  last: string;
};

function rankedRows(r: PanelProps["r"], keys: string[]) {
  return r.team
    .filter((row) => keys.some((k) => row.metrics[k] > 0))
    .sort((a, b) => {
      for (const key of keys) {
        const delta = (b.metrics[key] || 0) - (a.metrics[key] || 0);
        if (delta) return delta;
      }
      return a.id.localeCompare(b.id);
    });
}
function Ranking({ r, s, open, metrics: keys, copyPeriod }: ChartProps) {
  const rows = rankedRows(r, keys);
  if (!rows.length)
    return (
      <div className="cr-empty">
        {s("Нет событий за этот период", "No activity in this period")}
      </div>
    );
  const peak = Math.max(
    ...rows.flatMap((row) => keys.map((key) => row.metrics[key] || 0)),
  );
  const names = rows.map(({ id }) => personName(r, id, s));
  const short = names.map((name) => name.split(" ")[0]);
  const multiple = keys.length > 1;
  const width = copyPeriod
    ? Math.max(28, num(peak).length * 8 + 10)
    : Math.max(25, num(peak).length * 8 + 6);
  return (
    <div
      className="cr-ranking"
      role="group"
      aria-label={s("Сравнение менеджеров", "Manager comparison")}
    >
      {rows.map(({ id, metrics }, i) => {
        const name = names[i];
        const nickname =
          short.indexOf(short[i]) === short.lastIndexOf(short[i]) &&
          id !== "unknown" &&
          r.people[id] &&
          r.people[id] !== "—"
            ? short[i]
            : name;
        const bars = keys.map((key) => {
          const value = metrics[key] || 0;
          const caption = label(key, s, r);
          return (
            <button
              key={key}
              data-metric={key}
              disabled={!value}
              title={name + ", " + caption + " " + num(value)}
              aria-label={name + ", " + caption + " " + num(value)}
              onClick={() => open(key, id)}
            >
              <span className="cr-height">
                <span
                  className="cr-volume"
                  style={{
                    height: (100 * value) / peak + "%",
                    background: !value
                      ? "none"
                      : multiple
                        ? palette[key]
                        : undefined,
                  }}
                >
                  <b>{num(value)}</b>
                </span>
              </span>
            </button>
          );
        });
        return (
          <div
            className="cr-rep"
            key={id}
            data-peak={metrics[keys[0]] === peak}
            style={{
              minWidth:
                Math.max(copyPeriod ? 104 : 92, keys.length * width) + "px",
              maxWidth: Math.max(112, keys.length * 58) + "px",
            }}
          >
            <div className="cr-rep-bars">{bars}</div>
            <span className="cr-name" title={name} data-copy-name={name}>
              {nickname}
            </span>
          </div>
        );
      })}
    </div>
  );
}
export function Activity({
  time,
  toggle,
  setMetrics,
  ...p
}: ChartProps & {
  time: boolean;
  toggle: (time: boolean) => void;
  setMetrics: (metrics: string[]) => void;
}) {
  const { s, r, open, metrics: keys } = p;
  return (
    <section className="cr-panel cr-plot">
      <div className="cr-heading">
        <Filter
          label={s("Показатели", "Measures")}
          values={keys}
          change={setMetrics}
          reset={["calls"]}
          options={measures.map((value) => ({
            value,
            label: label(value, s, r),
          }))}
        />
        <div
          className="cr-switch"
          role="group"
          aria-label={s("Вид графика", "Chart view")}
        >
          <button aria-pressed={!time} onClick={() => toggle(false)}>
            <ChartColumn size={15} />
            {s("Менеджеры", "Managers")}
          </button>
          <button aria-pressed={time} onClick={() => toggle(true)}>
            <Clock3 size={15} />
            {s("Динамика", "Activity")}
          </button>
        </div>
      </div>
      <ReportChart
        title={
          time
            ? s("Динамика", "Activity")
            : s("Сравнение менеджеров", "Manager comparison")
        }
        period={
          time && p.first === p.last
            ? [p.copyPeriod, s("Время Нью-Йорка", "New York time")]
                .filter(Boolean)
                .join(" · ")
            : (!time && p.rankingPeriod) || p.copyPeriod || ""
        }
      >
        {keys.length === 1 ? (
          <button className="cr-total" onClick={() => open(keys[0])}>
            {p.copyPeriod && <span>{label(keys[0], s, r)}</span>}
            {s("Всего", "Total")}{" "}
            {p.copyPeriod ? (
              <b>{num(r.totals[keys[0]])}</b>
            ) : (
              num(r.totals[keys[0]])
            )}
          </button>
        ) : (
          <div className="cr-legend">
            {keys.map((k) => (
              <button key={k} onClick={() => open(k)}>
                <i style={{ background: palette[k] }} />
                {label(k, s, r)} <b>{num(r.totals[k])}</b>
              </button>
            ))}
          </div>
        )}
        {time ? (
          <Timeline {...p} key={keys.join(",")} />
        ) : (
          <Ranking {...p} key={keys.join(",")} />
        )}
      </ReportChart>
      {time && p.first === p.last && (
        <div className="cr-sub">{s("Время Нью-Йорка", "New York time")}</div>
      )}
    </section>
  );
}
function Timeline({ r, s, open, first, last, metrics: keys, series: data }: ChartProps) {
  // Empty buckets between events represent true gaps in activity.
  const nonzero = data
    .map((p, i) => (keys.some((k) => p.values[k]) ? i : -1))
    .filter((i) => i >= 0);
  const points =
    first === last && nonzero.length
      ? data.slice(
          Math.max(0, Math.min(7, nonzero[0] - 1)),
          Math.max(20, nonzero[nonzero.length - 1] + 2),
        )
      : data;
  const captions = keys.map((k) => label(k, s, r));
  const max = Math.max(
    0,
    ...points.flatMap((p) => keys.map((k) => p.values[k] || 0)),
  );
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, max / 4)));
  const step =
    unit *
    ([1, 2, 2.5, 5, 10].find(
      (n) => n * unit >= max / 4 && Number.isInteger(n * unit),
    ) || 10);
  const ticks = Math.ceil(max / step) || 1;
  const minWidth = keys.length * 12 + 6;
  const skip = Math.min(
    Math.max(1, Math.ceil(points.length / 8)),
    Math.ceil(48 / minWidth),
  );
  const [focus, move] = useState("");
  const [tip, hover] = useState<{ bucket: string; left: boolean } | null>(null);
  const enabled = points.flatMap((p) =>
    keys.filter((k) => p.values[k]).map((k) => p.bucket + ":" + k),
  );
  const active = enabled.includes(focus) ? focus : enabled[0];
  if (!max)
    return (
      <div className="cr-empty">
        {s("Нет событий за этот период", "No activity in this period")}
      </div>
    );
  function show(node: HTMLElement, bucket: string) {
    const box = node.getBoundingClientRect();
    const viewport = node.closest(".cr-times")!.getBoundingClientRect();
    hover({
      bucket,
      left: box.x + box.width / 2 > viewport.x + viewport.width / 2,
    });
  }
  const current = tip && points.find((p) => p.bucket === tip.bucket);
  return (
    <div
      className="cr-times"
      onMouseLeave={() => hover(null)}
      onBlur={() => hover(null)}
      onKeyDown={(e) => {
        if (e.key === "Escape") hover(null);
      }}
    >
      <div
        className="cr-axis"
        aria-hidden="true"
        style={{ minWidth: num(ticks * step).length + "ch" }}
      >
        {Array.from({ length: ticks + 1 }, (_, i) => (
          <span key={i} style={{ bottom: (100 * i) / ticks + "%" }}>
            {num(i * step)}
          </span>
        ))}
      </div>
      <div className="cr-time-scroll" onScroll={() => hover(null)}>
        <div
          className="cr-chart"
          role="group"
          aria-label={s("Активность за период", "Activity over time")}
          style={{ minWidth: points.length * minWidth + "px" }}
        >
          {Array.from({ length: ticks + 1 }, (_, i) => (
            <div
              key={i}
              className="cr-tick"
              style={{ bottom: (100 * i) / ticks + "%" }}
            />
          ))}
          {points.map(({ title, bucket, values }, idx) => (
            <div
              className="cr-column"
              key={bucket}
              onMouseEnter={(e) => show(e.currentTarget, bucket)}
            >
              {keys.map((k, j) => (
                <button
                  key={k}
                  data-metric={k}
                  className="cr-bar"
                  aria-label={title + ", " + captions[j] + " " + num(values[k])}
                  tabIndex={bucket + ":" + k === active ? 0 : -1}
                  disabled={!values[k]}
                  onFocus={(e) => {
                    move(bucket + ":" + k);
                    show(e.currentTarget, bucket);
                  }}
                  onKeyDown={(e) => {
                    if (
                      ![
                        "ArrowRight",
                        "ArrowLeft",
                        "ArrowUp",
                        "ArrowDown",
                      ].includes(e.key)
                    )
                      return;
                    e.preventDefault();
                    const bars = Array.from(
                      e.currentTarget
                        .closest(".cr-chart")!
                        .querySelectorAll<HTMLButtonElement>(".cr-bar:enabled"),
                    );
                    const next =
                      bars.indexOf(e.currentTarget) +
                      (["ArrowRight", "ArrowDown"].includes(e.key) ? 1 : -1);
                    bars[next]?.focus();
                  }}
                  onClick={() => open(k, undefined, bucket)}
                >
                  <span
                    style={{
                      background: palette[k],
                      height: (100 * (values[k] || 0)) / (ticks * step) + "%",
                    }}
                  />
                </button>
              ))}
              {idx % skip === 0 && <small>{title}</small>}
            </div>
          ))}
        </div>
      </div>
      {tip && current && (
        <div
          data-copy-control=""
          aria-hidden="true"
          className="cr-time-tip"
          data-left={tip.left}
        >
          <b>{current.title}</b>
          {captions.map((v, j) => (
            <div key={v}>
              <i style={{ background: palette[keys[j]] }} />
              {v} <strong>{num(current.values[keys[j]])}</strong>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
export function Bars({
  copyPeriod,
  r,
  open,
  s,
  keys,
  title,
  note,
  base,
}: {
  keys: string[];
  title: string;
  note?: string;
  base?: string;
} & PanelProps) {
  const t = r.totals,
    max = base ? t[base] : Math.max(...keys.map((k) => t[k] || 0), 1);
  return (
    <section className="cr-panel">
      <ReportChart title={title} period={copyPeriod || ""}>
        <h2 data-copy-control="">{title}</h2>
        {note && <p>{note}</p>}
        <div className="cr-bars">
          {keys.map((k) => (
            <button key={k} onClick={() => open(k)}>
              <span>{label(k, s, r)}</span>
              <b>{num(t[k])}</b>
              {base && <small>{pct(t[k], max)}</small>}
              <span className="cr-track">
                <i
                  style={{
                    transform:
                      "scaleX(" + Math.min(1, (t[k] || 0) / (max || 1)) + ")",
                  }}
                />
              </span>
            </button>
          ))}
          {!keys.length && (
            <p>{s("Нет данных за период", "No data in this period")}</p>
          )}
        </div>
      </ReportChart>
    </section>
  );
}

export function Team({
  r,
  s,
  open,
  choose,
  wide = false,
}: PanelProps & { choose: (id: string) => void; wide?: boolean }) {
  const [sort, set] = useState("calls"),
    [desc, order] = useState(true);
  const keys = wide
    ? [
        "leads",
        ...fields,
        "booked",
        "connections",
        "inbound_calls",
        "attended",
        "lost",
        "callback",
        "signals",
      ]
    : fields;
  const rateIndex = keys.indexOf("converted") + 1;
  const columns = [
    ...keys.slice(0, rateIndex),
    "rate",
    ...keys.slice(rateIndex),
  ];
  const val = (m: Metrics, k: string) =>
    k === "rate" ? (m.converted || 0) / (m.reached || 1) : m[k] || 0;
  const rows = r.team
    .filter((x) => keys.some((k) => x.metrics[k]))
    .sort(
      (a, b) => (val(b.metrics, sort) - val(a.metrics, sort)) * (desc ? 1 : -1),
    );
  const title = (k: string) =>
    (
      ({
        calls: s("Звонки", "Calls"),
        reached: s("Контакты", "Contacts"),
        rate: s("Конверсия", "Conversion"),
        issues: s("Проверить", "Review"),
        messages: s("Сообщения", "Messages"),
        booked: s("Записи", "Bookings"),
        qualified: s("Квалификации", "Qualified"),
      }) as Record<string, string>
    )[k] || label(k, s, r);
  return (
    <section className="cr-panel cr-team">
      <div className="cr-heading">
        <h2>{s("Команда", "Team")}</h2>
        <span>
          {s(
            "Нажмите на число, чтобы увидеть контакты",
            "Select a count to see records",
          )}
        </span>
      </div>
      <div className="cr-table" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>{s("Менеджер", "Manager")}</th>
              {columns.map((k) => (
                <th
                  key={k}
                  aria-sort={
                    sort === k ? (desc ? "descending" : "ascending") : "none"
                  }
                >
                  <button
                    onClick={() => {
                      order(sort === k ? !desc : true);
                      set(k);
                    }}
                  >
                    {title(k)}
                    {sort === k &&
                      (desc ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...rows, { id: "", metrics: r.totals }].map(
              ({ id, metrics: m }) => {
                const name = personName(r, id, s);
                return (
                  <tr key={id}>
                    <th scope="row">
                      {id ? (
                        <button className="cr-user" onClick={() => choose(id)}>
                          {name}
                        </button>
                      ) : (
                        s("Итого", "Total")
                      )}
                    </th>
                    {columns.map((k) => (
                      <td key={k}>
                        {k === "rate" ? (
                          <button
                            disabled={!m.reached}
                            className="cr-rate"
                            style={{
                              backgroundSize:
                                (m.reached
                                  ? Math.min(
                                      100,
                                      (100 * m.converted) / m.reached,
                                    )
                                  : 0) + "% 3px,100% 3px",
                            }}
                            onClick={() => open("converted", id || undefined)}
                          >
                            {pct(m.converted, m.reached)}
                          </button>
                        ) : m[k] ? (
                          <button
                            className={
                              ["issues", "waiting", "signals"].includes(k)
                                ? "cr-warn"
                                : ""
                            }
                            onClick={() => open(k, id || undefined)}
                            aria-label={
                              title(k) +
                              " · " +
                              (id ? name : s("Итого", "Total")) +
                              " · " +
                              m[k]
                            }
                          >
                            {num(m[k])}
                          </button>
                        ) : (
                          <span>0</span>
                        )}
                      </td>
                    ))}
                  </tr>
                );
              },
            )}
          </tbody>
        </table>
      </div>
      <p>
        {s(
          "Контакты считаются один раз за период. В соединения могут попадать автоответчики. Конверсия — доля контактов, квалифицированных после соединения.",
          "Contacts are counted once per period. Connections may include voicemail. Conversion is the share of contacts qualified after connecting.",
        )}
      </p>
    </section>
  );
}
