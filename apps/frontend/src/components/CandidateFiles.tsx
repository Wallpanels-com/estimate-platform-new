import { ProfileText } from "./ProfileText";
import { useRef, useState } from "react";
import { useQuery, useQueryClient, useIsFetching } from "@tanstack/react-query";
import {
  Paperclip,
  Download,
  FileUp,
  RefreshCw,
  Eye,
  FileText,
  ScanText,
} from "lucide-react";
import type { Candidate } from "../pages/HR";
import type { ReviewResult } from "../lib/hrReview";
import { patch, request, download, errorMessage } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { ResumePreview } from "./ResumePreview";
import { Button, ErrorNotice, useNotice, Modal } from "./ui";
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
  const [preview, setPreview] = useState<Attachment>();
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
    <section className="cv-library" aria-busy={!!reviewing || busy}>
      <div className="cv-library-bar">
        <h3>{reviewMode ? (ru ? "Резюме" : "CV") : t("Files")}</h3>
        <input
          hidden
          type="file"
          multiple
          ref={input}
          onChange={(e) => void upload(e.target.files)}
        />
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
        {!reviewMode ? (
          <Button
            disabled={disabled}
            busy={busy}
            onClick={() => input.current?.click()}
          >
            <Paperclip size={16} />
            {ru ? "Добавить файл" : "Add file"}
          </Button>
        ) : (
          <>
            {client.getQueryData<ReviewResult>(aiKey)?.review && (
              <Button
                disabled={disabled}
                busy={reviewing === "refresh"}
                onClick={() => void review()}
              >
                <RefreshCw size={16} />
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
          </>
        )}
      </div>
      {error && <ErrorNotice>{t(error)}</ErrorNotice>}
      {files.isError && (
        <ErrorNotice retry={() => void files.refetch()}>
          {t(errorMessage(files.error))}
        </ErrorNotice>
      )}
      {files.data
        ?.filter((f) => !reviewMode || /\.(pdf|docx|txt)$/i.test(f.name))
        .map((f) => (
          <div className="cv-file" key={f.id}>
            <div className="cv-file-info">
              <FileText size={20} />
              <div>
                <strong>{f.name}</strong>
                <small>
                  {f.resume ? (ru ? "Резюме · " : "CV · ") : ""}
                  {Math.ceil(f.size / 1024)} {ru ? "КБ" : "KB"}
                </small>
              </div>
            </div>
            <div className="cv-actions">
              {(!reviewMode || !f.resume) &&
                /\.(pdf|docx|txt)$/i.test(f.name) && (
                  <Button
                    disabled={disabled}
                    busy={reviewing === f.id}
                    onClick={() => void review(f)}
                  >
                    <ScanText size={16} />
                    {ru ? "Разобрать с ИИ" : "Review with AI"}
                  </Button>
                )}
              {/\.(pdf|docx?|txt)$/i.test(f.name) && (
                <Button
                  title={ru ? "Просмотреть" : "Preview"}
                  aria-label={(ru ? "Просмотреть " : "Preview ") + f.name}
                  onClick={() => setPreview(f)}
                >
                  <Eye size={18} />
                </Button>
              )}
              <Button
                title={ru ? "Скачать" : "Download"}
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
          </div>
        ))}
      {preview && (
        <Modal
          title={preview.name}
          wide
          className="cv-reader"
          onClose={() => setPreview(undefined)}
        >
          <div className="cv-reader-body">
            <ResumePreview key={preview.id} id={preview.id} ru={ru} />
          </div>
        </Modal>
      )}
    </section>
  );
}

export function OriginalApplication({
  id,
  work,
  text,
}: {
  id: string;
  work: boolean;
  text: string;
}) {
  const ru = useI18n().language === "ru";
  const [open, setOpen] = useState(false);
  // Work.ua imports attach the original CV before any recruiter uploads.
  const { data } = useQuery<Attachment[]>({
    queryKey: ["hr-files", id],
    enabled: false,
  });
  const first = work ? data?.[0] : undefined;
  const pdf = first && /\.pdf$/i.test(first.name) ? first : undefined;
  return (
    <details
      className="cv-info cv-original"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{ru ? "Исходная анкета" : "Original application"}</summary>
      {pdf ? (
        <>
          {open && <ResumePreview key={pdf.id} id={pdf.id} ru={ru} />}
          <details className="cv-unfilled">
            <summary>{ru ? "Текст из файла" : "Extracted text"}</summary>
            <ProfileText value={text} />
          </details>
        </>
      ) : (
        <ProfileText value={text} />
      )}
    </details>
  );
}
