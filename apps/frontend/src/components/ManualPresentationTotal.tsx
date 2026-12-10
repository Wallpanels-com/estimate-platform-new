import StableLabel from "./StableLabel";
import { useAuth } from "../lib/auth";
import PriceFields from "./PriceFields";
import { useEffect, useRef, useState } from "react";
import { Check, Pencil, RotateCcw, X } from "lucide-react";
import { Button } from "./ui";
import { money } from "../lib/api";
import { useI18n } from "../lib/i18n";
import PresentationAmountInput, {
  formatPresentationTotal,
  parsePresentationTotal,
} from "./PresentationAmountInput";
export {
  formatPresentationTotal,
  parsePresentationTotal,
} from "./PresentationAmountInput";

type ManualPrice = { amount: string | null; upper?: string | null };
type Mode = "single" | "range";
const rangeMoney = (value: string) =>
  "$" + formatPresentationTotal(Number(value).toFixed(2).replace(/\.00$/, ""));

export default function ManualPresentationTotal({
  amount,
  upper,
  automatic,
  disabled,
  onSave,
  onPendingChange,
}: {
  amount: string | null;
  upper?: string | null;
  automatic: number;
  disabled: boolean;
  onSave: (value: ManualPrice) => Promise<boolean>;
  onPendingChange: (key: string, pending: boolean) => void;
}) {
  const { t } = useI18n();
  const { user } = useAuth();
  const preview = !!user?.workspace_preview_enabled;
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<Mode>("single");
  const [draft, setDraft] = useState("");
  const [upperDraft, setUpperDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const locked = saving || disabled;
  const savedRange = amount !== null && upper != null;
  useEffect(
    () => () => onPendingChange("manual-total", false),
    [onPendingChange],
  );
  function close() {
    setEditing(false);
    setError("");
    onPendingChange("manual-total", false);
    requestAnimationFrame(() => pencil.current?.focus());
  }
  async function save(value: ManualPrice) {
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
  const controls = (
    <>
      <Button
        type="submit"
        variant="primary"
        disabled={locked}
        aria-label={t("Save total")}
        title={t("Save total")}
      >
        <Check size={17} />
        {(preview || mode === "range") && t("Save")}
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
        {preview && t("Cancel")}
      </Button>
    </>
  );
  return (
    <div className="manual-presentation-total">
      {editing ? (
        <form
          className="manual-total-form"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !locked) {
              event.preventDefault();
              close();
            }
          }}
          onSubmit={(event) => {
            event.preventDefault();
            const value = parsePresentationTotal(draft);
            const high = (preview ? upperDraft.trim() !== "" : mode === "range")
              ? parsePresentationTotal(upperDraft)
              : null;
            if (
              value === null ||
              ((preview ? upperDraft.trim() !== "" : mode === "range") &&
                high === null)
            ) {
              setError(
                t(
                  "Enter an amount from 0 to 999999999.99, with up to two decimal places.",
                ),
              );
              return;
            }
            if (high !== null && Number(high) <= Number(value)) {
              setError(
                t("The upper price must be greater than the lower price."),
              );
              return;
            }
            void save({ amount: value, upper: high });
          }}
        >
          {preview ? (
            <>
              <PriceFields
                lower={draft}
                upper={upperDraft}
                disabled={locked}
                invalid={!!error}
                onLower={(value) => {
                  setDraft(value);
                  setError("");
                }}
                onUpper={(value) => {
                  setUpperDraft(value);
                  setError("");
                }}
              />
              <div className="price-entry-actions">{controls}</div>
            </>
          ) : (
            <>
              <div
                className="manual-total-mode"
                role="group"
                aria-label={t("Presentation price format")}
              >
                {(
                  [
                    ["single", "Single amount"],
                    ["range", "Range"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    disabled={locked}
                    aria-pressed={mode === value}
                    onClick={() => {
                      setMode(value);
                      setError("");
                    }}
                  >
                    {t(label)}
                  </button>
                ))}
              </div>
              <div
                className={`manual-total-editor${mode === "range" ? " is-range" : ""}`}
              >
                {mode === "range" ? (
                  <>
                    <label className="manual-range-field">
                      <span>{t("Range from")}</span>
                      <PresentationAmountInput
                        autoFocus
                        value={draft}
                        label={t("Lower presentation price")}
                        disabled={locked}
                        invalid={!!error}
                        onChange={(value) => {
                          setDraft(value);
                          setError("");
                        }}
                      />
                    </label>
                    <label className="manual-range-field">
                      <span>{t("Range to")}</span>
                      <PresentationAmountInput
                        value={upperDraft}
                        label={t("Upper presentation price")}
                        disabled={locked}
                        invalid={!!error}
                        onChange={(value) => {
                          setUpperDraft(value);
                          setError("");
                        }}
                      />
                    </label>
                    <div className="manual-total-actions">{controls}</div>
                  </>
                ) : (
                  <>
                    <PresentationAmountInput
                      autoFocus
                      value={draft}
                      label={t("Presentation grand total")}
                      disabled={locked}
                      invalid={!!error}
                      onChange={(value) => {
                        setDraft(value);
                        setError("");
                      }}
                    />
                    {controls}
                  </>
                )}
              </div>
            </>
          )}
        </form>
      ) : (
        <div className="manual-total-value">
          {savedRange ? (
            <strong
              className="manual-total-range"
              aria-label={`${rangeMoney(amount!)} – ${rangeMoney(upper!)}`}
            >
              <span>{rangeMoney(amount!)}</span>
              <span>– {rangeMoney(upper!)}</span>
            </strong>
          ) : (
            <strong>{money(amount ?? automatic)}</strong>
          )}
          <button
            ref={pencil}
            type="button"
            className="button ghost"
            disabled={locked}
            aria-label={t("Edit presentation total")}
            title={t("Edit presentation total")}
            onClick={() => {
              setDraft(formatPresentationTotal(amount ?? automatic.toFixed(2)));
              setUpperDraft(
                upper == null ? "" : formatPresentationTotal(upper),
              );
              setMode(savedRange ? "range" : "single");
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
          <StableLabel
            text={
              preview && !editing
                ? "Custom total. Prices and tax are hidden."
                : "PDF shows your amount or range. Item prices are hidden; no extra tax is added."
            }
          />
        </p>
      )}
      {amount !== null && !editing && (
        <Button
          variant="secondary"
          className="manual-total-reset"
          aria-label={t("Restore calculated total")}
          disabled={locked}
          onClick={() => void save({ amount: null })}
        >
          <RotateCcw size={15} aria-hidden="true" />
          <StableLabel
            text={preview ? "Use calculated total" : "Restore calculated total"}
          />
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
