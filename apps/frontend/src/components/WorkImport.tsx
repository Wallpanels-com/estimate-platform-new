import { AttachmentPicker } from "./IntakeControls";
import { useState } from "react";
import { ArrowLeft, FileCheck2 } from "lucide-react";
import { Button, ErrorNotice, Field } from "./ui";
import { request, errorMessage } from "../lib/api";
import { useI18n } from "../lib/i18n";

type Preview = {
  job: string;
  token: string;
  vacancy: string;
  items: {
    response: string;
    name: string;
    file: string;
    size: number;
    status: "new" | "added" | "conflict" | "imported";
  }[];
};
export default function WorkImport({
  id,
  provider,
  name,
  back,
  done,
  block,
}: {
  id: string;
  provider: "work" | "djinni";
  name: string;
  back: () => void;
  done: () => void;
  block: (busy: boolean) => void;
}) {
  const site = provider === "work" ? "Work.ua" : "Djinni";
  const ru = useI18n().language === "ru";
  const [file, select] = useState<File>(),
    [data, show] = useState<Preview>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const count = data?.items.filter((r) => r.status === "new").length || 0;
  const added = data?.items.filter((r) => r.status === "added").length || 0;
  const labels = ru
    ? {
        new: "Новый",
        added: "Добавлен",
        conflict: "Пропуск из-за совпадения контактов",
        imported: "Уже загружен",
      }
    : {
        new: "New",
        added: "Added",
        conflict: "Skipped matching contact",
        imported: "Already imported",
      };
  async function send(f: File, confirm = "") {
    fail("");
    wait(true);
    block(true);
    try {
      if (f.size > 40 * 1024 ** 2)
        throw Error(
          ru ? "Выберите архив до 40 МБ." : "Choose a file up to 40 MB.",
        );
      const body = new FormData();
      body.append("file", f);
      const result = await request<Preview>(
        "/hr/vacancies/" +
          id +
          "/work-import?provider=" +
          provider +
          (confirm ? "&confirm=" + confirm : ""),
        { method: "POST", body },
        120000,
      );
      show(result);
    } catch (e) {
      fail(errorMessage(e));
      show(undefined);
    } finally {
      wait(false);
      block(false);
    }
  }
  return (
    <>
      <div className="modal-body wp-intake">
        <h3>
          {site} — {name}
        </h3>
        {!added && (
          <Field
            label={
              ru
                ? "Пакет откликов с резюме (ZIP до 40 МБ)"
                : "Applications with resumes (ZIP up to 40 MB)"
            }
          >
            <AttachmentPicker
              accept=".zip"
              file={file}
              disabled={busy}
              onChange={(f) => {
                select(f);
                show(undefined);
                if (f) void send(f);
              }}
            />
          </Field>
        )}

        {data && (
          <>
            <p>
              {site} № {data.job} → {data.vacancy}
            </p>
            {data.items.map((row) => (
              <div className="wp-import-row" key={row.response + row.file}>
                <div>
                  <strong>{row.name}</strong>
                  <small>
                    {row.file} ({Math.ceil(row.size / 1024)} KB)
                  </small>
                </div>
                <span>{labels[row.status]}</span>
              </div>
            ))}
            {!!added && (
              <p role="status">
                <FileCheck2 size={16} />{" "}
                {ru
                  ? "Добавлено с проверенными резюме"
                  : "Added with verified resumes"}{" "}
                ({added})
              </p>
            )}
          </>
        )}
        {error && <ErrorNotice>{error}</ErrorNotice>}
      </div>
      <footer className="modal-footer">
        {added ? (
          <Button variant="primary" onClick={done}>
            {ru ? "К кандидатам" : "View candidates"}
          </Button>
        ) : (
          <>
            <Button disabled={busy} onClick={back}>
              <ArrowLeft size={16} />
              {ru ? "Назад" : "Back"}
            </Button>
            <Button
              busy={busy}
              variant="primary"
              disabled={!count}
              onClick={() => file && data && send(file, data.token)}
            >
              {ru ? "Добавить в" : "Import into"} {name} ({count})
            </Button>
          </>
        )}
      </footer>
    </>
  );
}
