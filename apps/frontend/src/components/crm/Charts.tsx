import { useMemo, useState } from "react";
import Select from "../Select";
import { ArrowDown, ArrowUp, ChartColumn, Clock3 } from "lucide-react";
import {
  fields,
  label,
  num,
  pct,
  personName,
  offset,
  type PanelProps,
  type Metrics,
} from "./model";

export function Strip({ r, open, s, keys }: { keys: string[] } & PanelProps) {
  const t = r.totals;
  return (
    <div className="cr-strip">
      {keys.map((k) => {
        return (
          <button key={k} onClick={() => open(k)}>
            <span>{label(k, s, r)}</span>
            <strong>{num(t[k])}</strong>
          </button>
        );
      })}
    </div>
  );
}
function timeline(r: PanelProps["r"], first: string, last: string) {
  if (first === last)
    return Array.from({ length: 24 }, (_, hour) => {
      const title = String(hour).padStart(2, "0") + ":00";
      return {
        bucket: first + "T" + title.slice(0, 2),
        title,
        values: r.hours[hour] ?? {},
      };
    });
  const monthly = Date.parse(last) - Date.parse(first) > 65 * 86400000;
  const groups: Record<string, Metrics> = {};
  const start =
    first === "1970-01-01" ? Object.keys(r.trend).sort()[0] || last : first;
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
const series = [
  ["calls", "connections"],
  ["messages", "qualified"],
  ["leads", "booked"],
];
const measures = [
  "calls",
  "reached",
  "qualified",
  "booked",
  "messages",
  "leads",
];
function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("");
}

function Ranking({ r, s, open, metric }: PanelProps & { metric: string }) {
  const rows = r.team
    .filter((row) => row.metrics[metric] > 0)
    .sort(
      (a, b) =>
        b.metrics[metric] - a.metrics[metric] || a.id.localeCompare(b.id),
    );
  if (!rows.length)
    return (
      <div className="cr-empty">
        {s("Нет событий за этот период", "No activity in this period")}
      </div>
    );
  const peak = rows[0].metrics[metric];
  const names = rows.map(({ id }) => personName(r, id, s));
  const short = names.map((name) => name.split(" ")[0]);
  return (
    <div className="cr-ranking" role="group" aria-label={label(metric, s, r)}>
      {rows.map(({ id, metrics }, i) => {
        const value = metrics[metric],
          name = names[i];
        const nickname =
          short.indexOf(short[i]) === short.lastIndexOf(short[i]) &&
          id !== "unknown" &&
          r.people[id] &&
          r.people[id] !== "—"
            ? short[i]
            : name;
        return (
          <button
            key={id}
            data-peak={value === peak}
            title={name}
            aria-label={name + " · " + label(metric, s, r) + " · " + num(value)}
            onClick={() => open(metric, id)}
          >
            <span className="cr-height">
              <span
                className="cr-volume"
                style={{ height: (100 * value) / peak + "%" }}
              >
                <b>{num(value)}</b>
              </span>
            </span>
            <i className="cr-avatar">
              {id === "unknown" ? "?" : initials(name)}
            </i>
            <span className="cr-name">{nickname}</span>
          </button>
        );
      })}
    </div>
  );
}

