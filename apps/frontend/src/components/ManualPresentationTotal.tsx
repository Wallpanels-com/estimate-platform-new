import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Pencil, RotateCcw, X } from "lucide-react";
import { Button } from "./ui";
import { money } from "../lib/api";
import { useI18n } from "../lib/i18n";

export function parsePresentationTotal(value: string): string | null {
  const normalized = value
    .trim()
    .replace(/[\s\u00a0]/g, "")
    .replace(",", ".");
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

export default function ManualPresentationTotal({
  amount,
  automatic,
  disabled,
  onSave,
  onPendingChange,
}: {
  amount: string | null;
  automatic: number;
  disabled: boolean;
  onSave: (amount: string | null) => Promise<boolean>;
  onPendingChange: (key: string, pending: boolean) => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const selection = useRef<number | null>(null);
  const locked = saving || disabled;
  useEffect(
    () => () => onPendingChange("manual-total", false),
    [onPendingChange],
  );
  useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    }
  }, [editing]);
  useLayoutEffect(() => {
    if (selection.current !== null) {
      input.current?.setSelectionRange(selection.current, selection.current);
      selection.current = null;
    }
  }, [draft]);
  function close() {
    setEditing(false);
    setError("");
    onPendingChange("manual-total", false);
    requestAnimationFrame(() => pencil.current?.focus());
  }
  async function save(value: string | null) {
    if (locked || pending.current) return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      if (await onSave(value)) close();
      else setError(t("Total was not saved. Your entry is preserved."));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  return (
    <div className="manual-presentation-total">
      {editing ? (
        <form
          className="manual-total-editor"
          data-long={draft.length > 11 || undefined}
          onSubmit={(event) => {
            event.preventDefault();
            const value = parsePresentationTotal(draft);
            if (value === null) {
              setError(
                t(
                  "Enter an amount from 0 to 999999999.99, with up to two decimal places.",
                ),
              );
              return;
            }
            void save(value);
          }}
        >
          <input
            ref={input}
            aria-label={t("Presentation grand total")}
            aria-invalid={!!error}
            aria-describedby="manual-total-help"
            inputMode="decimal"
            value={draft}
            disabled={locked}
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
              setDraft(formatted);
              setError("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !locked) {
                event.preventDefault();
                close();
              }
              const field = event.currentTarget,
                at = field.selectionStart;
              if (at !== null && at === field.selectionEnd) {
                if (event.key === "Backspace" && draft[at - 1] === " ")
                  field.setSelectionRange(at - 1, at - 1);
                if (event.key === "Delete" && draft[at] === " ")
                  field.setSelectionRange(at + 1, at + 1);
              }
            }}
          />
          <Button
            type="submit"
            variant="primary"
            disabled={locked}
            aria-label={t("Save total")}
            title={t("Save total")}
          >
            <Check size={17} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={locked}
            onClick={close}
            aria-label={t("Cancel")}
            title={t("Cancel")}
          >
            <X size={17} />
          </Button>
        </form>
      ) : (
        <div className="manual-total-value">
          <strong>{money(amount ?? automatic)}</strong>
          <button
            ref={pencil}
            type="button"
            className="button ghost"
            disabled={locked}
            aria-label={t("Edit presentation total")}
            title={t("Edit presentation total")}
            onClick={() => {
              setDraft(formatPresentationTotal(amount ?? automatic.toFixed(2)));
              setError("");
              setEditing(true);
              onPendingChange("manual-total", true);
            }}
          >
            <Pencil size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {(editing || amount !== null) && (
        <p id="manual-total-help" className="manual-total-help">
          {t(
            "Exact PDF total. Item prices are hidden; no range or extra tax is added.",
          )}
        </p>
      )}
      {amount !== null && !editing && (
        <Button
          variant="secondary"
          className="manual-total-reset"
          disabled={locked}
          onClick={() => void save(null)}
        >
          <RotateCcw size={15} aria-hidden="true" />
          {t("Restore calculated total")}
        </Button>
      )}
      {error && (
        <p className="manual-total-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
