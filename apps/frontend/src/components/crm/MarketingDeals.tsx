import { useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, CalendarClock, Search, X } from "lucide-react";
import RecordFields from "../RecordFields";
import { ghlLink } from "../sales/GhlLinks";
import { useSalesText } from "../sales/shared";
import { date, num, pipelineLabel, type Text } from "./model";
import {
  display,
  lostLabel,
  money,
  type Deal,
  type MarketingData,
  type Selection,
} from "./marketingModel";

type Meeting = "booked" | "held" | "pending";
const meetingCount = (d: Deal, metric: Meeting) =>
  metric === "pending" ? d.pending.length : d[metric];

function dealFields(d: Deal, data: MarketingData, s: Text) {
  const absent = s("Не указан", "Not set");
  const fields = [
    {
      label: s("Менеджер", "Manager"),
      value: display(data, "owner", d.owner, s),
    },
    {
      label: s("Воронка", "Pipeline"),
      value: (d.pipeline && pipelineLabel(d.pipeline, s)) || "—",
    },
    { label: s("Этап", "Stage"), value: d.stage || "—" },
    {
      label: s("Источник", "Lead source"),
      value: d.source || absent,
      missing: !d.source,
    },
    {
      label: s("Бюджет", "Budget"),
      value: d.budget || (d.missing.includes("budget") ? absent : "—"),
      missing: d.missing.includes("budget"),
    },
    { label: s("Кампания", "Campaign"), value: d.campaign || "—" },
  ];
  for (const k of ["design", "project"] as const) {
    if (!d.events.includes(k) && !d.missing.includes(k)) continue;
    fields.push({
      label:
        k === "design"
          ? s("Сумма дизайна", "Design amount")
          : s("Сумма проекта", "Project amount"),
      value: d[k] == null ? s("Нет суммы", "Missing amount") : money(d[k]),
      missing: d[k] == null,
    });
  }
  if (d.events.includes("lost"))
    fields.push({
      label: s("Причина отказа", "Lost reason"),
      value: lostLabel(d, s),
      missing: !d.reason,
    });
  return fields;
}

export function MarketingDeals({
  data,
  rows,
  selection,
  close,
}: {
  data: MarketingData;
  rows: Deal[];
  selection: Selection;
  close: () => void;
}) {
  const s = useSalesText();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [limit, more] = useState(40);
  const [q, search] = useState("");
  const { metric, scope, matches, opener } = selection;
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => {
      el.close();
      if (opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);
  const selected = rows.filter(matches);
  const query = q.trim().toLowerCase();
  const items = !query
    ? selected
    : selected.filter((d) =>
        [
          d.name,
          d.id,
          d.pipeline,
          d.stage,
          d.source,
          d.campaign,
          d.utm,
          d.content,
          d.budget,
          d.reason,
          data.people[d.owner],
        ]
          .join(" ")
          .toLowerCase()
          .includes(query),
      );
  const meeting =
    metric === "booked" || metric === "held" || metric === "pending"
      ? metric
      : null;
  const meetingName =
    meeting === "booked"
      ? s("Назначено", "Booked")
      : meeting === "held"
        ? s("Состоялось", "Held")
        : s("Без статуса", "No outcome");
  return (
    <dialog
      className="mk-deals mk-detail"
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div>
        <div className="mk-detail-head">
          <h2 id={titleId}>{selection.title}</h2>
          <button
            className="cr-btn"
            onClick={close}
            data-tooltip="off"
            aria-label={s("Закрыть", "Close")}
          >
            <X size={19} />
          </button>
        </div>
        {scope && (
          <div className="mk-scope">
            {scope.map((label, i) => (
              <span key={i}>{label}</span>
            ))}
          </div>
        )}
        <div className="mk-tools">
          <div className="mk-found" role="status" aria-atomic="true">
            <span>
              {s("Сделок", "Deals")} <b>{num(items.length)}</b>
            </span>
            {meeting && (
              <span>
                {s("Встреч", "Meetings")}{" "}
                <b>
                  {num(items.reduce((n, d) => n + meetingCount(d, meeting), 0))}
                </b>
              </span>
            )}
          </div>
          {(selected.length > 1 || q) && (
            <label className="mk-search">
              <Search size={16} aria-hidden />
              <input
                type="search"
                placeholder={s("Поиск по сделкам", "Search deals")}
                aria-label={s("Поиск сделок", "Find deals")}
                value={q}
                onChange={(e) => {
                  search(e.target.value);
                  more(40);
                  list.current?.scrollTo(0, 0);
                }}
              />
            </label>
          )}
        </div>
        <div className="mk-list" ref={list}>
          {items.slice(0, limit).map((d) => (
            <a
              key={d.id}
              href={ghlLink(data.location, "opportunity", d.id)}
              target="_blank"
              rel="noopener noreferrer"
            >
              <div className="mk-deal-title">
                <strong>{d.name || d.id}</strong>
                {meeting && selected.length > 1 && (
                  <span>
                    {meetingName} <b>{num(meetingCount(d, meeting))}</b>
                  </span>
                )}
                <span className="mk-external">
                  {s("Открыть в CRM", "Open in CRM")}{" "}
                  <ArrowUpRight size={16} aria-hidden />
                </span>
              </div>
              <RecordFields fields={dealFields(d, data, s)} />
              {d.pending.length > 0 && (
                <div className="mk-outcome">
                  <CalendarClock size={16} aria-hidden />
                  <div>
                    <strong>
                      {d.pending.length === 1
                        ? s("Встреча без статуса", "Meeting without an outcome")
                        : s("Встречи без статуса", "Meetings without outcomes")}
                    </strong>
                    {d.pending.map((at, i) => (
                      <time key={i} dateTime={at}>
                        {date(at, s)}
                      </time>
                    ))}
                    <span>{s("Местное время", "Local time")}</span>
                  </div>
                </div>
              )}
            </a>
          ))}
          {!items.length && (
            <p className="mk-no-deals">
              {s("Сделки не найдены", "No deals found")}
            </p>
          )}
          {items.length > limit && (
            <button className="cr-btn" onClick={() => more(limit + 40)}>
              {s("Показать ещё", "Show more")}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
