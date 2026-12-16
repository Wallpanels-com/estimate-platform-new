import { X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import Select from "./Select";
import { defaultStatuses, statusLabel, useHRStatuses } from "../lib/hrStatuses";
import { detailFields } from "../lib/candidateIntake";
import { Field } from "./ui";

export const channels: Record<string, string> = {
  work: "Work.ua",
  djinni: "Djinni",
  target: "Target",
  manual: "Вручную",
  telegram: "Telegram",
  other: "Другое",
};
const icons: Record<string, string> = {
  work: "work.ico",
  djinni: "djinni.png",
  target: "meta.svg",
};
export function Source({ id }: { id: string }) {
  const { language } = useI18n();
  return (
    <span className={"rc-channel rc-" + id}>
      {icons[id] && (
        <img src={"/brand/" + icons[id]} alt="" width={17} height={17} />
      )}
      {language === "en" && id === "manual"
        ? "Manual"
        : language === "en" && id === "other"
          ? "Other"
          : channels[id]}
    </span>
  );
}
export function SourceButtons({
  value,
  change,
}: {
  value: string;
  change: (v: string) => void;
}) {
  const { language } = useI18n();
  return (
    <div
      className="span-all rc-channel-list"
      role="group"
      aria-label={language === "ru" ? "Источник" : "Source"}
    >
      {Object.keys(channels).map((k) => (
        <button
          type="button"
          key={k}
          aria-pressed={value === k}
          onClick={() => change(k)}
        >
          <Source id={k} />
        </button>
      ))}
    </div>
  );
}
export function Extra({
  value,
  primary,
  change,
  disabled,
}: {
  value: string[];
  primary: string;
  change: (v: string[]) => void;
  disabled?: boolean;
}) {
  const { language } = useI18n();
  const { data = defaultStatuses } = useHRStatuses();
  const label = language === "ru" ? "Добавить статус" : "Add status";
  return (
    <div className="rc-tags">
      {value.map((k) => (
        <button
          type="button"
          key={k}
          disabled={disabled}
          onClick={() => change(value.filter((x) => x !== k))}
        >
          {statusLabel(data, k, language)} <X size={14} />
        </button>
      ))}
      <Select
        aria-label={label}
        value=""
        disabled={disabled || value.length >= 24}
        onChange={(e) => {
          if (e.target.value) change([...value, e.target.value]);
        }}
      >
        <option value="">＋ {label}</option>
        {data
          .filter(
            (x) =>
              x.key !== "archived" &&
              x.key !== primary &&
              !value.includes(x.key),
          )
          .map((x) => (
            <option key={x.key} value={x.key}>
              {statusLabel(data, x.key, language)}
            </option>
          ))}
      </Select>
    </div>
  );
}
export function ExperienceFields({
  values,
  edit,
}: {
  values: Record<string, string>;
  edit: (key: string, value: string) => void;
}) {
  const { language } = useI18n();
  const labels: Record<string, string> = {
    experience: "Опыт",
    english: "Английский",
    us_market: "Рынок США",
    drawings: "Чертежи",
    skills: "Навыки и инструменты",
  };
  return (
    <>
      {Object.entries(detailFields).map(([key, label]) => (
        <Field
          key={key}
          label={language === "ru" ? labels[key] : label}
          className={key === "experience" ? "span-all" : ""}
        >
          {key === "experience" ? (
            <textarea
              rows={2}
              name={key}
              value={values[key]}
              onChange={(e) => edit(key, e.target.value)}
              maxLength={500}
            />
          ) : (
            <input
              value={values[key]}
              name={key}
              onChange={(e) => edit(key, e.target.value)}
              maxLength={2000}
            />
          )}
        </Field>
      ))}
    </>
  );
}
