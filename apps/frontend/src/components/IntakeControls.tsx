import { useStudio } from "../components/studioContext";
import { CandidateStatusMark } from "./HRStatusSelect";
import { Settings2 } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { Filter } from "./crm/Filter";
import { Button } from "./ui";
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
export function SourceIcon({ id }: { id: string }) {
  return Object.hasOwn(icons, id) ? (
    <img src={"/brand/" + icons[id]} width={16} height={16} alt="" />
  ) : null;
}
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
export function StatusPicker({
  values,
  change,
  onManage,
  disabled = false,
  filter = false,
}: {
  values: string[];
  change: (values: string[]) => void;
  onManage: () => void;
  disabled?: boolean;
  filter?: boolean;
}) {
  const studio = useStudio();
  const { language, t } = useI18n();
  const { data = defaultStatuses } = useHRStatuses();
  return (
    <div className="hr-status-picker">
      <Filter
        label={t("Candidate status")}
        all={filter ? t("All active statuses") : undefined}
        options={data.map((s) => ({
          value: s.key,
          icon: studio ? <CandidateStatusMark status={s.key} /> : undefined,
          label: statusLabel(data, s.key, language),
        }))}
        change={change}
        values={values}
        disabled={disabled}
        statusEdit={!filter}
      />
      <Button
        variant="ghost"
        aria-label={t("Manage statuses")}
        disabled={disabled}
        onClick={onManage}
      >
        <Settings2 size={17} />
      </Button>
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
