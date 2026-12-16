import { useRef, useLayoutEffect, useState } from "react";

function formatted(raw: string) {
  const [whole, decimal] = raw.split(".");
  return (
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f") +
    (decimal !== undefined ? "." + decimal : "")
  );
}
export default function AmountInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (raw: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const [, update] = useState(0);
  useLayoutEffect(() => {
    if (caret.current == null || !ref.current) return;
    ref.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  return (
    <input
      ref={ref}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={formatted(value)}
      onKeyDown={(e) => {
        const el = e.currentTarget,
          i = el.selectionStart || 0;
        if (i !== el.selectionEnd) return;
        if (e.key === "Backspace" && el.value[i - 1] === "\u202f")
          el.setSelectionRange(i - 1, i - 1);
        if (e.key === "Delete" && el.value[i] === "\u202f")
          el.setSelectionRange(i + 1, i + 1);
      }}
      onChange={(e) => {
        const input = e.currentTarget;
        const normalize = (v: string) =>
          v
            .replace(/[\s$]/g, "")
            .replace(/,(?=\d{3}(?:,|\.|$))/g, "")
            .replace(",", ".")
            .replace(/^\./, "0.");
        const next = normalize(input.value);
        if (!/^-?\d*(?:\.\d{0,2})?$/.test(next)) return;
        const position = normalize(
          input.value.slice(0, input.selectionStart ?? input.value.length),
        ).length;
        const display = formatted(next);
        let i = 0,
          n = 0;
        while (i < display.length && n < position)
          if (display[i++] !== "\u202f") n++;
        caret.current = i;
        update((count) => count + 1);
        onChange(next);
      }}
    />
  );
}
