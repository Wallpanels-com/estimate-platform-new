import { useEffect, useLayoutEffect, useRef } from "react";

export function parsePresentationTotal(value: string): string | null {
  const normalized = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(normalized)) return null;
  return Number(normalized).toFixed(2);
}

export function formatPresentationTotal(value: string): string {
  const normalized = value.replace(/\s/g, "").replace(",", ".");
  if (!/^\d*(?:\.\d*)?$/.test(normalized)) return value;
  const [integer, fraction] = normalized.split(".");
  return (
    integer.replace(/\B(?=(\d{3})+(?!\d))/g, " ") +
    (fraction === undefined ? "" : `.${fraction}`)
  );
}

export default function PresentationAmountInput({
  value,
  label,
  disabled,
  invalid,
  autoFocus,
  describedBy = "manual-total-help",
  onChange,
}: {
  value: string;
  label: string;
  disabled: boolean;
  invalid: boolean;
  autoFocus?: boolean;
  describedBy?: string;
  onChange: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const selection = useRef<number | null>(null);
  useEffect(() => {
    if (autoFocus) {
      input.current?.focus();
      input.current?.select();
    }
  }, [autoFocus]);
  useLayoutEffect(() => {
    if (selection.current !== null) {
      input.current?.setSelectionRange(selection.current, selection.current);
      selection.current = null;
    }
  }, [value]);
  return (
    <input
      ref={input}
      aria-label={label}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      inputMode="decimal"
      value={value}
      disabled={disabled}
      data-long={value.length > 11 || undefined}
      onChange={(event) => {
        const raw = event.target.value;
        const logicalCaret = raw
          .slice(0, event.target.selectionStart ?? raw.length)
          .replace(/\s/g, "").length;
        const formatted = formatPresentationTotal(raw);
        let caret = 0,
          digits = 0;
        while (caret < formatted.length && digits < logicalCaret) {
          if (!/\s/.test(formatted[caret])) digits++;
          caret++;
        }
        selection.current = caret;
        onChange(formatted);
      }}
      onKeyDown={(event) => {
        const field = event.currentTarget,
          at = field.selectionStart;
        if (at !== null && at === field.selectionEnd) {
          if (event.key === "Backspace" && value[at - 1] === " ")
            field.setSelectionRange(at - 1, at - 1);
          if (event.key === "Delete" && value[at] === " ")
            field.setSelectionRange(at + 1, at + 1);
        }
      }}
    />
  );
}
