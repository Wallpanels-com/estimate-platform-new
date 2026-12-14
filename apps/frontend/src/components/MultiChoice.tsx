import { usePopupDismiss } from "./Popup";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useI18n } from "../lib/i18n";

/** Searchable checkbox popover: each selection stays open for the next choice. */
export default function MultiChoice({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const { language } = useI18n();
  const s = (ru: string, en: string) => (language === "ru" ? ru : en);
  const id = useId(),
    trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false),
    [search, setSearch] = useState("");
  const empty = s("(Пусто)", "(Empty)");
  const choices = [...new Set([...options, ...value])];
  const visible = choices.filter((v) =>
    (v || empty).toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
  const dismiss = () => {
    menu.current?.hidePopover();
    setOpen(false);
  };
  const close = () => {
    dismiss();
    trigger.current?.focus();
  };
  usePopupDismiss(
    open,
    () => [menu.current, trigger.current],
    (reason) => (reason === "escape" ? close() : dismiss()),
  );
  function position() {
    const el = menu.current,
      rect = trigger.current?.getBoundingClientRect();
    if (!el || !rect) return;
    const width = Math.min(Math.max(rect.width, 280), window.innerWidth - 24);
    const below = window.innerHeight - rect.bottom - 12,
      above = rect.top - 12;
    const up = below < 230 && above > below;
    el.style.width = `${width}px`;
    el.style.maxHeight = `${Math.min(380, Math.max(150, up ? above : below))}px`;
    el.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))}px`;
    el.style.top = `${up ? Math.max(12, rect.top - el.getBoundingClientRect().height - 6) : rect.bottom + 6}px`;
  }
  useEffect(() => {
    const el = menu.current!;
    el.setAttribute("popover", "manual");
    const toggle = () => setOpen(el.matches(":popover-open"));
    el.addEventListener("toggle", toggle);
    return () => el.removeEventListener("toggle", toggle);
  }, []);
  useEffect(() => {
    if (!open) return;
    const move = (event: Event) => {
      if (event.target instanceof Node && menu.current?.contains(event.target))
        return;
      position();
    };
    window.addEventListener("resize", move);
    document.addEventListener("scroll", move, true);
    return () => {
      window.removeEventListener("resize", move);
      document.removeEventListener("scroll", move, true);
    };
  }, [open]);
  const summary = !value.length
    ? s("Все значения", "All values")
    : value.length === 1
      ? value[0] || empty
      : s(`Выбрано: ${value.length}`, `${value.length} selected`);
  return (
    <div className="payment-multi choice">
      <span id={`${id}-label`} className="payment-filter-label">
        {label}
      </span>
      <button
        ref={trigger}
        type="button"
        className="choice-trigger"
        aria-labelledby={`${id}-label ${id}-value`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          if (menu.current?.matches(":popover-open")) close();
          else {
            menu.current!.showPopover();
            setOpen(true);
            position();
            input.current?.focus();
          }
        }}
      >
        <span id={`${id}-value`}>{summary}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <div
        ref={menu}
        id={id}
        className="payment-multi-menu"
        role="dialog"
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
      >
        <input
          ref={input}
          type="search"
          aria-label={`${s("Поиск", "Search")} ${label}`}
          placeholder={s("Найти значение", "Find a value")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="payment-multi-actions">
          <button
            type="button"
            onClick={() => onChange([...new Set([...value, ...visible])])}
          >
            {s("Выбрать найденные", "Select matches")}
          </button>
          <button type="button" onClick={() => onChange([])}>
            {s("Очистить", "Clear")}
          </button>
        </div>
        <div className="payment-multi-options">
          {visible.map((v) => (
            <label key={v}>
              <input
                type="checkbox"
                checked={value.includes(v)}
                onChange={() =>
                  onChange(
                    value.includes(v)
                      ? value.filter((x) => x !== v)
                      : [...value, v],
                  )
                }
              />
              <span>{v || empty}</span>
            </label>
          ))}
          {!visible.length && <p>{s("Нет совпадений", "No matches")}</p>}
        </div>
        <button type="button" className="button secondary" onClick={close}>
          {s("Готово", "Done")}
        </button>
      </div>
    </div>
  );
}
