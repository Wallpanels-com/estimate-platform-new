import { Check, Circle } from "lucide-react";
import { type EmployeeState } from "../lib/employeePilot";
import { previewDate } from "../lib/hrPreview";

export function HRProgress({
  pilot,
  name,
  documents = false,
}: {
  pilot: EmployeeState;
  name: string;
  documents?: boolean;
}) {
  const items = documents
    ? pilot.documents.map((item) => ({
        title: item.title,
        date: item.acknowledged_at,
      }))
    : pilot.tasks
        .filter((t) => t.category === "onboarding")
        .map((item) => ({ title: item.title, date: item.completed_at }));
  const done = items.filter((item) => item.date).length;
  return (
    <section className="hs-progress">
      <header>
        <h2>
          {documents ? "Ознакомление с памятками" : "Знакомство с кабинетом"}
        </h2>
        <span>{pilot.profile.display_name.trim() || name}</span>
        <strong>
          {done} из {items.length}
        </strong>
      </header>
      {items.map((item) => (
        <div key={item.title}>
          {item.date ? (
            <Check size={16} aria-hidden />
          ) : (
            <Circle size={14} aria-hidden />
          )}
          <span>{item.title}</span>
          <span>
            {item.date
              ? (documents ? "Прочитано" : "Выполнено") +
                " · " +
                previewDate(item.date)
              : documents
                ? "Не прочитано"
                : "В работе"}
          </span>
        </div>
      ))}
    </section>
  );
}
