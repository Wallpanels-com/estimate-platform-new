import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown, Search } from "lucide-react";
import { ChoiceMenu, useChoices, type Choice } from "../Select";
import { useSalesText } from "../sales/shared";
import "./controls.css";

/** Stage a whole selection locally. Closing without applying never refetches the report. */
export function Filter({
  label,
  all,
  values,
  change,
  options,
  reset = [],
  statusEdit = false,
  multipleTitle,
  vacancyList = false,
  disabled = false,
}: {
  label: string;
  all?: string;
  values: string[];
  change: (values: string[]) => void;
  options: Choice[];
  reset?: string[];
  statusEdit?: boolean;
  multipleTitle?: string;
  vacancyList?: boolean;
  disabled?: boolean;
}) {
  const s = useSalesText();
  const [term, setTerm] = useState("");
  const [draft, setDraft] = useState(values);
  const input = useRef<HTMLInputElement>(null);
  const query = term.trim().toLocaleLowerCase();
  // Keep applied entries easy to find. Draft changes must not reorder an open list.
  const ordered =
    !vacancyList && all && values.length
      ? [...options].sort(
          (a, b) =>
            Number(values.includes(b.value)) - Number(values.includes(a.value)),
        )
      : options;
  const items = ordered.filter((o) =>
    o.label.toLocaleLowerCase().includes(query),
  );
  const c = useChoices(items, values[0] || "", toggle, {
    minWidth: vacancyList ? 390 : 286,
    maxHeight: 380,
  });
  const selected = values.map(
    (v) => options.find((o) => o.value === v)?.label || v,
  );
  const title =
    values.length > 1 && !statusEdit
      ? multipleTitle || label
      : selected[0] || all;
  // The report endpoint accepts up to 100 repeated manager/source parameters.
  const overLimit = draft.length > (statusEdit ? 25 : 100);
  const valid = !overLimit && (!!all || !!draft.length);
  useLayoutEffect(() => {
    if (c.open) input.current?.focus({ preventScroll: true });
    else setTerm("");
  }, [c.open]);
  function show() {
    // Fast keyboard navigation may focus an offscreen trigger mid-scroll.
    // Position it before opening so the scroll listener doesn't dismiss the list.
    const trigger = c.trigger.current;
    const rect = trigger?.getBoundingClientRect();
    if (rect && (rect.top < 0 || rect.bottom > window.innerHeight)) {
      trigger?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: "instant",
      });
    }
    setDraft(values);
    c.show(0);
  }
  function toggle(value: string) {
    if (statusEdit && value === "archived") {
      setDraft(["archived"]);
      return;
    }
    setDraft((current) =>
      current.includes(value)
        ? current.filter((id) => id !== value)
        : [...current.filter((x) => !statusEdit || x !== "archived"), value],
    );
    if (term) {
      setTerm("");
      c.setActive(ordered.findIndex((o) => o.value === value));
    }
  }
  function apply() {
    if (!valid) return;
    if (
      values.length !== draft.length ||
      draft.some((v, i) => (statusEdit ? v !== values[i] : !values.includes(v)))
    )
      change(draft);
    c.close();
    c.trigger.current?.focus({ preventScroll: true });
  }
  return (
    <div className="choice cr-multi" data-filtered={!!values.length}>
      <button
        type="button"
        className="choice-trigger"
        disabled={disabled}
        ref={c.trigger as RefObject<HTMLButtonElement>}
        title={selected.join(", ") || all}
        aria-label={label}
        aria-describedby={c.id + "-summary"}
        aria-haspopup="dialog"
        aria-expanded={c.open}
        aria-controls={c.id}
        onClick={() => (c.open ? c.close() : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!c.open) show();
          }
        }}
      >
        <span>
          {(values.length === 1 || statusEdit) &&
            options.find((o) => o.value === values[0])?.icon}
          {title}
        </span>
        {values.length > 1 && <b>{values.length}</b>}
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <span id={c.id + "-summary"} hidden>
        {selected.join(", ") || all}
      </span>
      <ChoiceMenu
        controller={c}
        items={items}
        label={label}
        empty={s("Ничего не найдено", "No matches")}
        multiple={{
          className: vacancyList ? "cr-picker hrr-vacancies" : "cr-picker",
          values: draft,
          toggle,
          header: (
            <>
              {" "}
              {statusEdit && (
                <span className="rc-main-status">
                  {s("Основной", "Primary")} —{" "}
                  {options.find((o) => o.value === draft[0])?.label || "—"}
                </span>
              )}
              <label className="cr-find">
                <Search size={15} aria-hidden="true" />
                <input
                  type="text"
                  role="searchbox"
                  ref={input}
                  autoComplete="off"
                  placeholder={s("Поиск…", "Search…")}
                  aria-label={label}
                  aria-controls={c.id + "-items"}
                  aria-activedescendant={
                    c.open && items[c.active]
                      ? c.id + "-" + c.active
                      : undefined
                  }
                  value={term}
                  onChange={(e) => {
                    setTerm(e.target.value);
                    c.setActive(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Enter" || (e.key === " " && !term)) {
                      e.preventDefault();
                      if (e.ctrlKey || e.metaKey) apply();
                      else if (items[c.active]) toggle(items[c.active].value);
                    } else if (
                      ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)
                    )
                      c.onKeyDown(e, true);
                  }}
                />
              </label>
            </>
          ),
          footer: (
            <div className="cr-picker-actions">
              <button
                type="button"
                onClick={() => {
                  setDraft(reset);
                  setTerm("");
                  c.setActive(0);
                  input.current?.focus({ preventScroll: true });
                }}
              >
                {s("Сбросить", "Reset")}
              </button>
              <button
                type="button"
                disabled={!valid}
                className="cr-apply"
                onClick={apply}
              >
                {overLimit
                  ? statusEdit
                    ? s("До 25", "Up to 25")
                    : s("Не более 100", "Up to 100")
                  : s("Применить", "Apply")}
                {!overLimit && draft.length > 0 && <span>{draft.length}</span>}
              </button>
            </div>
          ),
        }}
      />
    </div>
  );
}
