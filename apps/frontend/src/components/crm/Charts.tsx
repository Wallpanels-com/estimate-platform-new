import { useState } from "react";
import {
  BarChart,
  Bar,
  ResponsiveContainer,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import {
  ArrowDown,
  ArrowUp,
  CalendarCheck2,
  PhoneOutgoing,
  UsersRound,
  UserRoundCheck,
  MessagesSquare,
  ClipboardCheck,
  ChartColumn,
  CircleCheck,
  PhoneCall,
} from "lucide-react";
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

const colors = ["#396a57", "#84b5a4", "#5277ad", "#be8745", "#947bb3"];
const icons: Record<string, typeof PhoneOutgoing> = {
  leads: UsersRound,
  calls: PhoneOutgoing,
  reached: PhoneCall,
  qualified: UserRoundCheck,
  booked: CalendarCheck2,
  messages: MessagesSquare,
  issues: ClipboardCheck,
  converted: CircleCheck,
};
export function Strip({ r, open, s, keys }: { keys: string[] } & PanelProps) {
  const t = r.totals;
  return (
    <div className="cr-strip">
      {keys.map((k) => {
        const Icon = icons[k] || ChartColumn;
        const sub: Record<string, string> = {
          calls: s("Соединения", "Connections") + " · " + num(t.connections),
          reached: pct(t.converted, t.reached) + s(" квалиф.", " qualified"),
          booked: s("Встречи", "Meetings") + " · " + num(t.meeting),
          messages: s("Переписки", "Conversations") + " · " + num(t.dialogs),
        };
        return (
          <button key={k} onClick={() => open(k)}>
            <span>
              <Icon size={16} />
              {label(k, s, r)}
            </span>
            <strong>{num(t[k])}</strong>
            {sub[k] && <small>{sub[k]}</small>}
          </button>
        );
      })}
    </div>
  );
}
export function Activity({
  r,
  s,
  first,
  last,
}: { first: string; last: string } & PanelProps) {
  const [selection, set] = useState(0);
  const keys = [
    ["calls", "connections"],
    ["messages", "qualified"],
    ["leads", "booked"],
  ][selection];
  const one = first === last;
  const points: { name: string; [key: string]: number | string }[] = [];
  if (one) {
    for (let hour = 0; hour < 24; hour++)
      points.push({
        name: ("0" + hour).slice(-2) + ":00",
        ...(r.hours[hour] || {}),
      });
  } else {
    const monthly = Date.parse(last) - Date.parse(first) > 86400000 * 65;
    const byMonth: Record<string, Metrics> = {};
    const begin =
      first === "1970-01-01" ? Object.keys(r.trend).sort()[0] || last : first;
    for (let day = begin; day <= last; day = offset(day, 1)) {
      const key = monthly ? day.slice(0, 7) : day;
      const data = (byMonth[key] ??= {});
      for (const k of keys) data[k] = (data[k] || 0) + (r.trend[day]?.[k] || 0);
    }
    for (const [d, metrics] of Object.entries(byMonth))
      points.push({
        name: monthly
          ? d.slice(5) + "/" + d.slice(2, 4)
          : d.slice(8) + "." + d.slice(5, 7),
        ...metrics,
      });
  }
  return (
    <section className="cr-panel cr-plot">
      <div className="cr-heading">
        <h2>{s("Активность", "Activity")}</h2>
        <select
          aria-label={s("Показатели графика", "Chart measures")}
          value={selection}
          onChange={(e) => set(+e.target.value)}
        >
          {[
            s("Звонки", "Calls"),
            s("Общение", "Engagement"),
            s("Лиды и записи", "Leads and bookings"),
          ].map((x, i) => (
            <option value={i} key={i}>
              {x}
            </option>
          ))}
        </select>
      </div>
      <div className="cr-legend">
        {keys.map((k, i) => (
          <span key={k}>
            <i style={{ background: colors[i] }} />
            {label(k, s, r)}
          </span>
        ))}
      </div>
      {points.some((p) => keys.some((k) => Number(p[k]) > 0)) ? (
        <div className="cr-chart">
          <ResponsiveContainer
            width="100%"
            height="100%"
            minWidth={1}
            minHeight={1}
          >
            <BarChart
              data={points}
              margin={{ left: -26, right: 8, top: 8, bottom: 0 }}
              barGap={2}
              barCategoryGap="17%"
            >
              <CartesianGrid
                vertical={false}
                stroke="#e9eceb"
                strokeDasharray="3 4"
              />
              <XAxis
                dataKey="name"
                tickLine={false}
                axisLine={false}
                tickMargin={9}
                minTickGap={16}
                tick={{ fill: "#626b68", fontSize: 11 }}
              />
              <YAxis
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#626b68", fontSize: 11 }}
              />
              <Tooltip
                cursor={{ fill: "#f0f5f3" }}
                contentStyle={{
                  borderRadius: 8,
                  border: "1px solid #dce3e1",
                  fontSize: 12,
                }}
              />
              {keys.map((k, i) => (
                <Bar
                  key={k}
                  name={label(k, s, r)}
                  dataKey={k}
                  fill={colors[i]}
                  maxBarSize={26}
                  radius={[3, 3, 0, 0]}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="cr-empty">
          {s(
            "В этом периоде нет событий выбранного типа",
            "No matching activity in this period",
          )}
        </div>
      )}
    </section>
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
        {keys.map((k, i) => (
          <button key={k} onClick={() => open(k)}>
            <span>{label(k, s, r)}</span>
            <b>{num(t[k])}</b>
            {base && <small>{pct(t[k], max)}</small>}
            <span className="cr-track">
              <i
                style={{
                  background: base ? colors[0] : colors[i % 5],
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
  const columns = [...keys.slice(0, 4), "rate", ...keys.slice(4)];
  const val = (m: Metrics, k: string) =>
    k === "rate" ? (m.converted || 0) / (m.reached || 1) : m[k] || 0;
  const rows = r.team
    .filter((x) =>
      Object.entries(x.metrics).some(
        ([k, v]) =>
          v && !["automated", "robot_calls", "unverified"].includes(k),
      ),
    )
    .sort(
      (a, b) => (val(b.metrics, sort) - val(a.metrics, sort)) * (desc ? 1 : -1),
    );
  const title = (k: string) =>
    (
      ({
        rate: s("Конверсия", "Conversion"),
        issues: s("Проверить", "Review"),
        messages: s("Сообщения", "Messages"),
        booked: s("Записи", "Bookings"),
        qualified: s("Квалиф.", "Qualified"),
      }) as Record<string, string>
    )[k] || label(k, s, r);
  return (
    <section className="cr-panel cr-team">
      <div className="cr-heading">
        <h2>{s("Команда", "Team")}</h2>
        <span>
          {s(
            "Нажмите на число для детализации",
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
                          <i>
                            {name
                              .split(" ")
                              .slice(0, 2)
                              .map((p) => p[0])
                              .join("")}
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
                          pct(m.converted, m.reached)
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
          "Конверсия — доля уникальных контактов с квалификацией после дозвона. Показатель «Квалиф.» включает все подтверждённые переходы, в том числе без звонка.",
          "Conversion uses unique contacts qualified after a connection. Qualified includes all recorded entries, including those without a call.",
        )}
      </p>
    </section>
  );
}
