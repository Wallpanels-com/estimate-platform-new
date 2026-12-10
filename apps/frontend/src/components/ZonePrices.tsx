import StableLabel from "./StableLabel";
import { useAuth } from "../lib/auth";
import PriceFields from "./PriceFields";
import { useEffect, useState, useRef } from "react";
import { Check, Pencil, X } from "lucide-react";
import { Button } from "./ui";
import { useI18n } from "../lib/i18n";
import PresentationAmountInput, {
  formatPresentationTotal,
  parsePresentationTotal,
} from "./PresentationAmountInput";
import type { Zone } from "../lib/types";

export type ZonePrice = { amount: string | null; upper?: string | null };
export type ZonePriceSummary = {
  enabled: boolean;
  prices: Record<string, ZonePrice>;
  lower: string;
  upper: string;
  complete: boolean;
  missing: string[];
};
const dollars = (value: string) =>
  "$" + formatPresentationTotal(Number(value).toFixed(2).replace(/\.00$/, ""));
export const zonePriceLabel = (price?: ZonePrice) =>
  !price || price.amount == null
    ? null
    : dollars(price.amount) +
      (price.upper != null ? " – " + dollars(price.upper) : "");
export const zoneTotalLabel = (summary: ZonePriceSummary) =>
  zonePriceLabel({
    amount: summary.lower,
    upper: summary.lower === summary.upper ? null : summary.upper,
  });

function PriceRow({
  zone,
  price,
  disabled,
  onSave,
  onPendingChange,
  onEditZone,
}: {
  zone: Zone;
  onEditZone: () => void;
  price?: ZonePrice;
  disabled: boolean;
  onSave: (price: ZonePrice) => Promise<boolean>;
  onPendingChange: (key: string, pending: boolean) => void;
}) {
  const { t } = useI18n();
  const { user } = useAuth();
  const preview = !!user?.workspace_preview_enabled;
  const [editing, setEditing] = useState(false);
  const [range, setRange] = useState(false);
  const [low, setLow] = useState("");
  const [high, setHigh] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const draftKey = "zone-price-" + zone.id;
  const pendingCallback = useRef(onPendingChange);
  pendingCallback.current = onPendingChange;
  useEffect(() => () => pendingCallback.current(draftKey, false), [draftKey]);
  function close() {
    setEditing(false);
    setError("");
    onPendingChange(draftKey, false);
  }
  async function submit() {
    if (saving || disabled) return;
    const amount = parsePresentationTotal(low),
      upper = (preview ? high.trim() !== "" : range)
        ? parsePresentationTotal(high)
        : null;
    if (
      amount === null ||
      ((preview ? high.trim() !== "" : range) && upper === null)
    )
      return setError(
        t(
          "Enter an amount from 0 to 999999999.99, with up to two decimal places.",
        ),
      );
    if (upper !== null && Number(upper) <= Number(amount))
      return setError(
        t("The upper price must be greater than the lower price."),
      );
    setSaving(true);
    setError("");
    try {
      if (await onSave({ amount, upper })) close();
      else setError(t("Total was not saved. Your entry is preserved."));
    } finally {
      setSaving(false);
    }
  }
  return (
    <article className="zone-price-row" aria-label={zone.label}>
      <div className="zone-price-heading">
        <h3>
          <button
            className="zone-price-name"
            type="button"
            disabled={disabled || editing}
            onClick={onEditZone}
            title={t("Edit zone")}
          >
            {zone.label}
          </button>
        </h3>
        {!editing && (
          <Button
            disabled={disabled}
            aria-label={t("Edit price for {0}", zone.label)}
            onClick={() => {
              setLow(formatPresentationTotal(price?.amount ?? ""));
              setHigh(formatPresentationTotal(price?.upper ?? ""));
              setRange(price?.upper != null);
              setEditing(true);
              onPendingChange(draftKey, true);
            }}
          >
            <Pencil size={15} />
            <StableLabel
              text={price?.amount == null ? "Set zone price" : "Edit"}
            />
          </Button>
        )}
      </div>
      {editing ? (
        <form
          className="zone-price-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !saving) {
              e.preventDefault();
              close();
            }
          }}
        >
          {preview ? (
            <PriceFields
              lower={low}
              upper={high}
              disabled={saving || disabled}
              invalid={!!error}
              onLower={(value) => {
                setLow(value);
                setError("");
              }}
              onUpper={(value) => {
                setHigh(value);
                setError("");
              }}
            />
          ) : (
            <>
              <div
                className="manual-total-mode"
                role="group"
                aria-label={t("Presentation price format")}
              >
                <button
                  type="button"
                  disabled={saving || disabled}
                  aria-pressed={!range}
                  onClick={() => {
                    setRange(false);
                    setError("");
                  }}
                >
                  {t("Single amount")}
                </button>
                <button
                  type="button"
                  disabled={saving || disabled}
                  aria-pressed={range}
                  onClick={() => {
                    setRange(true);
                    setError("");
                  }}
                >
                  {t("Range")}
                </button>
              </div>
              <div className="zone-price-fields manual-total-editor">
                <label>
                  <span>{t(range ? "From ($)" : "Amount ($)")}</span>
                  <PresentationAmountInput
                    autoFocus
                    value={low}
                    label={t(
                      range
                        ? "Lower presentation price"
                        : "Presentation grand total",
                    )}
                    invalid={!!error}
                    disabled={saving || disabled}
                    onChange={(v) => {
                      setLow(v);
                      setError("");
                    }}
                  />
                </label>
                {range && (
                  <label>
                    <span>{t("To ($)")}</span>
                    <PresentationAmountInput
                      value={high}
                      label={t("Upper presentation price")}
                      invalid={!!error}
                      disabled={saving || disabled}
                      onChange={(v) => {
                        setHigh(v);
                        setError("");
                      }}
                    />
                  </label>
                )}
              </div>
            </>
          )}
          <div className="button-row">
            <Button
              type="submit"
              variant="primary"
              disabled={saving || disabled}
            >
              <Check size={16} />
              <StableLabel text="Save" />
            </Button>
            <Button disabled={saving} onClick={close}>
              <X size={16} />
              <StableLabel text="Cancel" />
            </Button>
          </div>
          {error && (
            <p className="manual-total-error" role="alert">
              {error}
            </p>
          )}
        </form>
      ) : (
        <p className="zone-price-value">
          {zonePriceLabel(price) ?? t("Price not set")}
        </p>
      )}
    </article>
  );
}

