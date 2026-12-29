import {
  AnswerDuration,
  AnswerLimit,
  defaultAnswerSeconds,
} from "./InterviewTime";
import { interviewLink } from "../lib/interviewLink";
import { useAuth } from "../lib/auth";
import { canAccess } from "../lib/access";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Link2, Mail, Plus, Trash2, X } from "lucide-react";
import { ApiError, errorMessage, post, request } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { Button, ErrorNotice, Loading } from "./ui";
import Select from "./Select";
import {
  InterviewPlayer,
  LibraryPreview,
  useLibrary,
  type InterviewTemplate,
} from "./InterviewPlayer";

type Props = {
  candidateId: string;
  vacancyId?: string;
  templateId?: string;
  session?: {
    invitedAt: string;
    practice?: boolean;
    onStale: () => void;
    onDelete?: (revision: number) => void;
  };
  onInvite?: (url: string) => void;
};
type Interview = {
  invited_at?: string;
  template_id?: string;
  clips?: (string | null)[];
  invitation?: InterviewTemplate;
  revision: number;
  questions: string[];
  answered: number;
  answer_seconds?: number[];
  skipped?: number[];
  reviewed_at?: string;
  invite?: string;
  invite_until?: string;
  viewer?: string;
  viewer_until?: string;
  viewer_indefinite?: boolean;
  temporary_viewer_until?: string;
  temporary_consent?: boolean;
};
type Action =
  | "invite"
  | "share"
  | "revoke_viewer"
  | "revoke_invite"
  | "revoke_temporary_viewer";

export default function CandidateInterview(props: Props) {
  return <InterviewEditor key={props.candidateId} {...props} />;
}

