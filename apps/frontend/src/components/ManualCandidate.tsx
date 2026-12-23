import { useState, type FormEvent } from "react";
import {
  SourceButtons,
  StatusPicker,
  ExperienceFields,
} from "./IntakeControls";
import { useHRStatuses } from "../lib/hrStatuses";
import { parseIntake, intakeNotes } from "../lib/candidateIntake";
import { request, post, errorMessage } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { Button, Field, Modal, ErrorNotice } from "./ui";

import { Pencil, Upload } from "lucide-react";
import WorkImport from "./WorkImport";
import {
  EditIntake,
  standardFields,
  splitDetails,
  type IntakeField,
} from "./IntakeControls";
import type { Candidate } from "../pages/HR";
export default function ManualCandidate({
  vacancyId,
  vacancyName,
  initialFields,
  refresh,
  close,
  saved,
  onManage,
}: {
  vacancyId: string;
  vacancyName: string;
  initialFields?: IntakeField[];
  refresh: () => void;
  close: () => void;
  saved: (c: Candidate) => void;
  onManage: () => void;
}) {
  const { t, language } = useI18n();
  const ru = language === "ru";
  const [channel, setChannel] = useState("manual");
  const [extra, setExtra] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File>();
  const [created, setCreated] = useState<Candidate>();
  const [fields, configure] = useState(initialFields ?? standardFields);
  const [mode, view] = useState<"manual" | "edit" | "work">("manual");
  const parsed = parseIntake(text);
  const values = { ...parsed, ...edits };
  const [notes, setNotes] = useState<string | null>(null);
  const edit = (key: string, value: string) =>
    setEdits((old) => ({ ...old, [key]: value }));

  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [selectedStatus, setStatus] = useState("");
  const { data: statuses = [] } = useHRStatuses();
  const statusText = text
    .match(/^(?:статус|status)\s*[:—-]\s*([^\n;|]+)/im)?.[1]
    ?.trim()
    .toLowerCase();
  const status =
    selectedStatus ||
    statuses.find(
      (s) =>
        s.key !== "archived" &&
        [s.name_ru.toLowerCase(), s.name_en.toLowerCase()].includes(
          statusText || "",
        ),
    )?.key ||
    "new";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      const body = splitDetails(
        Object.fromEntries(data.entries()) as Record<string, string>,
        fields,
      );
      if (file && (!file.size || file.size > 20 * 1024 * 1024))
        throw Error(t("Maximum file size is 20 MB."));
      const candidate =
        created ||
        (await post<Candidate>(`/hr/vacancies/${vacancyId}/candidates`, {
          ...body,
          status,
          channel,
          extra_statuses: extra,
          original: text,
        }));
      if (file) {
        setCreated(candidate);
        const upload = new FormData();
        upload.append("file", file);
        const uploaded = await request<{ profile?: Candidate }>(
          "/hr/candidates/" + candidate.id + "/files?resume=true",
          {
            method: "POST",
            body: upload,
          },
        );
        if (uploaded?.profile) {
          saved(uploaded.profile);
          return;
        }
      }
      saved(candidate);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={
        mode === "manual"
          ? "Add candidate"
          : mode === "work"
            ? ru
              ? "Импорт Work.ua"
              : "Work.ua import"
            : ru
              ? "Настроить поля"
              : "Edit fields"
      }
      wide
      className="hr-create-candidate"
      onClose={() => {
        if (!busy) {
          if (mode === "work") refresh();
          created ? saved(created) : close();
        }
      }}
    >
      {mode === "work" && (
        <WorkImport
          id={vacancyId}
          name={vacancyName}
          back={() => view("manual")}
          done={() => {
            refresh();
            close();
          }}
          block={setBusy}
        />
      )}
      {mode === "edit" && (
        <EditIntake
          id={vacancyId}
          name={vacancyName}
          current={fields}
          save={(f) => {
            configure(f);
            refresh();
            view("manual");
          }}
          cancel={() => view("manual")}
          block={setBusy}
        />
      )}
      <form
        onSubmit={submit}
        style={mode === "manual" ? undefined : { display: "none" }}
      >
        <div className="modal-body">
          <fieldset disabled={busy || !!created} className="hr-form-fieldset">
            <div className="form-grid">
              <div className="wp-intake-tools span-all">
                <strong>{vacancyName}</strong>
                <Button onClick={() => view("work")}>
                  <Upload size={15} />
                  {ru ? "Импорт Work.ua" : "Import Work.ua"}
                </Button>
                <Button onClick={() => view("edit")}>
                  <Pencil size={15} />
                  {ru ? "Настроить поля" : "Edit fields"}
                </Button>
              </div>
              <SourceButtons value={channel} change={setChannel} />
              <Field
                label={
                  ru ? "Текст анкеты или резюме" : "Application or CV text"
                }
                className="span-all"
              >
                <textarea
                  rows={5}
                  value={text}
                  maxLength={30000}
                  placeholder={
                    ru
                      ? "Вставьте текст целиком. Проверьте заполненные поля ниже."
                      : "Paste the full profile to fill the fields below."
                  }
                  onChange={(e) => setText(e.target.value)}
                />
              </Field>
              {(["name", "email", "phone", "telegram_username"] as const).map(
                (key, i) => (
                  <Field
                    key={key}
                    label={
                      ["Candidate name", "Email", "Phone", "Telegram username"][
                        i
                      ]
                    }
                  >
                    <input
                      name={key}
                      type={key === "email" ? "email" : "text"}
                      required={i === 0}
                      value={values[key]}
                      maxLength={[240, 320, 100, 200][i]}
                      onChange={(e) => edit(key, e.target.value)}
                    />
                  </Field>
                ),
              )}
              <Field label="Candidate status">
                <StatusPicker
                  values={[status, ...extra.filter((k) => k !== status)]}
                  change={([first, ...rest]) => {
                    setStatus(first);
                    setExtra(rest);
                  }}
                  onManage={onManage}
                />
              </Field>
              <ExperienceFields
                fields={fields.filter((f) => !f.hidden)}
                values={values}
                edit={edit}
              />
              <Field label="HR notes" className="span-all">
                <textarea
                  name="notes"
                  rows={3}
                  maxLength={20000}
                  value={notes ?? intakeNotes(text, parsed)}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </Field>
            </div>
          </fieldset>
          <Field
            label={
              ru
                ? "Резюме · PDF, DOCX, TXT до 20 МБ"
                : "Resume · PDF, DOCX, TXT up to 20 MB"
            }
          >
            <input
              type="file"
              disabled={busy}
              accept=".pdf,.docx,.txt"
              onChange={(e) => setFile(e.target.files?.[0])}
            />
          </Field>
          {created && error && (
            <p>
              {ru
                ? "Кандидат сохранён. Повторите загрузку или откройте карточку."
                : "Saved. Retry the upload or open the profile."}
            </p>
          )}
          {error && <ErrorNotice>{t(error)}</ErrorNotice>}
        </div>
        <footer className="modal-footer">
          <Button
            disabled={busy}
            onClick={() => (created ? saved(created) : close())}
          >
            {created ? (ru ? "Открыть карточку" : "Open profile") : t("Cancel")}
          </Button>
          <Button type="submit" variant="primary" busy={busy}>
            {created
              ? ru
                ? "Повторить загрузку"
                : "Retry upload"
              : t("Add candidate")}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
