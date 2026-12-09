import { useEffect, useRef, useState } from "react";
import { Check, Pencil, X } from "lucide-react";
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
              setDraft(event.target.value);
              setError("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !locked) {
                event.preventDefault();
                close();
              }
            }}
          />
          <Button
            type="submit"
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
              setDraft(amount ?? automatic.toFixed(2));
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
          variant="ghost"
          className="manual-total-reset"
          disabled={locked}
          onClick={() => void save(null)}
        >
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
