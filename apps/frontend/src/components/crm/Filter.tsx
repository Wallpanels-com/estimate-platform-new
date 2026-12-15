import { useEffect, useState, type RefObject } from "react";
import { ChevronDown, Search } from "lucide-react";
import { ChoiceMenu, useChoices, type Choice } from "../Select";
import { useSalesText } from "../sales/shared";

/** Search the existing options without committing partial input to the report. */
export function Filter({
  label,
  value,
  change,
  options,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  options: Choice[];
}) {
  const s = useSalesText();
  const [term, setTerm] = useState("");
  const selected = options.find((o) => o.value === value)?.label || value;
  const items = options.filter((o) =>
    o.label.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()),
  );
  const c = useChoices(items, value, change);
  useEffect(() => {
    if (!c.open) setTerm("");
  }, [c.open]);
  function toggle() {
    if (c.open) {
      c.close();
      return;
    }
    setTerm("");
    c.show(options.findIndex((o) => o.value === value));
  }
  return (
    <div className="choice cr-filter" data-filtered={!!value}>
      <input
        role="combobox"
        ref={c.trigger as RefObject<HTMLInputElement>}
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={c.open}
        aria-controls={c.id}
        aria-activedescendant={
          c.open && items[c.active] ? c.id + "-" + c.active : undefined
        }
        autoComplete="off"
        value={c.open ? term : selected}
        title={selected}
        placeholder={s("Поиск…", "Search…")}
        onClick={() => {
          if (!c.open) toggle();
        }}
        onFocus={(e) => {
          if (!c.open) e.currentTarget.select();
        }}
        onBlur={() => {
          c.close();
          setTerm("");
        }}
        onKeyDown={(e) => {
          if (
            !c.open &&
            (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp")
          ) {
            e.preventDefault();
            toggle();
            return;
          }
          c.onKeyDown(e, true);
        }}
        onChange={(e) => {
          setTerm(e.target.value);
          if (!c.open) c.show(0);
          c.setActive(0);
        }}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={label}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          c.trigger.current?.focus();
          toggle();
        }}
      >
        {c.open ? <Search size={15} /> : <ChevronDown size={16} />}
      </button>
      <ChoiceMenu
        controller={c}
        items={items}
        selected={value}
        label={label}
        empty={s("Ничего не найдено", "No results")}
      />
    </div>
  );
}
