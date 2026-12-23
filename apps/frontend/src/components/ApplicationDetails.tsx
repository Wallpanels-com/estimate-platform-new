import { ChevronDown } from "lucide-react";
import { ProfileText } from "./ProfileText";
import { WorkHistory } from "./WorkHistory";
import { fieldName, standardFields, type IntakeField } from "./IntakeControls";
import { useI18n } from "../lib/i18n";

export function ApplicationDetails({
  values,
  fields = standardFields,
}: {
  values: Record<string, string>;
  fields?: IntakeField[];
}) {
  const ru = useI18n().language === "ru";
  const entries = fields.filter((f) => !f.hidden && values[f.key]?.trim());
  if (!values.experience?.trim() && !entries.length) return null;
  return (
    <section className="cv-info">
      <h3>{ru ? "Опыт и навыки" : "Experience and skills"}</h3>
      {values.experience?.trim() && <WorkHistory value={values.experience} />}
      {entries.map((f) => (
        <div key={f.key} className="cv-answer">
          <h4>{fieldName(f, ru)}</h4>
          <ProfileText value={values[f.key]} />
        </div>
      ))}
    </section>
  );
}

function Education({ lines }: { lines: string[] }) {
  const groups = [];
  for (let i = 0; i < lines.length;) {
    const university = /(?:з|с|from) \d{4} (?:по|до|to) /i.test(
      lines[i + 2] || "",
    );
    const course =
      /^(?:\d{4}(?:\D|$)|\d+(?:[.,]\d+)?\s*(?:місяц|месяц|month))/i.test(
        lines[i + 1] || "",
      );
    const count = university ? 3 : course ? 2 : 1;
    const end = i + count;
    groups.push(
      <div key={i}>
        <ProfileText
          value={lines.slice(i, count === 1 ? end : end - 1).join("\n")}
        />
        {count > 1 && <span>{lines[end - 1]}</span>}
      </div>,
    );
    i = end;
  }
  return <div className="cv-study">{groups}</div>;
}

export function ApplicationAnswer({
  question,
  label,
  value,
}: {
  question: string;
  label: string;
  value: string;
}) {
  const lines = value.split(/\r?\n/).filter((s) => s.trim());
  const content =
    question === "Образование и курсы" && lines.length > 1 ? (
      <Education lines={lines} />
    ) : (
      <ProfileText value={value} />
    );
  if (value.length > 320 || lines.length > 4) {
    return (
      <details className="cv-answer cv-long">
        <summary>
          <span>{label}</span>
          <ChevronDown size={17} />
        </summary>
        {content}
      </details>
    );
  }
  return (
    <div className="cv-answer">
      <h4>{label}</h4>
      {content}
    </div>
  );
}
