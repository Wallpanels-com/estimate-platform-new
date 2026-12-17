import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { monthDays, previewDay } from "../lib/hrPreview";
import { countLabel } from "../lib/employeePilot";
import "./request-calendar.css";

const monthLabel = new Intl.DateTimeFormat("ru-RU", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const weekdayDate = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  weekday: "short",
  timeZone: "UTC",
});
function label(day: string) {
  const text = weekdayDate.format(new Date(day));
  return text[0].toUpperCase() + text.slice(1);
}

type Period = {
  start: string;
  end: string;
  days?: number;
  working?: boolean;
  note?: string;
  inactive?: boolean;
};

export default function RequestCalendar({
  start,
  end,
  ...props
}: Omit<Period, "start" | "end"> & { start: unknown; end: unknown }) {
  const first = previewDay(start);
  const last = previewDay(end);
  if (!first || !last || last < first) return null;
  return <Range key={first + last} start={first} end={last} {...props} />;
}

// Date-only values keep the same weekday regardless of the browser's time zone.
// Render at most two months even for the longest permitted absence.
function Range({ start, end, days, note, inactive, working }: Period) {
  const [offset, setOffset] = useState(0);
  const first = new Date(start),
    last = new Date(end);
  const distance =
    (last.getUTCFullYear() - first.getUTCFullYear()) * 12 +
    last.getUTCMonth() -
    first.getUTCMonth();
  const months = distance > 0 ? [offset, offset + 1] : [offset];
  return (
    <section
      className="erc-period"
      aria-label={note || "Период отсутствия"}
      data-inactive={inactive}
      data-pair={distance > 0}
    >
      <div className="erc-summary">
        {note && <span>{note}</span>}
        <div className="erc-dates">
          <time dateTime={start}>{label(start)}</time>
          {end !== start && (
            <>
              <span aria-hidden>–</span>
              <time dateTime={end}>{label(end)}</time>
            </>
          )}
        </div>
        {days !== undefined && (
          <span>
            {working
              ? days + " раб. дн."
              : countLabel(
                  days,
                  "календарный день",
                  "календарных дня",
                  "календарных дней",
                )}
          </span>
        )}
        {distance > 1 && (
          <div className="erc-nav">
            <button
              type="button"
              aria-label="Предыдущий месяц"
              disabled={offset === 0}
              onClick={() => setOffset(offset - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              aria-label="Следующий месяц"
              disabled={offset === distance - 1}
              onClick={() => setOffset(offset + 1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>
      <div className="erc-months" aria-live="polite">
        {months.map((index) => {
          const month = new Date(
            Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + index, 1),
          );
          const prefix = month.toISOString().slice(0, 7);
          const cells = monthDays(month);
          const length = cells[35].startsWith(prefix)
            ? 42
            : cells[28].startsWith(prefix)
              ? 35
              : 28;
          return (
            <div className="erc-month" key={prefix}>
              <strong>{monthLabel.format(month)}</strong>
              <div className="erc-grid" aria-hidden>
                {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((d) => (
                  <span key={d}>{d}</span>
                ))}
                {cells.slice(0, length).map((day) =>
                  !day.startsWith(prefix) ? (
                    <span key={day} />
                  ) : (
                    <time
                      key={day}
                      dateTime={day}
                      data-range={day >= start && day <= end}
                      data-edge={day === start || day === end}
                    >
                      {Number(day.slice(-2))}
                    </time>
                  ),
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
