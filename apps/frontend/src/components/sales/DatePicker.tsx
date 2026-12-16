import { useStudio } from "../studioContext";
import StudioDate from "../StudioDate";
import "./date-picker.css";
import { usePopupDismiss } from "../Popup";
import { useEffect, useId, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useSalesText } from "./shared";

export function dateKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const parse = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
function StandardDatePicker({
  value,
  onChange,
  label,
  limit,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  limit?: string;
}) {
  const s = useSalesText();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => (value ? parse(value) : new Date()));
  const [focusDate, setFocusDate] = useState(value || dateKey(new Date()));
  function close() {
    panel.current?.hidePopover();
    setOpen(false);
  }
  usePopupDismiss(
    open,
    () => [panel.current, trigger.current],
    (reason) => {
      close();
      if (reason === "escape") trigger.current?.focus();
    },
  );
  function show() {
    const d = value ? parse(value) : new Date();
    setMonth(d);
    setFocusDate(dateKey(d));
    panel.current?.showPopover();
    setOpen(true);
  }
  useEffect(() => {
    panel.current?.setAttribute("popover", "manual");
  }, []);
  useEffect(() => {
    if (!open) return;
    const node = panel.current!;
    const rect = trigger.current!.getBoundingClientRect();
    node.style.left = `${Math.max(12, Math.min(rect.left, innerWidth - 308))}px`;
    node.style.top = `${Math.max(12, Math.min(rect.bottom + 8, innerHeight - 390))}px`;
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("resize", close);
    };
  }, [open]);
  useEffect(() => {
    if (open)
      panel.current
        ?.querySelector<HTMLButtonElement>(`[data-date="${focusDate}"]`)
        ?.focus();
  }, [open, focusDate, month]);
  function moveMonth(delta: number) {
    const next = new Date(month.getFullYear(), month.getMonth() + delta, 1);
    if (limit && (dateKey(next) > limit || dateKey(next) < "1970-01-01"))
      return;
    setMonth(next);
    setFocusDate(dateKey(next));
  }
  function choose(day: string) {
    if (limit && (day > limit || day < "1970-01-01")) return;
    onChange(day);
    close();
    trigger.current?.focus();
  }
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const days = Array.from(
    { length: 42 },
    (_, i) => new Date(first.getFullYear(), first.getMonth(), i - offset + 1),
  );
  return (
    <div className="sales-date-field">
      <span>{label}</span>
      <button
        type="button"
        className="choice-trigger sales-date-trigger"
        ref={trigger}
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        aria-haspopup="dialog"
        onClick={() => (open ? close() : show())}
      >
        <CalendarDays size={16} />
        <span>
          {value
            ? parse(value).toLocaleDateString(s("ru-RU", "en-US"))
            : s("Любая дата", "Any date")}
        </span>
      </button>
      <div
        ref={panel}
        id={id}
        role="dialog"
        aria-label={label}
        className="sales-calendar"
      >
        <div className="sales-calendar-heading">
          <button
            type="button"
            disabled={!!limit && dateKey(month).slice(0, 7) === "1970-01"}
            aria-label={s("Предыдущий месяц", "Previous month")}
            onClick={() => moveMonth(-1)}
          >
            <ChevronLeft size={18} />
          </button>
          <strong aria-live="polite">
            {month.toLocaleDateString(s("ru-RU", "en-US"), {
              month: "long",
              year: "numeric",
            })}
          </strong>
          <button
            type="button"
            disabled={
              !!limit &&
              dateKey(new Date(month.getFullYear(), month.getMonth() + 1, 1)) >
                limit
            }
            aria-label={s("Следующий месяц", "Next month")}
            onClick={() => moveMonth(1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="sales-calendar-week" aria-hidden="true">
          {s("Пн Вт Ср Чт Пт Сб Вс", "Mo Tu We Th Fr Sa Su")
            .split(" ")
            .map((x) => (
              <span key={x}>{x}</span>
            ))}
        </div>
        <div className="sales-calendar-days">
          {days.map((d) => {
            const key = dateKey(d);
            return (
              <button
                type="button"
                key={key}
                data-date={key}
                disabled={!!limit && (key > limit || key < "1970-01-01")}
                tabIndex={key === focusDate ? 0 : -1}
                aria-label={d.toLocaleDateString(s("ru-RU", "en-US"), {
                  dateStyle: "full",
                })}
                aria-pressed={value === key}
                aria-current={
                  key === (limit || dateKey(new Date())) ? "date" : undefined
                }
                className={d.getMonth() !== month.getMonth() ? "outside" : ""}
                onClick={() => choose(key)}
                onKeyDown={(e) => {
                  const delta: Record<string, number> = {
                    ArrowLeft: -1,
                    ArrowRight: 1,
                    ArrowUp: -7,
                    ArrowDown: 7,
                  };
                  if (delta[e.key]) {
                    e.preventDefault();
                    const next = new Date(d);
                    next.setDate(next.getDate() + delta[e.key]);
                    if (
                      limit &&
                      (dateKey(next) > limit || dateKey(next) < "1970-01-01")
                    )
                      return;
                    setFocusDate(dateKey(next));
                    setMonth(next);
                  } else if (e.key === "PageUp" || e.key === "PageDown") {
                    e.preventDefault();
                    moveMonth(e.key === "PageUp" ? -1 : 1);
                  }
                }}
              >
                {d.getDate()}
              </button>
            );
          })}
        </div>
        <div className="sales-calendar-actions">
          <button
            type="button"
            onClick={() => choose(limit || dateKey(new Date()))}
          >
            {s("Сегодня", "Today")}
          </button>
          {!limit && (
            <button type="button" onClick={() => choose("")}>
              <X size={14} />
              {s("Сбросить", "Clear")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
function CustomDatePicker({
  value,
  onChange,
  label,
  limit,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  limit?: string;
}) {
  const s = useSalesText();
  return (
    <div className="sales-date-field">
      <span>{label}</span>
      <StudioDate
        aria-label={label}
        triggerClass="choice-trigger sales-date-trigger"
        value={value}
        max={limit}
        min={limit ? "1970-01-01" : undefined}
        today={limit}
        required={!!limit}
        placeholder={
          label === s("По включительно", "Through")
            ? s("Конец", "Through")
            : s("Начало", "From")
        }
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
export default function DatePicker(
  props: React.ComponentProps<typeof StandardDatePicker>,
) {
  return useStudio() ? (
    <CustomDatePicker {...props} />
  ) : (
    <StandardDatePicker {...props} />
  );
}
