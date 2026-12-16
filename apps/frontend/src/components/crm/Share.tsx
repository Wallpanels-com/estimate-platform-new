import { useState, useEffect } from "react";
import { Check, Copy, FileSpreadsheet, FileText } from "../StudioIcons";
import { Loader2 } from "lucide-react";
import {
  type Report,
  type Text,
  type Metrics,
  personName,
  partial,
  pct,
  num,
} from "./model";
import "./report.css";

function makeReport(
  r: Report,
  s: Text,
  query: string,
  period: string,
  person: string[],
) {
  const params = new URLSearchParams(query),
    pipeline = params.get("pipeline"),
    sources = params.getAll("source");
  const scope = [
    person.length
      ? person.map((id) => personName(r, id, s)).join(", ")
      : s("Все менеджеры", "All managers"),
    pipeline === "PIPELINE"
      ? s("Основная воронка", "Main pipeline")
      : pipeline
        ? "Cheap Leads"
        : s("Обе воронки", "Both pipelines"),
    sources.length ? sources.join(", ") : s("Все источники", "All sources"),
  ].join("   /   ");
  const title = s("Отчёт CRM", "CRM report");
  const columns = [
    s("Менеджер", "Manager"),
    s("Звонки", "Calls"),
    s("Дозвон¹", "Reached¹"),
    s("Квалификации", "Qualified"),
    s("Из них после дозвона²", "After call²"),
    s("Конверсия", "Conversion"),
    s("Встречи", "Meetings"),
    s("Сообщения", "Messages"),
  ];
  const rate = (m: Metrics) =>
    m.reached ? (m.converted || 0) / m.reached : null;
  const row = (name: string, m: Metrics) => [
    name,
    m.calls || 0,
    m.reached || 0,
    m.qualified || 0,
    m.converted || 0,
    rate(m),
    m.meeting || 0,
    m.messages || 0,
  ];
  const rows = r.team.map((member) =>
    row(personName(r, member.id, s), member.metrics),
  );
  const total = row(s("Итого", "Total"), r.totals);
  const t = r.totals;
  const cards = [
    [s("Новые сделки", "New deals"), t.leads || 0],
    [s("Исходящие звонки", "Outbound calls"), t.calls || 0],
    [s("Квалификации", "Qualified"), t.qualified || 0],
    [s("Конверсия", "Conversion"), rate(t)],
  ] as const;
  const groups = [
    {
      title: s("Звонки", "Calls"),
      items: [
        [s("Соединения", "Connected calls"), t.connections],
        [s("Уникальные контакты", "Unique contacts"), t.reached],
        [
          s("Квалификации после дозвона", "Qualified after a call"),
          t.converted,
        ],
      ],
    },
    {
      title: s("Записи", "Bookings"),
      items: [
        [s("Назначено", "Booked"), t.booked],
        [s("Встречи", "Meetings"), t.meeting],
        [s("Состоялись", "Attended"), t.attended],
      ],
    },
    {
      title: s("Переписка", "Conversations"),
      items: [
        [s("От менеджеров", "From managers"), t.messages],
        [s("От клиентов", "From clients"), t.incoming],
        [s("Ждут ответа", "Awaiting reply"), t.waiting],
      ],
    },
    {
      title: s("Требуют внимания", "Follow-up"),
      items: [
        [s("Без перезвона", "No callback"), t.callback],
        [s("Карточки на проверку", "Records to review"), t.issues],
        [s("Сигналы из диалогов", "Conversation signals"), t.signals],
      ],
    },
  ] as const;
  const heading = s("Результаты команды", "Team performance");
  const notes = [
    s(
      "¹ Дозвон — число уникальных контактов, с которыми было соединение.",
      "¹ Reached counts unique contacts with a connected call.",
    ),
    s(
      "² После дозвона — контакты, прошедшие квалификацию после соединения. Конверсия — их доля среди всех контактов с дозвоном.",
      "² After call counts contacts qualified after a connection. Conversion is their share of all reached contacts.",
    ),
  ];
  if (partial(r))
    notes.push(
      s(
        "Часть событий ещё не загружена. Показатели могут измениться.",
        "Some events are pending. Figures may change.",
      ),
    );
  const timezone = "America/New_York";
  const format = (v: string | number | null | undefined, percent = false) =>
    typeof v === "string" ? v : v == null ? "—" : percent ? pct(v, 1) : num(v);
  const printed = [...rows, total].map((values) =>
    values.map((v, i) => format(v, i === 5)),
  );
  const highlights = cards.map(([name, v], i) => [name, format(v, i === 3)]);
  const text = [
    title + "  /  " + period,
    scope,
    timezone,
    "",
    ...highlights.map(([name, v]) => name + " — " + v),
    "",
    heading,
    ...printed.flatMap(
      ([
        name,
        calls,
        reached,
        qualified,
        after,
        conversion,
        meetings,
        messages,
      ]) => [
        "",
        name,
        s("Звонки", "Calls") +
          " — " +
          calls +
          ", " +
          s("дозвон", "reached") +
          " — " +
          reached,
        s("Квалификации", "Qualified") +
          " — " +
          qualified +
          ", " +
          s("из них после дозвона", "after call") +
          " — " +
          after +
          " (" +
          conversion +
          ")",
        s("Встречи", "Meetings") +
          " — " +
          meetings +
          ", " +
          s("сообщения", "messages") +
          " — " +
          messages,
      ],
    ),
    "",
    ...groups.flatMap((g) => [
      g.title,
      ...g.items.map(([name, v]) => "  " + name + " — " + format(v)),
      "",
    ]),
    ...notes.map((n) => n.replace(/^[¹²] /, "")),
  ].join("\n");
  return {
    title,
    period,
    scope,
    columns,
    rows,
    total,
    cards,
    highlights,
    groups,
    heading,
    notes,
    timezone,
    printed,
    text,
    format,
  };
}
export type ReportView = ReturnType<typeof makeReport>;
export default function Share(props: {
  r: Report;
  s: Text;
  query: string;
  period: string;
  person: string[];
}) {
  const { s } = props;
  const [doc] = useState(() =>
    makeReport(props.r, s, props.query, props.period, props.person),
  );
  const [busy, setBusy] = useState(""),
    [message, setMessage] = useState(""),
    [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => {
      setMessage("");
      setCopied(false);
    }, 2400);
    return () => window.clearTimeout(id);
  }, [copied]);
  async function run(action: "pdf" | "xlsx" | "copy") {
    setBusy(action);
    setMessage("");
    setCopied(false);
    try {
      if (action === "copy") {
        await navigator.clipboard.writeText(doc.text);
        setCopied(true);
        setMessage(s("Текст скопирован", "Text copied"));
        return;
      }
      const blob =
        action === "pdf"
          ? await (await import("./reportPdf")).pdf(doc)
          : await (await import("./reportBook")).workbook(doc);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download =
        doc.title +
        " " +
        doc.period.replace(/\.+$/, "").replace(/[\\/:*?"<>|]/g, "-") +
        "." +
        action;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      console.error(error);
      setMessage(
        s(
          "Не удалось выполнить действие. Повторите попытку.",
          "Could not complete this action. Try again.",
        ),
      );
    } finally {
      setBusy("");
    }
  }
  return (
    <>
      <div className="cr-scroll report-area">
        <article className="report-sheet">
          <header>
            <div>
              <h3>{doc.title}</h3>
              <strong>{doc.period}</strong>
            </div>
            <span>
              WallPanels<small>{doc.timezone}</small>
            </span>
          </header>
          <p>{doc.scope}</p>
          <div className="report-kpis">
            {doc.highlights.map(([name, v]) => (
              <div key={name}>
                <span>{name}</span>
                <b>{v}</b>
              </div>
            ))}
          </div>
          <h4>{doc.heading}</h4>
          <div className="report-table">
            <table>
              <thead>
                <tr>
                  {doc.columns.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {doc.printed.map((row, i) => (
                  <tr key={i}>
                    {row.map((v, j) => (
                      <td key={j} data-label={doc.columns[j]}>
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="report-subsets">
            {doc.groups.map((g) => (
              <section key={g.title}>
                <h4>{g.title}</h4>
                {g.items.map(([name, value]) => (
                  <div key={name}>
                    <span>{name}</span>
                    <b>{doc.format(value)}</b>
                  </div>
                ))}
              </section>
            ))}
          </div>
          <footer>
            {doc.notes.map((note) => (
              <div key={note}>{note}</div>
            ))}
          </footer>
        </article>
      </div>
      <div className="report-controls">
        <button disabled={!!busy} onClick={() => run("copy")}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {s("Копировать текст", "Copy text")}
        </button>
        <span role="status">{message}</span>
        <button
          className="report-excel"
          disabled={!!busy}
          onClick={() => run("xlsx")}
        >
          {busy === "xlsx" ? (
            <Loader2 className="spin" size={17} />
          ) : (
            <FileSpreadsheet size={17} />
          )}
          Excel
        </button>
        <button
          className="report-pdf"
          disabled={!!busy}
          onClick={() => run("pdf")}
        >
          {busy === "pdf" ? (
            <Loader2 className="spin" size={17} />
          ) : (
            <FileText size={17} />
          )}
          PDF
        </button>
      </div>
    </>
  );
}
