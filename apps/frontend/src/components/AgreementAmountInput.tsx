import { useContext, useLayoutEffect, useRef, useState } from "react";
import { FieldContext } from "../lib/fieldContext";

export function groupAmount(value: string) {
  const [whole, fraction] = value.split(".");
  return (
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ") +
    (fraction === undefined ? "" : `.${fraction}`)
  );
}
export function parseAmount(input: string): string | null {
  let raw = input.replace(/[\s\u00a0\u202f$]/g, "");
  if (/^\d{1,3}(,\d{3})+(\.\d{0,2})?$/.test(raw)) raw = raw.replace(/,/g, "");
  else raw = raw.replace(",", ".");
  if (raw.startsWith(".")) raw = `0${raw}`;
  return /^(?:\d{1,12}(?:\.\d{0,2})?)?$/.test(raw) ? raw : null;
}

/** Visual grouping only: the saved value remains an unformatted decimal. */
export default function AgreementAmountInput({
  value,
  id,
  onChange,
}: {
  value: string;
  id?: string;
  onChange: (value: string) => void;
}) {
  const field = useContext(FieldContext);
  const ref = useRef<HTMLInputElement>(null),
    caret = useRef<number | null>(null);
  const [edit, setEdit] = useState(0);
  const shown = groupAmount(value);
  useLayoutEffect(() => {
    if (caret.current !== null && ref.current === document.activeElement) {
      ref.current!.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [value, edit]);
  function accept(raw: string, position: number) {
    const next = parseAmount(raw);
    if (next === null) {
      if (ref.current) ref.current.value = shown;
      return;
    }
    const count =
      raw.slice(0, position).replace(/[^\d.,]/g, "").length +
      (/^[.,]/.test(raw.replace(/[\s\u00a0\u202f$]/g, "")) ? 1 : 0);
    const formatted = groupAmount(next);
    let seen = 0,
      target = 0;
    while (target < formatted.length && seen < count) {
      if (formatted[target] !== " ") seen++;
      target++;
    }
    caret.current = target;
    onChange(next);
    setEdit((n) => n + 1);
  }
  return (
    <input
      ref={ref}
      id={id ?? field?.id}
      aria-labelledby={field?.labelId}
      aria-describedby={field?.hintId}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={shown}
      onChange={(e) =>
        accept(e.target.value, e.target.selectionStart ?? e.target.value.length)
      }
      onBlur={() => {
        if (value.endsWith(".")) onChange(value.slice(0, -1));
      }}
      onKeyDown={(e) => {
        const el = e.currentTarget,
          pos = el.selectionStart;
        if (pos === null || pos !== el.selectionEnd) return;
        if (e.key === "Backspace" && pos > 1 && shown[pos - 1] === " ") {
          e.preventDefault();
          accept(shown.slice(0, pos - 2) + shown.slice(pos), pos - 2);
        } else if (e.key === "Delete" && shown[pos] === " ") {
          e.preventDefault();
          accept(shown.slice(0, pos) + shown.slice(pos + 2), pos);
        }
      }}
    />
  );
}
