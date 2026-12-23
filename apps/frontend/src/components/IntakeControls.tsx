import { useState } from "react";
import { Pencil, X, Plus, RotateCcw } from "lucide-react";
import { patch, errorMessage } from "../lib/api";
import { ErrorNotice } from "./ui";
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
  fields = standardFields,
}: {
  values: Record<string, string>;
  edit: (key: string, value: string) => void;
  fields?: IntakeField[];
}) {
  const { language } = useI18n();
  return (
    <>
      <Field
        label={language === "ru" ? "Опыт" : "Years of experience"}
        className="span-all"
      >
        <textarea
          rows={Math.min(
            10,
            Math.max(3, (values.experience || "").split("\n").length),
          )}
          name="experience"
          value={values.experience || ""}
          maxLength={10000}
          onChange={(e) => edit("experience", e.target.value)}
        />
      </Field>
      {fields
        .filter((f) => !f.hidden || values[f.key])
        .map(({ key, label, hidden }) => (
          <Field
            key={key}
            label={
              (language === "en" && base[key] === label ? en[key] : label) +
              (hidden ? (language === "ru" ? " (скрыто)" : " (hidden)") : "")
            }
          >
            <input
              name={key}
              value={values[key] || ""}
              readOnly={hidden}
              maxLength={2000}
              onChange={(e) => edit(key, e.target.value)}
            />
          </Field>
        ))}
    </>
  );
}

export type IntakeField = { key: string; label: string; hidden?: boolean };
const base: Record<string, string> = {
  english: "Английский",
  us_market: "Рынок США",
  drawings: "Чертежи",
  skills: "Навыки и инструменты",
  field_pay: "Желаемая зарплата",
  field_format: "Формат работы",
  field_portfolio: "Портфолио и соцсети",
};
const en: Record<string, string> = {
  ...detailFields,
  field_pay: "Salary expectations",
  field_format: "Work format",
  field_portfolio: "Portfolio and social profiles",
};
export const standardFields: IntakeField[] = Object.keys(detailFields)
  .filter((k) => k !== "experience")
  .map((key) => ({ key, label: base[key] }));
export function splitDetails(
  values: Record<string, string>,
  fields: IntakeField[] = standardFields,
) {
  const body = { ...values };
  const custom: Record<string, string> = {};
  for (const key of Object.keys(body))
    if (key.startsWith("field_")) {
      if (fields.some((f) => f.key === key && !f.hidden))
        custom[key] = body[key];
      delete body[key];
    }
  return { ...body, custom };
}
export function EditIntake({
  id,
  name,
  current,
  save,
  cancel,
  block,
}: {
  id: string;
  name: string;
  current: IntakeField[];
  save: (f: IntakeField[]) => void;
  cancel: () => void;
  block: (v: boolean) => void;
}) {
  const [fields, set] = useState(current),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [editing, focus] = useState("");
  const ru = useI18n().language === "ru";
  const change = (key: string, p: Partial<IntakeField>) =>
    set((fs) => fs.map((f) => (f.key === key ? { ...f, ...p } : f)));
  const display = (key: string, label: string) =>
    !ru && base[key] === label ? en[key] : label;
  const active = fields.filter((f) => !f.hidden);
  const valid =
    active.every((f) => f.label.trim()) &&
    new Set(
      active.map((f) => f.label.trim().replace(/\s+/g, " ").toLowerCase()),
    ).size === active.length;
  return (
    <form
      className="wp-intake"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid || busy) return;
        wait(true);
        block(true);
        fail("");
        try {
          save(
            await patch<IntakeField[]>(
              "/hr/vacancies/" + id + "/intake-fields",
              { expected: current, fields },
            ),
          );
        } catch (e) {
          fail(errorMessage(e));
        } finally {
          wait(false);
          block(false);
        }
      }}
    >
      <div className="modal-body">
        <h3>
          {ru ? "Поля вакансии" : "Vacancy fields"} · {name}
        </h3>
        <p>
          {ru
            ? "Изменения увидят все рекрутеры. При скрытии поля старые ответы сохранятся."
            : "All recruiters will see the changes. Hiding fields preserves previous answers."}
        </p>
        <fieldset disabled={busy} className="hr-form-fieldset">
          {active.map(({ key, label }) => (
            <div className="wp-field-row" key={key}>
              {editing === key ? (
                <input
                  autoFocus
                  aria-label={ru ? "Название поля" : "Field name"}
                  value={display(key, label)}
                  maxLength={80}
                  onChange={(e) => change(key, { label: e.target.value })}
                />
              ) : (
                <span>{display(key, label)}</span>
              )}
              <Button
                variant="ghost"
                aria-label={
                  (ru ? "Переименовать " : "Rename ") + display(key, label)
                }
                onClick={() => focus(key)}
              >
                <Pencil size={16} />
              </Button>
              <Button
                variant="ghost"
                aria-label={(ru ? "Скрыть " : "Hide ") + display(key, label)}
                onClick={() => {
                  if (!current.some((f) => f.key === key))
                    set(fields.filter((f) => f.key !== key));
                  else
                    change(key, {
                      hidden: true,
                      label: current.find((f) => f.key === key)!.label,
                    });
                }}
              >
                <X size={18} />
              </Button>
            </div>
          ))}
          <Button
            disabled={active.length >= 30}
            onClick={() => {
              const key = "field_" + crypto.randomUUID().replaceAll("-", "");
              set([...fields, { key, label: "" }]);
              focus(key);
            }}
          >
            <Plus size={16} />
            {ru ? "Добавить поле" : "Add field"}
          </Button>
          {fields.some((f) => f.hidden) && (
            <details>
              <summary>{ru ? "Скрытые поля" : "Hidden fields"}</summary>
              {fields
                .filter((f) => f.hidden)
                .map((f) => (
                  <Button
                    key={f.key}
                    disabled={active.length >= 30}
                    onClick={() => change(f.key, { hidden: false })}
                  >
                    <RotateCcw size={14} />
                    {display(f.key, f.label)}
                  </Button>
                ))}
            </details>
          )}
        </fieldset>
        {!valid && (
          <p role="status">
            {ru
              ? "Укажите уникальное название для каждого поля."
              : "Enter a unique name for each field."}
          </p>
        )}
        {error && <ErrorNotice>{error}</ErrorNotice>}
      </div>
      <footer className="modal-footer">
        <Button disabled={busy} onClick={cancel}>
          {ru ? "Отмена" : "Cancel"}
        </Button>
        <Button variant="primary" type="submit" disabled={!valid} busy={busy}>
          {ru ? "Сохранить поля" : "Save fields"}
        </Button>
      </footer>
    </form>
  );
}