type ChartProps = PanelProps & { first: string; last: string };
export function Activity({
  time,
  toggle,
  ...p
}: ChartProps & { time: boolean; toggle: (time: boolean) => void }) {
  const { s, r, open } = p;
  const [metric, setMetric] = useState("calls");
  const [selection, set] = useState(0);
  const choices = time
    ? [s("Звонки", "Calls"), s("Общение", "Messages"), s("Сделки", "Deals")]
    : measures.map((k) => label(k, s, r));
  return (
    <section className="cr-panel cr-plot">
      <div className="cr-heading">
        <Select
          aria-label={s("Показатель графика", "Chart measure")}
          value={time ? String(selection) : metric}
          onChange={(e) =>
            time ? set(Number(e.target.value)) : setMetric(e.target.value)
          }
        >
          {choices.map((v, i) => (
            <option key={v} value={time ? String(i) : measures[i]}>
              {v}
            </option>
          ))}
        </Select>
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
      {time ? (
        <Timeline {...p} key={selection} selection={selection} />
      ) : (
        <>
          <button className="cr-total" onClick={() => open(metric)}>
            {s("Всего", "Total")} · {num(r.totals[metric])}
          </button>
          <Ranking {...p} key={metric} metric={metric} />
        </>
      )}
    </section>
  );
}
function Timeline({
  r,
  s,
  open,
  first,
  last,
  selection,
}: ChartProps & { selection: number }) {
  const data = useMemo(() => timeline(r, first, last), [r, first, last]);
  const keys = series[selection];
  // Keep empty hours between events. Trim only the empty edges, with
  // an hour of context on either side of the team's working day.
  const nonzero = data
    .map((point, i) => (keys.some((key) => point.values[key]) ? i : -1))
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
    ...points.map((p) => Math.max(...keys.map((k) => p.values[k] || 0))),
  );
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, max / 4)));
  const step =
    unit *
    ([1, 2, 2.5, 5, 10].find(
      (n) => n * unit >= max / 4 && Number.isInteger(n * unit),
    ) || 10);
  const ticks = Math.ceil(max / step) || 1;
  const skip = Math.max(1, Math.ceil(points.length / 8));
  const firstActive = points.findIndex((p) => keys.some((k) => p.values[k]));
  const [focus, move] = useState(-1);
  const active =
    focus >= 0 &&
    focus < points.length &&
    keys.some((k) => points[focus].values[k])
      ? focus
      : firstActive;
  return (
    <>
      <div className="cr-legend">
        {keys.map((k, i) => (
          <button key={k} onClick={() => open(k)}>
            <i />
            {captions[i]} <b>{num(r.totals[k])}</b>
          </button>
        ))}
      </div>
      {!max ? (
        <div className="cr-empty">
          {s("Нет событий за этот период", "No activity in this period")}
        </div>
      ) : (
        <div
          className="cr-chart"
          role="group"
          aria-label={s("Активность за период", "Activity over time")}
        >
          {Array.from({ length: ticks + 1 }, (_, i) => (
            <div
              key={i}
              className="cr-tick"
              style={{ bottom: (100 * i) / ticks + "%" }}
            >
              <span>{num(i * step)}</span>
            </div>
          ))}
          {points.map(({ title, bucket, values }, idx) => (
            <div className="cr-column" key={bucket}>
              {keys.map((k, j) => (
                <button
                  key={j}
                  className="cr-bar"
                  aria-label={
                    title + " · " + captions[j] + " · " + num(values[k])
                  }
                  tabIndex={
                    idx === active && (j === 0 || !values[keys[0]]) && values[k]
                      ? 0
                      : -1
                  }
                  disabled={!values[k]}
                  onFocus={() => move(idx)}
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
                      transform:
                        "scaleY(" + (values[k] || 0) / (ticks * step) + ")",
                    }}
                  />
                </button>
              ))}
              {idx % skip === 0 && (
                <small className={idx % (skip * 2) ? "cr-minor" : ""}>
                  {title}
                </small>
              )}
              <div
                aria-hidden="true"
                className="cr-tooltip"
                data-side={idx < points.length / 2 ? "right" : "left"}
              >
                <b>{title}</b>
                {captions.map((v, j) => (
                  <div key={v}>
                    {v}
                    <strong>{num(values[keys[j]])}</strong>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
export function Bars({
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
      <h2>{title}</h2>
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
                          <i className="cr-avatar">
                            {id === "unknown" ? "?" : initials(name)}
                          </i>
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
          "Конверсия показывает, какую долю клиентов квалифицировали после дозвона.",
          "Conversion uses unique contacts qualified after a connection. Qualified includes all recorded entries, including those without a call.",
        )}
      </p>
    </section>
  );
}
