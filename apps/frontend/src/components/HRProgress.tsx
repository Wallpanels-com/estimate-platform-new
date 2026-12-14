import { Check, ChevronDown, Circle } from "lucide-react";
import type { ReactNode } from "react";
import type { EmployeeState } from "../lib/employeePilot";
import { previewDate } from "../lib/hrPreview";
import PilotAvatar from "./PilotAvatar";
import "./hr-progress.css";

type Person = {
  id: string;
  name: string;
  avatar: ReactNode;
  items: { id: string; title: string; date?: string | null; done: boolean }[];
};

// Each row owns its disclosure. State is keyed by person, including after a reorder.
export function ProgressList({
  people,
  documents = false,
}: {
  people: Person[];
  documents?: boolean;
}) {
  const heading = documents ? "Ознакомление с памятками" : "Первые шаги";
  return (
    <section className="hs-progress" aria-label={heading}>
      {documents && <h2>{heading}</h2>}
      {people.map((person) => {
        const { items } = person;
        const done = items.filter((item) => item.done).length;
        const total = items.length;
        const complete = done === total && total > 0;
        return (
          <details
            key={person.id}
            className="hs-person"
            open={people.length === 1 || undefined}
          >
            <summary>
              <span className="hs-person-title">
                {person.avatar}
                <strong>{person.name}</strong>
              </span>
              <span className="hs-progress-meter">
                <progress
                  aria-label={heading + " · " + person.name}
                  max={total || 1}
                  value={done}
                />
                {done} из {total}
              </span>
              <span className="hs-progress-state" data-complete={complete}>
                {complete
                  ? documents
                    ? "Прочитано"
                    : "Завершено"
                  : done
                    ? "В процессе"
                    : "Не начато"}
              </span>
              <ChevronDown size={17} aria-hidden />
            </summary>
            <ul>
              {items.map((item) => (
                <li key={item.id} data-done={item.done}>
                  {item.done ? (
                    <span className="hs-complete-icon">
                      <Check size={14} aria-hidden />
                    </span>
                  ) : (
                    <Circle size={19} aria-hidden />
                  )}
                  <span>{item.title}</span>
                  <span>
                    {item.done ? (
                      item.date ? (
                        <time dateTime={item.date}>
                          {previewDate(item.date, true)}
                        </time>
                      ) : (
                        "Выполнено"
                      )
                    ) : documents ? (
                      "Не прочитано"
                    ) : (
                      "Ожидается"
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </section>
  );
}

export function HRProgress({
  pilot,
  name,
  team,
  documents = false,
}: {
  pilot?: EmployeeState;
  name?: string;
  team?: import("../lib/useHRTeam").TeamState;
  documents?: boolean;
}) {
  const people =
    team?.people ??
    (pilot
      ? [
          {
            id: "owner",
            name: pilot.profile.display_name.trim() || name || "Сотрудник",
            documents: pilot.documents,
            steps: pilot.tasks.filter((t) => t.category === "onboarding"),
          },
        ]
      : []);
  const visible = people
    .map((person) => ({
      id: person.id,
      name: person.name,
      avatar: <PilotAvatar person={person} size={38} />,
      items: documents
        ? (person.documents || []).map((d) => ({
            id: d.id,
            title: d.title,
            done: !!d.acknowledged_at,
            date: d.acknowledged_at,
          }))
        : (person.steps || []).map((t) => ({
            id: t.id,
            title: t.title,
            date: t.completed_at,
            done: t.completed,
          })),
    }))
    .filter((p) => p.items.length);
  return visible.length ? (
    <ProgressList documents={documents} people={visible} />
  ) : documents ? null : (
    <p>Пока нет сотрудников на адаптации</p>
  );
}
