import { useStudio } from "../components/studioContext";
import { UserPlusIcon, FileXlsIcon } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { Button, Field } from "./ui";
import Select from "./Select";
import { errorMessage, post } from "../lib/api";
import { useI18n } from "../lib/i18n";

export type SheetConfig = { url: string; mapping: Record<string, string> };
export type SourceChoice = {
  mode: "manual" | "excel" | "google";
  sheet?: SheetConfig | null;
  pending?: boolean;
};
type Preview = SheetConfig & {
  tabs: { title: string; url: string }[];
  columns: string[];
  count: number;
};
export function readySource(source: SourceChoice) {
  if (source.mode !== "google" || source.sheet === undefined) return true;
  if (!source.sheet) return false;
  const m = source.sheet.mapping,
    used = Object.values(m).filter(Boolean);
  return !!(
    m.name &&
    (m.email || m.phone || m.telegram) &&
    used.length === new Set(used).size
  );
}

export default function VacancySource({
  initial,
  value,
  change,
  busy,
}: {
  initial?: SheetConfig | null;
  value: SourceChoice;
  change: (s: SourceChoice) => void;
  busy: boolean;
}) {
  const studio = useStudio();
  const { language } = useI18n(),
    ru = language === "ru";
  const [link, setLink] = useState(initial?.url || "");
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");
  const seq = useRef(0);
  const fields = [
    ["name", ru ? "Имя" : "Name"],
    ["last_name", ru ? "Фамилия" : "Last name"],
    ["phone", ru ? "Телефон" : "Phone"],
    ["email", "Email"],
    ["telegram", "Telegram"],
  ];
  const choices = [
    ["manual", ru ? "Вручную" : "Manual"],
    ["google", "Google Sheets"],
    ["excel", "Excel"],
  ] as const;
  function setMode(mode: SourceChoice["mode"]) {
    seq.current++;
    setError("");
    setPreview(undefined);
    setLink(initial?.url || "");
    change({ mode, sheet: mode === "google" && initial ? undefined : null });
  }
  async function check(url: string) {
    const n = ++seq.current;
    setError("");
    setPreview(undefined);
    setLink(url);
    change({ mode: "google", sheet: null, pending: true });
    try {
      const next = await post<Preview>("/hr/recruitment/preview", {
        url: url.trim(),
      });
      if (n !== seq.current) return;
      setPreview(next);
      setLink(next.url);
      change({
        mode: "google",
        sheet: {
          url: next.url,
          mapping:
            initial?.url === next.url && Object.keys(initial.mapping).length
              ? initial.mapping
              : next.mapping,
        },
      });
    } catch (e) {
      if (n !== seq.current) return;
      change({ mode: "google", sheet: null });
      setError(errorMessage(e));
    }
  }
  return (
    <div className="rc-source span-all">
      <div
        className="roster-office"
        role="group"
        aria-label={ru ? "Источник кандидатов" : "Candidate source"}
      >
        {choices
          .filter(([key]) => !initial || key !== "excel")
          .map(([key, label]) => (
            <button
              key={key}
              disabled={busy}
              type="button"
              aria-pressed={value.mode === key}
              onClick={() => {
                if (key !== value.mode) setMode(key);
              }}
            >
              {label}
            </button>
          ))}
      </div>
      {value.mode === "google" && (
        <>
          <div className="rc-connect">
            <Field label={ru ? "Ссылка на Google Sheets" : "Google Sheets URL"}>
              <input
                required
                type="url"
                maxLength={1024}
                value={link}
                placeholder="https://docs.google.com/spreadsheets/…"
                disabled={busy}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void check(link);
                  }
                }}
                onChange={(e) => {
                  seq.current++;
                  setError("");
                  setPreview(undefined);
                  setLink(e.target.value);
                  change({ mode: "google", sheet: null });
                }}
              />
            </Field>
            <Button
              disabled={busy || !link.trim()}
              busy={value.pending}
              onClick={() => void check(link)}
            >
              {ru ? "Проверить" : "Check"}
            </Button>
          </div>
          {error && (
            <span className="error-message" role="alert">
              {error}
            </span>
          )}
          {preview && value.sheet && (
            <>
              <Field
                label={
                  (ru ? "Лист · строк с данными " : "Worksheet · rows ") +
                  preview.count
                }
              >
                <Select
                  value={preview.url}
                  disabled={busy}
                  onChange={(e) => void check(e.target.value)}
                >
                  {preview.tabs.map((tab) => (
                    <option key={tab.url} value={tab.url}>
                      {tab.title}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="rc-fields">
                {fields.map(([key, label]) => (
                  <Field label={label} key={key}>
                    <Select
                      disabled={busy}
                      value={value.sheet?.mapping[key] || ""}
                      aria-label={label}
                      onChange={(e) =>
                        change({
                          mode: "google",
                          sheet: {
                            url: preview.url,
                            mapping: {
                              ...value.sheet!.mapping,
                              [key]: e.target.value,
                            },
                          },
                        })
                      }
                    >
                      <option value="">—</option>
                      {preview.columns.map((k) => (
                        <option key={k} value={k}>
                          {k.replaceAll("_", " ")}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ))}
              </div>
              {!readySource(value) && (
                <span role="alert">
                  {ru
                    ? "Укажите имя и хотя бы один контакт. Для каждого поля выберите отдельный столбец."
                    : "Choose a name and at least one contact. Use a different column for each field."}
                </span>
              )}
            </>
          )}
          <span>
            {ru
              ? "При подключении загрузятся текущие и новые отклики. Таблица останется без изменений."
              : "Existing and new responses will be imported. The sheet remains read-only."}
          </span>
        </>
      )}
      {studio ? (
        <>
          {" "}
          {value.mode === "manual" && (
            <div className="studio-source-info">
              <UserPlusIcon size={32} weight="duotone" aria-hidden />
              <div>
                <strong>
                  {ru ? "Добавление вручную" : "Add candidates manually"}
                </strong>
                <p>
                  {ru
                    ? "Выберите вакансию и нажмите «Добавить кандидата». Заполните имя и контакты в анкете."
                    : "Choose the vacancy and click Add candidate. Enter their name and contact details."}
                </p>
                {initial && (
                  <p>
                    {ru
                      ? "Синхронизация с Google Sheets остановится. Все кандидаты останутся в вакансии."
                      : "Google Sheets sync will stop. Existing candidates will remain."}
                  </p>
                )}
              </div>
            </div>
          )}
          {value.mode === "excel" && (
            <div className="studio-source-info">
              <FileXlsIcon size={32} weight="duotone" aria-hidden />
              <div>
                <strong>{ru ? "Импорт из Excel" : "Import from Excel"}</strong>
                <p>
                  {ru
                    ? "На следующем шаге выберите файл .xlsx и проверьте соответствие столбцов полям анкеты."
                    : "Next, select an .xlsx file and match the columns to the candidate fields."}
                </p>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {" "}
          {initial && value.mode === "manual" && (
            <span>
              {ru
                ? "Обновление остановится. Кандидаты останутся в вакансии."
                : "Sync will stop. Existing candidates will remain."}
            </span>
          )}
          {value.mode === "excel" && (
            <span>
              {ru
                ? "На следующем шаге выберите файл .xlsx и проверьте столбцы."
                : "Next, choose an .xlsx file and review the columns."}
            </span>
          )}
        </>
      )}
    </div>
  );
}
