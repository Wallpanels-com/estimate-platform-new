import { useStudio } from "../components/studioContext";
import { useI18n } from "../lib/i18n";
import StudioDate from "./StudioDate";
import { useState, useRef, useLayoutEffect, useId } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { monthDays } from "../lib/hrPreview";
import { employeeToday } from "../lib/employeePilot";
import { planningDays } from "../lib/employeeTasks";

const format = (value: string, options: Intl.DateTimeFormatOptions) =>
  new Date(value + "T12:00Z").toLocaleDateString("ru-RU", {
    ...options,
    timeZone: "UTC",
  });
const min = "1900-01-01",
  max = "2200-12-31";
function StandardTaskDate({
  value,
  set,
}: {
  value: string;
  set: (day: string) => void;
}) {
  const today = employeeToday(),
    plan = planningDays(today);
  const [cursor, move] = useState(value || today);
  const [open, toggle] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null),
    id = useId();
  const month = new Date(cursor + "T12:00Z");
  const days = monthDays(month);
  const changeMonth = (dir: number) => {
    const next = new Date(
      Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + dir, 1),
    );
    next.setUTCDate(
      Math.min(
        month.getUTCDate(),
        new Date(
          Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
        ).getUTCDate(),
      ),
    );
    const day = next.toISOString().slice(0, 10);
    if (day >= min && day <= max) move(day);
  };
  function close() {
    toggle(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    const div = panel.current;
    if (!div || !open) return;
    div.setAttribute("popover", "manual");
    div.showPopover();
    const place = () => {
      const rect = trigger.current!.getBoundingClientRect();
      const space = Math.max(rect.top, window.innerHeight - rect.bottom);
      div.style.maxHeight = Math.max(200, space - 16) + "px";
      const { offsetHeight: h, offsetWidth: w } = div;
      const above =
        window.innerHeight - rect.bottom < h + 12 &&
        rect.top > window.innerHeight - rect.bottom;
      div.style.top =
        Math.max(
          8,
          Math.min(
            window.innerHeight - h - 8,
            above ? rect.top - h - 6 : rect.bottom + 6,
          ),
        ) + "px";
      div.style.left =
        Math.max(8, Math.min(window.innerWidth - w - 8, rect.right - w)) + "px";
    };
    const outside = (e: Event) => {
      if (
        !div.contains(e.target as Node) &&
        !trigger.current?.contains(e.target as Node)
      )
        toggle(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    place();
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", esc, true);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      if (div.matches(":popover-open")) div.hidePopover();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", esc, true);
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (open)
      panel.current
        ?.querySelector<HTMLButtonElement>('[data-date="' + cursor + '"]')
        ?.focus({ preventScroll: true });
  }, [cursor, open]);
  const quick = [
    ["Сегодня", today],
    ["Завтра", plan.tomorrow],
    ["Послезавтра", plan.after],
    ["Без срока", ""],
  ];
  return (
    <div className="task-date ep-field">
      <span>Срок</span>
      <button
        className="task-date-trigger"
        type="button"
        ref={trigger}
        aria-label="Выбрать срок"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          move(value || today);
          toggle(!open);
        }}
      >
        <CalendarDays size={16} />
        {value
          ? format(value, {
              weekday: "short",
              day: "numeric",
              month: "short",
              year: "numeric",
            })
          : "Без срока"}
      </button>
      {open && (
        <div
          id={id}
          className="task-calendar"
          ref={panel}
          role="group"
          aria-label="Календарь срока"
          onKeyDown={(e) => {
            const shift: Record<string, number> = {
              ArrowLeft: -1,
              ArrowRight: 1,
              ArrowUp: -7,
              ArrowDown: 7,
            };
            if (e.key === "PageDown" || e.key === "PageUp") {
              e.preventDefault();
              changeMonth(e.key === "PageDown" ? 1 : -1);
            }
            if (shift[e.key]) {
              e.preventDefault();
              month.setUTCDate(month.getUTCDate() + shift[e.key]);
              const d = month.toISOString().slice(0, 10);
              if (d >= min && d <= max) move(d);
            }
          }}
        >
          <div className="task-month">
            <button
              type="button"
              aria-label="Предыдущий месяц"
              disabled={cursor.startsWith("1900-01")}
              onClick={() => changeMonth(-1)}
            >
              <ChevronLeft size={17} />
            </button>
            <strong aria-live="polite">
              {format(cursor, { month: "long", year: "numeric" })}
            </strong>
            <button
              type="button"
              aria-label="Следующий месяц"
              disabled={cursor.startsWith("2200-12")}
              onClick={() => changeMonth(1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
          <div className="task-days">
            {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((day) => (
              <span key={day}>{day}</span>
            ))}
            {days.map((day) => (
              <button
                type="button"
                key={day}
                data-date={day}
                tabIndex={day === cursor ? 0 : -1}
                aria-pressed={day === value}
                aria-current={day === today ? "date" : undefined}
                data-other={day.slice(0, 7) !== cursor.slice(0, 7)}
                disabled={day < min || day > max}
                aria-label={format(day, { dateStyle: "full" })}
                onClick={() => {
                  set(day);
                  close();
                }}
              >
                {Number(day.slice(-2))}
              </button>
            ))}
          </div>
          <div className="task-quick">
            {quick.map(([label, day]) => (
              <button
                type="button"
                key={label}
                aria-pressed={day === value}
                onClick={() => {
                  set(day);
                  close();
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
function CustomTaskDate({
  value,
  set,
}: {
  value: string;
  set: (day: string) => void;
}) {
  const today = employeeToday(),
    plan = planningDays(today),
    ru = useI18n().language === "ru";
  return (
    <div className="task-date ep-field">
      <span>{ru ? "Срок" : "Due date"}</span>
      <StudioDate
        value={value}
        today={today}
        aria-label={ru ? "Выбрать срок" : "Choose due date"}
        triggerClass="task-date-trigger"
        onChange={(e) => set(e.target.value)}
        placeholder={ru ? "Без срока" : "No deadline"}
        quick={[
          [ru ? "Сегодня" : "Today", today],
          [ru ? "Завтра" : "Tomorrow", plan.tomorrow],
          [ru ? "Послезавтра" : "In two days", plan.after],
          [ru ? "Без срока" : "No deadline", ""],
        ]}
      />
    </div>
  );
}
export default function TaskDate(
  props: React.ComponentProps<typeof StandardTaskDate>,
) {
  return useStudio() ? (
    <CustomTaskDate {...props} />
  ) : (
    <StandardTaskDate {...props} />
  );
}
