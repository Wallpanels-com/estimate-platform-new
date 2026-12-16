import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Paperclip, Download } from "lucide-react";
import type { Candidate } from "../pages/HR";
import type { ReviewResult } from "../lib/hrReview";
import { patch, post, request, download, errorMessage } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { Button, ErrorNotice, useNotice } from "./ui";
type Attachment = { id: string; name: string; size: number; resume?: boolean };
export default function CandidateFiles({
  id,
  reviewed,
  indexed,
}: {
  id: string;
  indexed: (candidate: Candidate) => void;
  reviewed: (candidate?: Candidate) => void;
}) {
  const { t, language } = useI18n(),
    client = useQueryClient(),
    notice = useNotice(),
    input = useRef<HTMLInputElement>(null);
  const [reviewing, analyze] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const files = useQuery({
    queryKey: ["hr-files", id],
    queryFn: () => request<Attachment[]>(`/hr/candidates/${id}/files`),
  });
  async function review(file: Attachment) {
    if (reviewing || busy) return;
    analyze(file.id);
    setError("");
    try {
      if (!file.resume) {
        const person = await patch<Candidate>(
          `/hr/candidates/${id}/resume/${file.id}`,
          {},
        );
        if (input.current?.closest("dialog[open]")) indexed(person);
        await client.invalidateQueries({ queryKey: ["hr-files", id] });
        await client.invalidateQueries({ queryKey: ["hr-candidates"] });
      }
      const result = await post<ReviewResult>("/hr/candidates/" + id + "/ai", {
        resume_id: file.id,
      });
      client.setQueryData(["hr-ai", id], result);
      await client.invalidateQueries({ queryKey: ["hr-files", id] });
      if (input.current?.closest("dialog[open]")) reviewed(result.profile);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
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
    <section className="hr-candidate-files">
      <div className="hr-section-heading">
        <h3>{t("Files")}</h3>
        <Button
          disabled={busy || !!reviewing}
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
      {error && <ErrorNotice>{t(error)}</ErrorNotice>}
      {files.isError && (
        <ErrorNotice retry={() => void files.refetch()}>
          {t(errorMessage(files.error))}
        </ErrorNotice>
      )}
      <div className="hr-file-list">
        {files.data?.map((f) => (
          <div key={f.id}>
            <span>
              {f.resume ? "CV · " : ""}
              {f.name}
              <small>{Math.ceil(f.size / 1024)} KB</small>
            </span>
            {/\.(pdf|docx|txt)$/i.test(f.name) && (
              <Button
                disabled={busy || !!reviewing}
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
