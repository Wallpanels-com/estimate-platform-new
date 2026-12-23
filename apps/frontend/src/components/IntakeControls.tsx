import { useState } from "react";
import {
  Pencil,
  X,
  Plus,
  RotateCcw,
  ArrowUp,
  ArrowDown,
  Check,
  Paperclip,
} from "lucide-react";
import { useRef } from "react";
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
  editor,
  values,
  edit,
  fields = standardFields,
}: {
  editor?: { current: IntakeField[]; set: (fields: IntakeField[]) => void };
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
      <IntakeRows fields={fields} editor={editor} values={values} edit={edit} />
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

export function fieldName({ key, label }: IntakeField, ru: boolean) {
  return !ru && base[key] === label ? en[key] : label;
}

function IntakeRows({
  fields,
  editor,
  values,
  edit,
}: {
  fields: IntakeField[];
  editor?: { current: IntakeField[]; set: (fields: IntakeField[]) => void };
  values: Record<string, string>;
  edit: (key: string, value: string) => void;
}) {
  const [renaming, rename] = useState("");
  const ru = useI18n().language === "ru";
  const active = fields.filter((f) => !f.hidden);
  function change(key: string, patch: Partial<IntakeField>) {
    editor?.set(fields.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  }
  function move(i: number, j: number) {
    if (j < 0 || j >= active.length) return;
    const next = [...fields];
    const from = next.indexOf(active[i]),
      to = next.indexOf(active[j]);
    [next[from], next[to]] = [next[to], next[from]];
    editor?.set(next);
  }
  return (
    <>
      {active.map((field, i) => {
        const { key } = field;
        const name = fieldName(field, ru);
        const control = (
          <input
            id={"intake-" + key}
            aria-label={name || (ru ? "Новое поле" : "New field")}
            name={key}
            value={values[key] || ""}
            maxLength={2000}
            readOnly={!!editor}
            tabIndex={editor ? -1 : undefined}
            onChange={(e) => edit(key, e.target.value)}
          />
        );
        if (!editor)
          return (
            <Field key={key} label={name}>
              {control}
            </Field>
          );
        const renamingNow = renaming === key;
        return (
          <div className="cv-config-field" key={key}>
            <div className="cv-config-label">
              {renamingNow ? (
                <input
                  autoFocus
                  aria-label={ru ? "Название поля" : "Field name"}
                  placeholder={ru ? "Название поля" : "Field name"}
                  maxLength={80}
                  value={field.label}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => change(key, { label: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      rename("");
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      rename("");
                    }
                  }}
                />
              ) : (
                <label htmlFor={"intake-" + key}>
                  {name || (ru ? "Введите название" : "Enter a name")}
                </label>
              )}
              <div className="cv-config-actions">
                <Button
                  variant="ghost"
                  disabled={!i}
                  aria-label={(ru ? "Поднять " : "Move up ") + name}
                  onClick={() => move(i, i - 1)}
                >
                  <ArrowUp size={16} />
                </Button>
                <Button
                  variant="ghost"
                  disabled={i === active.length - 1}
                  aria-label={(ru ? "Опустить " : "Move down ") + name}
                  onClick={() => move(i, i + 1)}
                >
                  <ArrowDown size={16} />
                </Button>
                <Button
                  variant="ghost"
                  aria-label={
                    renamingNow
                      ? ru
                        ? "Готово"
                        : "Done"
                      : (ru ? "Переименовать " : "Rename ") + name
                  }
                  onClick={() => rename(renamingNow ? "" : key)}
                >
                  {renamingNow ? <Check size={16} /> : <Pencil size={16} />}
                </Button>
                <Button
                  variant="ghost"
                  aria-label={(ru ? "Скрыть " : "Hide ") + name}
                  onClick={() => {
                    const existing = editor.current.find((f) => f.key === key);
                    if (existing)
                      change(key, { label: existing.label, hidden: true });
                    else editor.set(fields.filter((f) => f.key !== key));
                  }}
                >
                  <X size={17} />
                </Button>
              </div>
            </div>
            {control}
          </div>
        );
      })}
      {editor && (
        <div className="span-all cv-config-more">
          <Button
            disabled={active.length >= 30 || fields.length >= 80}
            onClick={() => {
              const key = "field_" + crypto.randomUUID().replaceAll("-", "");
              editor.set([...fields, { key, label: "" }]);
              rename(key);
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
                    {fieldName(f, ru)}
                  </Button>
                ))}
            </details>
          )}
        </div>
      )}
    </>
  );
}
export function AttachmentPicker({
  accept,
  file,
  disabled,
  onChange,
}: {
  accept: string;
  file?: File;
  disabled?: boolean;
  onChange: (f?: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const ru = useI18n().language === "ru";
  return (
    <div className="cv-picker">
      <input
        type="file"
        hidden
        ref={input}
        disabled={disabled}
        accept={accept}
        onChange={(e) => {
          const next = e.target.files?.[0];
          if (next) onChange(next);
          e.target.value = "";
        }}
      />
      <Button disabled={disabled} onClick={() => input.current?.click()}>
        <Paperclip size={16} />
        {file
          ? ru
            ? "Заменить файл"
            : "Replace file"
          : ru
            ? "Выбрать файл"
            : "Choose file"}
      </Button>
      {file && (
        <>
          <span>{file.name}</span>
          <Button
            variant="ghost"
            disabled={disabled}
            aria-label={ru ? "Убрать файл" : "Remove file"}
            onClick={() => onChange()}
          >
            <X size={17} />
          </Button>
        </>
      )}
    </div>
  );
}