export default function ZonePrices({
  zones,
  onEditZone,
  summary,
  busy,
  hasDrafts,
  onSave,
  onPendingChange,
}: {
  zones: Zone[];
  onEditZone: (id: string) => void;
  summary: ZonePriceSummary;
  busy: boolean;
  hasDrafts: boolean;
  onSave: (id: string, price: ZonePrice) => Promise<boolean>;
  onPendingChange: (key: string, pending: boolean) => void;
}) {
  const { t } = useI18n();
  // One open row at a time; its own controls remain enabled while it has a draft.
  const [active, setActive] = useState<string | null>(null);
  return (
    <section className="zone-prices" aria-label={t("Zones and prices only")}>
      <p id="manual-total-help" className="form-hint">
        <StableLabel text="Set a single amount or range for each zone. The PDF total adds all lower and upper prices separately. No extra tax or markup is added." />
      </p>
      {!zones.length && <p>{t("Add a zone to set its price.")}</p>}
      {zones.map((zone) => (
        <PriceRow
          key={zone.id}
          zone={zone}
          onEditZone={() => onEditZone(zone.id)}
          price={summary.prices[zone.id]}
          disabled={busy || (hasDrafts && active !== zone.id)}
          onSave={(price) => onSave(zone.id, price)}
          onPendingChange={(key, pending) => {
            setActive(pending ? zone.id : null);
            onPendingChange(key, pending);
          }}
        />
      ))}
    </section>
  );
}
