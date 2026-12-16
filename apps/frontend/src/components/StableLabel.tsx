import { useI18n } from "../lib/i18n";
import { translate } from "../lib/locale";

/** Reserve both translations in the same grid cell, without extra accessible text. */
export default function StableLabel({
  text,
  values = [],
}: {
  text: string;
  values?: unknown[];
}) {
  const { t } = useI18n();
  return (
    <span
      className="stable-label"
      data-label-en={translate(text, "en", ...values)}
      data-label-ru={translate(text, "ru", ...values)}
    >
      <span>{t(text, ...values)}</span>
    </span>
  );
}

export function Pair({ ru, en }: { ru: string; en: string }) {
  const { language } = useI18n();
  return (
    <span
      className="stable-label studio-label"
      data-label-ru={ru}
      data-label-en={en}
    >
      <span>{language === "ru" ? ru : en}</span>
    </span>
  );
}
