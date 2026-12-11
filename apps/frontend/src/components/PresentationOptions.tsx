import { useAuth } from "../lib/auth";
import {
  Calculator,
  Sigma,
  Percent,
  BadgeDollarSign,
  ListTree,
} from "lucide-react";
import { useI18n } from "../lib/i18n";

export type PresentationVisibility = {
  show_prices: boolean;
  show_grand_total: boolean;
  show_calculations: boolean;
};

export default function PresentationOptions({
  value,
  disabled,
  onChange,
  taxEnabled,
  onTax,
  workGroups,
}: {
  value: PresentationVisibility;
  disabled: boolean;
  onChange: (value: PresentationVisibility) => void;
  taxEnabled?: boolean;
  onTax?: () => void;
  workGroups?: { enabled: boolean; disabled: boolean; onChange: () => void };
}) {
  const { t } = useI18n();
  const { user } = useAuth();
  const preview = !!user?.workspace_preview_enabled;
  return (
    <div
      className="presentation-visibility"
      role="group"
      aria-label={t("Presentation visibility")}
    >
      <button
        type="button"
        disabled={disabled}
        aria-label={t("PDF without prices")}
        aria-pressed={!value.show_prices}
        title={t(
          value.show_prices
            ? "Hide prices, totals and Investment Summary in the PDF"
            : "Prices are hidden. Click to show prices in the PDF",
        )}
        onClick={() => onChange({ ...value, show_prices: !value.show_prices })}
      >
        <BadgeDollarSign size={17} aria-hidden="true" />
        {preview && <span>{t("No prices")}</span>}
      </button>
      {(
        [
          ["show_grand_total", "Show grand total in PDF", Sigma],
          ["show_calculations", "Show calculations in PDF", Calculator],
        ] as const
      ).map(([key, label, Icon]) => (
        <button
          type="button"
          key={key}
          disabled={disabled}
          aria-label={t(label)}
          title={t(label)}
          aria-pressed={value[key]}
          onClick={() => onChange({ ...value, [key]: !value[key] })}
        >
          <Icon size={17} aria-hidden="true" />
          {preview && (
            <span>
              {t(key === "show_grand_total" ? "PDF total" : "Calculations")}
            </span>
          )}
        </button>
      ))}
      {onTax ? (
        <button
          type="button"
          disabled={disabled}
          aria-label={t("Tax settings")}
          title={t("Tax settings")}
          aria-pressed={!!taxEnabled}
          aria-haspopup="dialog"
          onClick={onTax}
        >
          <Percent size={17} aria-hidden="true" />
          {preview && <span>{t("Tax")}</span>}
        </button>
      ) : null}
      {workGroups && (
        <button
          type="button"
          className="presentation-work-groups"
          disabled={workGroups.disabled}
          aria-label={t("Show work groups in PDF")}
          aria-pressed={workGroups.enabled}
          title={t(
            "Show group headings and separate their items in the presentation",
          )}
          onClick={workGroups.onChange}
        >
          <ListTree size={17} aria-hidden="true" />
          <span>{t("Work groups")}</span>
        </button>
      )}
    </div>
  );
}
