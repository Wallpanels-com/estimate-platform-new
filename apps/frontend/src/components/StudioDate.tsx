import { useStudio } from "./studioContext";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
} from "react";
import { DayPicker } from "react-day-picker";
import { ru, enUS } from "react-day-picker/locale";
import { CalendarDays, ChevronLeft, ChevronRight } from "./StudioIcons";
import { useI18n } from "../lib/i18n";
import { usePopupDismiss } from "./Popup";

export const dateKey = (d: Date) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
const parse = (s: string) => new Date(s + "T12:00:00");
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange"> & {
  onChange?: (e: { target: { value: string } }) => void;
  quick?: string[][];
  today?: string;
  triggerClass?: string;
};
export function StudioInput({ onChange, ...props }: Props) {
  if (useStudio() && props.type === "date")
    return <StudioDate {...props} onChange={onChange} />;
  return <input {...props} onChange={onChange} />;
}
export default function StudioDate({
  min,
  max,
  required,
  name,
  id,
  value,
  defaultValue,
  onChange,
  disabled,
  quick,
  today = dateKey(new Date()),
  triggerClass = "",
  placeholder,
  ...props
}: Props) {
  const isRu = useI18n().language === "ru";
  const [draft, set] = useState(String(defaultValue || ""));
  const current = String(value ?? draft);
  const root = useRef<HTMLSpanElement>(null),
    panel = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const [open, toggle] = useState(false),
    uid = useId();
  const lower = String(min || "1900-01-01"),
    upper = String(max || "2200-12-31");
  const invalid = (d: string) => d < lower || d > upper;
  const active =
    current && !invalid(current)
      ? current
      : today < lower
        ? lower
        : today > upper
          ? upper
          : today;
  const [month, move] = useState(() => parse(active));
  const close = (focus = false) => {
    toggle(false);
    if (focus) trigger.current?.focus({ preventScroll: true });
  };
  usePopupDismiss(
    open,
    () => [root.current],
    (reason) => close(reason === "escape"),
  );
  function choose(day: string) {
    if (day ? invalid(day) : required) return;
    set(day);
    onChange?.({ target: { value: day } });
    close(true);
  }
  useLayoutEffect(() => {
    if (!open) return;
    const el = panel.current!,
      button = trigger.current!;
    const position = () => {
      const r = button.getBoundingClientRect(),
        w = el.offsetWidth,
        h = el.offsetHeight;
      const top =
        r.bottom + h + 14 <= innerHeight
          ? r.bottom + 6
          : r.top > h + 14
            ? r.top - h - 6
            : (innerHeight - h) / 2;
      el.style.top = Math.max(6, top) + "px";
      el.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
    };
    el.setAttribute("popover", "manual");
    el.showPopover();
    position();
    const day =
      el.querySelector<HTMLButtonElement>(
        "[data-selected] button,[data-today] button:not(:disabled)",
      ) ||
      el.querySelector<HTMLButtonElement>(".rdp-day_button:not(:disabled)");
    day?.focus({ preventScroll: true });
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      }
    };
    document.addEventListener("keydown", escape, true);
    document.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      if (el.matches(":popover-open")) el.hidePopover();
    };
  }, [open]);
  function show() {
    move(parse(active));
    toggle(true);
  }
  const first = parse(lower),
    last = parse(upper);
  const shortcuts = quick ?? [
    [isRu ? "Сегодня" : "Today", today],
    ...(!required ? [[isRu ? "Очистить" : "Clear", ""]] : []),
  ];
  return (
    <span ref={root} className="studio-date">
      <button
        ref={trigger}
        type="button"
        id={id}
        disabled={disabled}
        aria-label={props["aria-label"]}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? uid : undefined}
        className={"studio-date-trigger " + triggerClass}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            show();
          }
        }}
      >
        <CalendarDays size={16} />
        <span>
          {current
            ? parse(current).toLocaleDateString(isRu ? "ru-RU" : "en-US", {
                day: "2-digit",
                month: "2-digit",
                year: "numeric",
              })
            : placeholder || (isRu ? "Выбрать дату" : "Pick a date")}
        </span>
      </button>
      <input type="hidden" name={name} value={current} disabled={disabled} />
      {open && (
        <div
          ref={panel}
          role="dialog"
          id={uid}
          aria-label={props["aria-label"] || (isRu ? "Календарь" : "Calendar")}
          className="studio-day"
          onClick={(e) => {
            e.stopPropagation();
            if (!(e.target as Element).closest("button")) e.preventDefault();
          }}
        >
          <DayPicker
            mode="single"
            locale={isRu ? ru : enUS}
            weekStartsOn={1}
            month={month}
            onMonthChange={move}
            startMonth={first}
            endMonth={last}
            selected={current ? parse(current) : undefined}
            today={parse(today)}
            fixedWeeks
            showOutsideDays
            disabled={[{ before: first }, { after: last }]}
            onDayClick={(d) => choose(dateKey(d))}
            components={{
              Chevron: ({ orientation }) =>
                orientation === "left" ? (
                  <ChevronLeft size={17} />
                ) : (
                  <ChevronRight size={17} />
                ),
            }}
          />
          <div className="studio-shortcuts">
            {shortcuts.map(([text, day]) => (
              <button
                type="button"
                key={text}
                disabled={!!day && invalid(day)}
                onClick={() => choose(day)}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
      )}
    </span>
  );
}
