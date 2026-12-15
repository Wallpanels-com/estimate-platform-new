import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Link2, Mail, Plus, X } from "lucide-react";
import { ApiError, errorMessage, post, request } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { Button, ErrorNotice, Loading } from "./ui";
import { InterviewPlayer } from "./InterviewPlayer";

type Props = { candidateId: string; onInvite?: (url: string) => void };
type Interview = {
  revision: number;
  questions: string[];
  answered: number;
  invite?: string;
  invite_until?: string;
  viewer?: string;
  viewer_until?: string;
};
type Action = "invite" | "share" | "revoke_viewer" | "revoke_invite";

export default function CandidateInterview(props: Props) {
  return <InterviewEditor key={props.candidateId} {...props} />;
}

function InterviewEditor({ candidateId, onInvite }: Props) {
  const { language } = useI18n();
  const ru = language === "ru";
  const queryKey = ["hr-interview", candidateId];
  const path = "/hr/candidates/" + candidateId + "/interview";
  const client = useQueryClient();
  const { data, refetch, isError } = useQuery({
    queryKey,
    queryFn: () => request<Interview>(path),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 15000,
  });
  const [draft, edit] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [fallback, setFallback] = useState("");
  if (isError && !data)
    return (
      <ErrorNotice retry={() => void refetch()}>
        {ru ? "Не удалось открыть интервью" : "Could not open interview"}
      </ErrorNotice>
    );
  if (!data) return <Loading />;
  const questions = draft ?? (data.questions.length ? data.questions : [""]);
  const done = data.answered > 0 && data.answered === data.questions.length;
  const until = done ? data.viewer_until : data.invite_until;
  const key = done ? data.viewer : data.invite;
  const link =
    key && until && Date.parse(until) > Date.now()
      ? window.location.origin + "/interview#" + key
      : "";
  const editable = !data.answered && !link;

  async function change(action: Action) {
    if (!data || busy) return;
    setBusy(action);
    setError("");
    setCopied("");
    setFallback("");
    try {
      const updated = await post<Interview>(path, {
        action,
        revision: data.revision,
        questions:
          action === "invite"
            ? editable
              ? questions.map((q) => q.trim())
              : data.questions
            : undefined,
      });
      client.setQueryData(queryKey, updated);
      edit(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await refetch();
        edit(null);
        setError(
          ru
            ? "Интервью изменилось. Проверьте ответы."
            : "Interview updated. Check the answers.",
        );
      } else setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(link);
      setTimeout(() => setCopied(""), 2500);
    } catch {
      setFallback(link);
    }
  }

  return (
    <section className="iv-editor">
      {editable ? (
        <div className="iv-editor-questions">
          <h3>
            {ru ? "Вопросы для видеоинтервью" : "Video interview questions"}
          </h3>
          {questions.map((q, i) => (
            <div className="iv-line" key={i}>
              <span className="iv-number">{i + 1}</span>
              <textarea
                aria-label={(ru ? "Вопрос " : "Question ") + (i + 1)}
                rows={2}
                maxLength={500}
                placeholder={ru ? "Текст вопроса" : "Enter a question"}
                value={q}
                onChange={(e) =>
                  edit(questions.map((v, j) => (i === j ? e.target.value : v)))
                }
                disabled={!!busy}
              />
              <Button
                variant="ghost"
                aria-label={ru ? "Убрать вопрос" : "Remove question"}
                disabled={!!busy || questions.length === 1}
                onClick={() => edit(questions.filter((_, j) => i !== j))}
              >
                <X size={16} />
              </Button>
            </div>
          ))}
          {questions.length < 8 && (
            <Button
              variant="ghost"
              disabled={!!busy}
              onClick={() => edit([...questions, ""])}
            >
              <Plus size={16} />
              {ru ? "Добавить вопрос" : "Add question"}
            </Button>
          )}
        </div>
      ) : (
        <>
          <h3>
            {ru ? "Видеоответы" : "Video answers"} · {data.answered} /{" "}
            {data.questions.length}
          </h3>
          <InterviewPlayer
            questions={data.questions}
            answered={data.answered}
            path={path}
          />
        </>
      )}
      <div className="iv-access">
        <div>
          <strong>
            {done
              ? ru
                ? "Ссылка для просмотра"
                : "Viewing link"
              : ru
                ? "Приглашение кандидата"
                : "Candidate invitation"}
          </strong>
          <p className="iv-muted">
            {link && until
              ? (ru ? "Действует до " : "Expires ") +
                new Date(until).toLocaleString(ru ? "ru" : "en", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })
              : done
                ? ru
                  ? "Просмотр по ссылке без регистрации на 3 дня."
                  : "Anyone with this link can watch for 3 days."
                : ru
                  ? "Ссылка на 7 дней. До 2 минут на ответ."
                  : "Link valid for 7 days. Up to 2 minutes per answer."}
          </p>
        </div>
        <div className="iv-actions">
          {link ? (
            <>
              {!done && onInvite && (
                <Button
                  variant="primary"
                  onClick={() => onInvite(link)}
                  disabled={!!busy}
                >
                  <Mail size={16} />
                  {ru ? "Вставить в письмо" : "Add to email"}
                </Button>
              )}
              <Button
                variant={done ? "primary" : "secondary"}
                onClick={() => void copy()}
                disabled={!!busy}
              >
                {copied === link ? <Check size={16} /> : <Copy size={16} />}
                {copied === link
                  ? ru
                    ? "Скопировано"
                    : "Copied"
                  : ru
                    ? "Скопировать ссылку"
                    : "Copy link"}
              </Button>
              <Button
                variant="ghost"
                busy={!!busy}
                onClick={() =>
                  void change(done ? "revoke_viewer" : "revoke_invite")
                }
              >
                {ru ? "Отозвать ссылку" : "Revoke link"}
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              busy={!!busy}
              onClick={() => void change(done ? "share" : "invite")}
              disabled={editable && questions.some((q) => !q.trim())}
            >
              <Link2 size={16} />
              {ru ? "Создать ссылку" : "Create link"}
            </Button>
          )}
        </div>
        {link && fallback === link && (
          <input
            readOnly
            aria-label={ru ? "Ссылка" : "Link"}
            value={link}
            onFocus={(e) => e.target.select()}
          />
        )}
      </div>
      {error && <ErrorNotice>{error}</ErrorNotice>}
    </section>
  );
}
