import { useRef, useState } from "react";
import { useQuery, useQueryClient, useIsFetching } from "@tanstack/react-query";
import { Paperclip, Download, FileUp, RefreshCw } from "lucide-react";
import type { Candidate } from "../pages/HR";
import type { ReviewResult } from "../lib/hrReview";
import { patch, request, download, errorMessage } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { Button, ErrorNotice, useNotice } from "./ui";
type Attachment = { id: string; name: string; size: number; resume?: boolean };
export default function CandidateFiles({
  id,
  reviewMode = false,
  active = true,
  reviewed,
  indexed,
}: {
  reviewMode?: boolean;
  active?: boolean;
  id: string;
  indexed: (candidate: Candidate) => void;
  reviewed: () => void;
}) {
  const { t, language } = useI18n(),
    client = useQueryClient(),
    notice = useNotice(),
    input = useRef<HTMLInputElement>(null);
  const ru = language === "ru";
  const cvInput = useRef<HTMLInputElement>(null);
  const aiKey = ["hr-ai", id];
  const fetching = useIsFetching({ queryKey: aiKey }) > 0;
  const [reviewing, analyze] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const files = useQuery({
    queryKey: ["hr-files", id],
    enabled: active,
    queryFn: () => request<Attachment[]>(`/hr/candidates/${id}/files`),
  });
  const disabled = !!reviewing || busy || fetching;

  async function review(source?: Attachment | File) {
    if (disabled) return;
    analyze(
      source ? (source instanceof File ? "upload" : source.id) : "refresh",
    );
    setError("");
    let uploaded = false;
    try {
      let selected: Attachment | undefined;
      if (source instanceof File) {
        if (
          !/\.(pdf|docx|txt)$/i.test(source.name) ||
          !source.size ||
          source.size > 20 * 1024 * 1024
        )
          throw Error(
            ru
              ? "Выберите непустой PDF, DOCX или TXT до 20 МБ."
              : "Choose a nonempty PDF, DOCX or TXT up to 20 MB.",
          );
        const form = new FormData();
        form.append("file", source);
        // An unreadable upload must not displace the previously reviewed CV.
        selected = await request<Attachment>(
          `/hr/candidates/${id}/files`,
          { method: "POST", body: form },
          60000,
        );
        uploaded = true;
      } else selected = source;
      if (
        selected &&
        client.getQueryData<ReviewResult>(aiKey)?.enabled === false
      ) {
        const person = await patch<Candidate>(
          `/hr/candidates/${id}/resume/${selected.id}`,
          {},
        );
        if (input.current?.closest("dialog[open]")) indexed(person);
        notice(
          ru
            ? "Резюме сохранено. ИИ не подключён."
            : "CV saved. AI is not connected.",
        );
        return;
      }
      const result = await request<ReviewResult>(
        "/hr/candidates/" + id + "/ai",
        {
          method: "POST",
          body: JSON.stringify(
            selected ? { resume_id: selected.id } : { refresh: true },
          ),
        },
        45000,
      );
      await client.cancelQueries({ queryKey: aiKey });
      client.setQueryData(aiKey, result);
      if (input.current?.closest("dialog[open]")) {
        reviewed();
        notice(ru ? "Разбор обновлён" : "Review updated");
      }
    } catch (e) {
      const reason = t(errorMessage(e));
      setError(
        uploaded
          ? ru
            ? "Файл сохранён. " +
              reason +
              " Можно повторить разбор из списка файлов."
            : "File saved. " + reason + " You can retry from the file list."
          : reason,
      );
    } finally {
      if (cvInput.current) cvInput.current.value = "";
      await client.invalidateQueries({ queryKey: ["hr-files", id] });
      analyze("");
    }
  }
  async function upload(selected: FileList | null) {
    if (!selected?.length) return;
    setBusy(true);
    setError("");
    try {
      for (const file of Array.from(selected)) {
        if (file.size > 20 * 1024 * 1024)
          throw Error(t("Maximum file size is 20 MB."));
        const form = new FormData();
        form.append("file", file);
        await request(`/hr/candidates/${id}/files`, {
          method: "POST",
          body: form,
        });
      }

      notice(t("Files saved"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);

      if (input.current) input.current.value = "";
      await client.invalidateQueries({ queryKey: ["hr-files", id] });
    }
  }
  return (
    <section
      className={
        reviewMode ? "hr-candidate-files cv-review" : "hr-candidate-files"
      }
      aria-busy={!!reviewing || busy}
    >
      {reviewMode && (
        <div className="cv-controls">
          <div>
            <strong>{ru ? "Резюме" : "CV"}</strong>
            <small>
              {reviewing
                ? ru
                  ? "Обновляем разбор…"
                  : "Updating review…"
                : ru
                  ? "PDF с текстом, DOCX или TXT до 20 МБ"
                  : "Text PDF, DOCX or TXT up to 20 MB"}
            </small>
          </div>
          <input
            type="file"
            accept=".pdf,.docx,.txt"
            hidden
            ref={cvInput}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void review(file);
            }}
          />
          {client.getQueryData<ReviewResult>(aiKey)?.review && (
            <Button
              disabled={disabled}
              busy={reviewing === "refresh"}
              onClick={() => void review()}
            >
              <RefreshCw size={15} />
              {ru ? "Обновить разбор" : "Refresh review"}
            </Button>
          )}
          <Button
            variant="primary"
            disabled={disabled}
            busy={reviewing === "upload"}
            onClick={() => cvInput.current?.click()}
          >
            <FileUp size={16} />
            {ru ? "Загрузить и разобрать" : "Upload and review"}
          </Button>
        </div>
      )}
      <div hidden={reviewMode}>
        <div className="hr-section-heading">
          <h3>{t("Files")}</h3>
          <Button
            disabled={disabled}
            busy={busy}
            onClick={() => input.current?.click()}
          >
            <Paperclip size={16} />
            {language === "ru" ? "Добавить файл" : "Add file"}
          </Button>
          <input
            hidden
            type="file"
            multiple
            ref={input}
            onChange={(e) => void upload(e.target.files)}
          />
        </div>
      </div>
      {error && <ErrorNotice>{t(error)}</ErrorNotice>}
      {files.isError && (
        <ErrorNotice retry={() => void files.refetch()}>
          {t(errorMessage(files.error))}
        </ErrorNotice>
      )}
      <div className="hr-file-list">
        {files.data
          ?.filter((f) => !reviewMode || /\.(pdf|docx|txt)$/i.test(f.name))
          .map((f) => (
            <div key={f.id}>
              <span>
                {f.resume
                  ? reviewMode
                    ? ru
                      ? "В разборе · "
                      : "In review · "
                    : "CV · "
                  : ""}
                {f.name}
                <small>{Math.ceil(f.size / 1024)} KB</small>
              </span>
              {(!reviewMode || !f.resume) &&
                /\.(pdf|docx|txt)$/i.test(f.name) && (
                  <Button
                    disabled={disabled}
                    busy={reviewing === f.id}
                    onClick={() => void review(f)}
                  >
                    {language === "ru"
                      ? "Разобрать резюме с ИИ"
                      : "Review CV with AI"}
                  </Button>
                )}
              <Button
                variant="ghost"
                aria-label={t("Download {0}", f.name)}
                onClick={() =>
                  void download("/hr/candidate-files/" + f.id, f.name).catch(
                    (e) => setError(errorMessage(e)),
                  )
                }
              >
                <Download size={17} />
              </Button>
            </div>
          ))}
      </div>
    </section>
  );
}
