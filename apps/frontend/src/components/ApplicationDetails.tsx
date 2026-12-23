import { useState } from "react";
import { Check, Pencil } from "lucide-react";
import { ProfileText } from "./ProfileText";
import { fieldName, standardFields, type IntakeField } from "./IntakeControls";
import { useI18n } from "../lib/i18n";
import { Button } from "./ui";

function Detail({
  label,
  value,
  onChange,
  name,
  hidden,
  ru,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  name: string;
  hidden?: boolean;
  ru: boolean;
}) {
  const [editing, show] = useState(false);
  const action = editing
    ? ru
      ? "Готово"
      : "Done"
    : (ru ? "Изменить " : "Edit ") + label;
  return (
    <div className="cv-answer">
      <div className="cv-detail-bar">
        <h4>{label}</h4>
        {!hidden && (
          <Button
            variant="ghost"
            aria-label={action}
            title={action}
            onClick={() => show(!editing)}
          >
            {editing ? <Check size={17} /> : <Pencil size={15} />}
          </Button>
        )}
      </div>
      {editing ? (
        <textarea
          autoFocus
          aria-label={label}
          name={name}
          value={value}
          rows={Math.min(18, Math.max(3, value.split("\n").length + 1))}
          maxLength={name === "experience" ? 10000 : 2000}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : value ? (
        <ProfileText value={value} />
      ) : (
        <button type="button" className="cv-fill" onClick={() => show(true)}>
          {ru ? "Заполнить" : "Add details"}
        </button>
      )}
    </div>
  );
}
export function ApplicationDetails({
  values,
  fields = standardFields,
  edit,
}: {
  values: Record<string, string>;
  fields?: IntakeField[];
  edit: (k: string, v: string) => void;
}) {
  const ru = useI18n().language === "ru";
  const [populated] = useState(
    () => new Set(Object.keys(values).filter((k) => values[k])),
  );
  const entries: IntakeField[] = [
    { key: "experience", label: ru ? "Опыт работы" : "Experience" },
    ...fields,
  ];
  return (
    <section className="cv-info">
      <h3>{ru ? "Опыт и навыки" : "Experience and skills"}</h3>
      {entries
        .filter((f) => !f.hidden && populated.has(f.key))
        .map((f) => (
          <Detail
            key={f.key}
            name={f.key}
            label={fieldName(f, ru)}
            ru={ru}
            hidden={f.hidden}
            value={values[f.key] || ""}
            onChange={(v) => edit(f.key, v)}
          />
        ))}
      {entries.some((f) => !f.hidden && !populated.has(f.key)) && (
        <details className="cv-unfilled">
          <summary>{ru ? "Незаполненные поля" : "Empty fields"}</summary>
          {entries
            .filter((f) => !f.hidden && !populated.has(f.key))
            .map((f) => (
              <Detail
                key={f.key}
                name={f.key}
                label={fieldName(f, ru)}
                ru={ru}
                value={values[f.key] || ""}
                onChange={(v) => edit(f.key, v)}
              />
            ))}
        </details>
      )}
    </section>
  );
}