function InterviewEditor({
  candidateId,
  session,
  onInvite,
  vacancyId,
  templateId,
}: Props) {
  const [selection, select] = useState(templateId || "");
  const { user } = useAuth();
  const canRecruit = canAccess(user, "hr_preview_recruitment");
  const library = useLibrary(canRecruit && !session);
  const templates =
    library.data?.filter((t) => t.active && t.vacancy_id === vacancyId) ?? [];
  const chosen = templates.find((x) => x.id === selection);
  const { language } = useI18n();
  const ru = language === "ru";
  const queryKey = ["hr-interview", candidateId, user?.id];
  const path = "/hr/candidates/" + candidateId + "/interview";
  const client = useQueryClient();
  const { data, refetch, isError } = useQuery({
    queryKey,
    queryFn: () => request<Interview>(path),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: session ? 5000 : 15000,
    refetchOnWindowFocus: "always",
  });
  const stale = session && data && data.invited_at !== session.invitedAt;
  useEffect(() => {
    if (stale) session?.onStale();
  }, [stale, session]);
  const [limits, updateLimits] = useState<number[] | null>(null);
  // There is no video to play in an entirely skipped session. Opening the
  // result is the review action in that case, just as playback is otherwise.
  const reviewSkipped = !!(
    canRecruit &&
    !stale &&
    data?.invited_at &&
    !data.reviewed_at &&
    data.answered > 0 &&
    data.answered === data.questions.length &&
    data.skipped?.length === data.answered
  );
  useEffect(() => {
    if (!reviewSkipped) return;
    void post(path + "/reviewed", {})
      .then(() => {
        for (const key of ["interview-badge", "video-sessions", "hr-interview"])
          void client.invalidateQueries({ queryKey: [key] });
      })
      .catch(() => {});
  }, [reviewSkipped, path, client]);
  const [draft, edit] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [fallback, setFallback] = useState("");
  if (stale) return null;
  if (isError && !data)
    return (
      <ErrorNotice retry={() => void refetch()}>
        {ru ? "Не удалось открыть интервью" : "Could not open interview"}
      </ErrorNotice>
    );
  if (!data) return <Loading layout="questions" />;
  const questions = draft ?? (data.questions.length ? data.questions : [""]);
  const seconds = questions.map(
    (_, i) => limits?.[i] ?? data.answer_seconds?.[i] ?? defaultAnswerSeconds,
  );
  const skipped = data.skipped || [];
  const done = data.answered > 0 && data.answered === data.questions.length;
  const until = done ? data.viewer_until : data.invite_until;
  const key = done ? data.viewer : data.invite;
  const indefinite = done && canRecruit && data.viewer_indefinite;
  const link =
    key && (indefinite || (until && Date.parse(until) > Date.now()))
      ? interviewLink(key)
      : "";
  const resume = !!data.invitation && !selection && !draft;
  const editable = !data.answered && !link;
  const mismatch =
    !done && !!templateId && !!link && data.template_id !== templateId;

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
        template_id: action === "invite" && editable ? chosen?.id : undefined,
        template_revision:
          action === "invite" && editable ? chosen?.revision : undefined,
        answer_seconds:
          action === "invite" && editable && !chosen && !resume
            ? seconds
            : undefined,
        questions:
          action === "invite" && !(editable && (chosen || resume))
            ? editable
              ? questions.map((q) => q.trim())
              : data.questions
            : undefined,
      });
      client.setQueryData(queryKey, updated);
      void client.invalidateQueries({ queryKey: ["video-sessions"] });
      edit(null);
      updateLimits(null);
      select("");
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await refetch();
        edit(null);
        updateLimits(null);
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
    <section className="iv-editor" data-waiting={data.answered === 0}>
      {mismatch && (
        <p role="status">
          {ru
            ? "У кандидата уже есть другое интервью. Отправить новое можно только после отзыва ссылки, пока нет ответов."
            : "The candidate already has a different interview. To replace it, revoke the existing link before any answers arrive."}
        </p>
      )}
      {canRecruit && editable && templates.length > 0 && (
        <div className="iv-picker">
          <strong>{ru ? "Выберите интервью" : "Choose interview"}</strong>
          <Select
            aria-label={ru ? "Интервью" : "Interview"}
            value={selection}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">
              {resume
                ? data.invitation?.title
                : ru
                  ? "Свои вопросы"
                  : "Custom questions"}
            </option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </Select>
        </div>
      )}
      {canRecruit && editable && library.isError && (
        <ErrorNotice retry={() => void library.refetch()}>
          {ru ? "Не удалось загрузить интервью" : "Could not open library"}
        </ErrorNotice>
      )}
      {session && !data.answered && !draft ? (
        <div className="iv-scenario">
          <h3>{ru ? "Вопросы интервью" : "Interview questions"}</h3>
          {data.invitation ? (
            <LibraryPreview value={data.invitation} hideTitle />
          ) : (
            <ol>
              {data.questions.map((q, i) => (
                <li key={i}>
                  {q}
                  <AnswerDuration seconds={seconds[i]} />
                </li>
              ))}
            </ol>
          )}
          {editable && !session.practice && (
            <Button variant="ghost" onClick={() => edit(data.questions)}>
              {ru ? "Изменить вопросы" : "Edit questions"}
            </Button>
          )}
        </div>
      ) : editable && resume && data.invitation ? (
        <>
          <LibraryPreview value={data.invitation} />
          <Button onClick={() => edit(data.questions)}>
            {ru ? "Заменить своими вопросами" : "Switch to custom questions"}
          </Button>
        </>
      ) : editable && chosen ? (
        <LibraryPreview key={chosen.id} value={chosen} />
      ) : editable ? (
        <div className="iv-editor-questions">
          <h3>
            {ru ? "Вопросы для видеоинтервью" : "Video interview questions"}
          </h3>
          {questions.map((q, i) => (
            <div className="iv-line" key={i}>
              <span className="iv-number">{i + 1}</span>
              <div className="iv-custom-question">
                <textarea
                  aria-label={(ru ? "Вопрос " : "Question ") + (i + 1)}
                  rows={2}
                  maxLength={5000}
                  placeholder={ru ? "Текст вопроса" : "Enter a question"}
                  value={q}
                  onChange={(e) =>
                    edit(
                      questions.map((v, j) => (i === j ? e.target.value : v)),
                    )
                  }
                  disabled={!!busy}
                />
                <AnswerLimit
                  question={i + 1}
                  seconds={seconds[i]}
                  disabled={!!busy}
                  onChange={(value) => {
                    edit(questions);
                    updateLimits(seconds.map((s, j) => (i === j ? value : s)));
                  }}
                />
              </div>
              <Button
                variant="ghost"
                aria-label={ru ? "Убрать вопрос" : "Remove question"}
                disabled={!!busy || questions.length === 1}
                onClick={() => {
                  edit(questions.filter((_, j) => i !== j));
                  updateLimits(seconds.filter((_, j) => i !== j));
                }}
              >
                <X size={16} />
              </Button>
            </div>
          ))}
          {questions.length < 8 && (
            <Button
              variant="ghost"
              disabled={!!busy}
              onClick={() => {
                edit([...questions, ""]);
                updateLimits([...seconds, defaultAnswerSeconds]);
              }}
            >
              <Plus size={16} />
              {ru ? "Добавить вопрос" : "Add question"}
            </Button>
          )}
        </div>
      ) : (
        <>
          {data.invitation && (
            <details>
              <summary>
                {ru ? "Вопросы интервью" : "Interview questions"}
              </summary>
              <LibraryPreview value={data.invitation} hideTitle />
            </details>
          )}
          <h3>
            {ru ? "Видеоответы" : "Video answers"}{" "}
            {data.answered - skipped.length} / {data.questions.length}
            {!!skipped.length && (
              <small className="iv-answer-time">
                {ru ? "Пропущено " : "Skipped "}
                {skipped.length}
              </small>
            )}
          </h3>
          <InterviewPlayer
            questions={data.questions}
            answered={data.answered}
            path={path}
            clips={data.clips}
            skipped={skipped}
            answerSeconds={seconds}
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
              : session?.practice
                ? ru
                  ? "Ссылка для пробы"
                  : "Practice link"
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
              : done && canRecruit
                ? ru
                  ? "Без входа в Estimate. Действует до отзыва."
                  : "No sign-in required. Valid until revoked."
                : done
                  ? ru
                    ? "Просмотр по ссылке без регистрации на 3 дня."
                    : "Anyone with this link can watch for 3 days."
                  : ru
                    ? "Ссылка действует 7 дней."
                    : "Link valid for 7 days."}
          </p>
          {done && canRecruit && data.temporary_consent && !link && (
            <p className="iv-muted iv-previous-policy">
              {ru
                ? "При записи был указан временный доступ. Уточните согласие кандидата перед передачей бессрочной ссылки."
                : "The original notice covered temporary access. Confirm permission before sharing an open-ended link."}
            </p>
          )}
        </div>
        <div className="iv-actions">
          {link ? (
            <>
              {!done && onInvite && !mismatch && (
                <Button
                  variant="primary"
                  onClick={() => onInvite(link)}
                  disabled={!!busy}
                >
                  <Mail size={16} />
                  {ru ? "Отправить по почте" : "Send by email"}
                </Button>
              )}
              <Button
                variant={done || session ? "primary" : "secondary"}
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
              disabled={
                editable &&
                (selection ? !chosen : questions.some((q) => !q.trim()))
              }
            >
              <Link2 size={16} />
              {ru ? "Создать ссылку" : "Create link"}
            </Button>
          )}
        </div>
        {done &&
          canRecruit &&
          data.temporary_viewer_until &&
          Date.parse(data.temporary_viewer_until) > Date.now() && (
            <div className="iv-actions iv-temporary-link">
              <span className="iv-muted">
                {ru
                  ? "Временная ссылка действует до "
                  : "Temporary link expires "}
                {new Date(data.temporary_viewer_until).toLocaleString(
                  ru ? "ru" : "en",
                  {
                    dateStyle: "medium",
                    timeStyle: "short",
                  },
                )}
              </span>
              <Button
                variant="ghost"
                disabled={!!busy}
                onClick={() => void change("revoke_temporary_viewer")}
              >
                {ru ? "Отозвать временную" : "Revoke temporary link"}
              </Button>
            </div>
          )}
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
      {session?.onDelete && (data.answered > 0 || !link) && (
        <Button
          className="iv-remove-session"
          variant="ghost"
          disabled={!!busy}
          onClick={() => session.onDelete?.(data.revision)}
        >
          <Trash2 size={16} />
          {data.answered
            ? ru
              ? "Удалить прохождение"
              : "Delete submission"
            : ru
              ? "Удалить приглашение"
              : "Delete invitation"}
        </Button>
      )}
    </section>
  );
}
