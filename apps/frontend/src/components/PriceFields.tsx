import { useId } from "react";
import { useI18n } from "../lib/i18n";
import PresentationAmountInput from "./PresentationAmountInput";

/** A price becomes a range only when its optional upper bound is filled. */
export default function PriceFields({
  lower,
  upper,
  disabled,
  invalid,
  onLower,
  onUpper,
}: {
  lower: string;
  upper: string;
  disabled: boolean;
  invalid: boolean;
  onLower: (value: string) => void;
  onUpper: (value: string) => void;
}) {
  const { t } = useI18n();
  const help = useId();
  return (
    <div className="price-entry">
      <div className="price-entry-fields">
        <label>
          <span>{t("Amount / from ($)")}</span>
          <PresentationAmountInput
            autoFocus
            value={lower}
            label={t("Amount / from ($)")}
            disabled={disabled}
            invalid={invalid}
            describedBy={help}
            onChange={onLower}
          />
        </label>
        <label>
          <span>
            {t("Up to ($)")} <small>{t("optional")}</small>
          </span>
          <PresentationAmountInput
            value={upper}
            label={t("Up to ($), optional")}
            disabled={disabled}
            invalid={invalid}
            describedBy={help}
            onChange={onUpper}
          />
        </label>
      </div>
      <p id={help}>{t("For one price, leave the second field empty.")}</p>
    </div>
  );
}
