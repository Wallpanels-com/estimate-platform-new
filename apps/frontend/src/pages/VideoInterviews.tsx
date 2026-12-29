import { AnswerLimit, defaultAnswerSeconds } from "../components/InterviewTime";
import PracticeInterview from "../components/PracticeInterview";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  Clock3,
  ArrowLeft,
  ArrowRight,
  CirclePlay,
  Eye,
  Pencil,
  Plus,
  ArrowUp,
  ArrowDown,
  Hand,
  MessageCircle,
  Send,
  Trash2,
  Video,
  X,
} from "lucide-react";
import {
  Button,
  Confirm,
  ErrorNotice,
  Loading,
  Modal,
  useNotice,
  ModalPresence,
} from "../components/ui";
import Select from "../components/Select";
import { WorkspaceTabs } from "../components/WorkspaceTabs";
import { ApiError, request, errorMessage, remove as erase } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import CandidateInterview from "../components/CandidateInterview";
import {
  InterviewTemplate,
  VideoPrompt,
  LibraryPreview,
  Recording,
  useLibrary,
  duration,
  libraryPath,
} from "../components/InterviewPlayer";
import { VideoRecorder } from "../components/VideoRecorder";
import { MailTab } from "../components/RecruitmentTools";
import type { Candidate } from "./HR";
import "./hr-preview.css";

const InterviewCandidate = lazy(() =>
  import("./HR").then(({ InterviewCandidate }) => ({
    default: InterviewCandidate,
  })),
);

type Job = { id: string; name: string; archived: boolean };
type Session = {
  title?: string;
  id: string;
  name: string;
  vacancy: string;
  template_id?: string;
  invited_at: string;
  revision: number;
  can_delete: boolean;
  practice?: boolean;
  sent_at?: string;
  opened_at?: string;
  started_at?: string;
  completed_at?: string;
  reviewed_at?: string;
  answered: number;
  skipped?: number[];
  total: number;
  invite_until?: string;
};
const newTemplate = (id: string): InterviewTemplate => ({
  id: crypto.randomUUID(),
  vacancy_id: id,
  revision: 0,
  title: "",
  description: "",
  instructions: "",
  preview: true,
  active: true,
  prompts: [{ text: "", seconds: 0 }],
  sent: 0,
  completed: 0,
  created_at: "",
});
const date = (iso: string, ru: boolean, time = false) =>
  new Date(iso).toLocaleString(ru ? "ru" : "en", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(time ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
function sessionSteps(s: Session, ru: boolean) {
  return [
    [s.invited_at, ru ? "Создано" : "Created"],
    [s.sent_at, ru ? "Отправлено" : "Sent"],
    [s.opened_at, ru ? "Открыто" : "Opened"],
    [s.started_at, ru ? "Начато" : "Started"],
    [s.completed_at, ru ? "Завершено" : "Completed"],
    [s.reviewed_at, ru ? "Просмотрено" : "Reviewed"],
  ].filter(([when]) => when);
}
function state(s: Session, ru: boolean) {
  if (!s.completed_at && s.answered === s.total)
    return ru ? "Завершено" : "Completed";
  if (
    !s.completed_at &&
    (!s.invite_until || Date.parse(s.invite_until) < Date.now())
  )
    return ru ? "Ссылка неактивна" : "Inactive link";
  return sessionSteps(s, ru).at(-1)?.[1] || "—";
}

export default function VideoInterviews() {
  const ru = useI18n().language === "ru";
  const [mode, setMode] = useState<"library" | "recordings" | "sessions">(
    "library",
  );
  const { user } = useAuth();
  const jobs = useQuery({
    queryKey: ["hr-vacancies", user?.id],
    queryFn: () => request<Job[]>("/hr/vacancies"),
  });
  const notice = useNotice();
  const [deleting, ask] = useState<Deletion>();
  const [editing, edit] = useState<InterviewTemplate>();
  const [selectedClip, pickClip] = useState<string>();
  const [view, open] = useState<InterviewTemplate>();
  const [invite, choose] = useState<InterviewTemplate>();
  const [opened, show] = useState<Session>();
  const [profile, showProfile] = useState<Session>();
  const profileTrigger = useRef<HTMLButtonElement | null>(null);
  const [removing, removeSession] = useState<Session>();
  const library = useLibrary(
    true,
    !!(editing || view || invite || deleting) || mode === "recordings",
  );
  const openTemplate = view || invite || deleting?.template;
  useEffect(() => {
    if (!openTemplate || !library.data) return;
    const latest = library.data.find((t) => t.id === openTemplate.id);
    if (latest?.revision === openTemplate.revision) return;
    open(undefined);
    choose(undefined);
    ask(undefined);
    notice(
      latest
        ? ru
          ? "Интервью изменено. Откройте обновлённую версию."
          : "Interview changed. Open the updated version."
        : ru
          ? "Интервью удалено"
          : "Interview deleted",
    );
  }, [openTemplate, library.data, ru]);
  const [pending, filter] = useState(false);
  const [page, setPage] = useState(1);
  const unread =
    useQuery({
      queryKey: ["interview-badge", user?.id],
      queryFn: () => request<{ pending: number }>(libraryPath + "/badge"),
      staleTime: 10000,
      refetchInterval: 15000,
      refetchOnWindowFocus: "always",
      retry: false,
    }).data?.pending ?? 0;
  const sessions = useQuery({
    queryKey: ["video-sessions", user?.id, page, pending],
    queryFn: () =>
      request<{ items: Session[]; more: boolean }>(
        libraryPath + "/sessions?page=" + page + "&pending=" + pending,
      ),
    enabled: mode === "sessions",
    refetchInterval: mode === "sessions" ? 15000 : false,
    refetchOnWindowFocus: "always",
    gcTime: 0,
  });
  useEffect(() => {
    if (page > 1 && sessions.data?.items.length === 0) setPage(page - 1);
  }, [page, sessions.data]);
  const selected =
    sessions.data?.items.find(
      (s) => opened?.id === s.id && opened.invited_at === s.invited_at,
    ) ?? opened;
  function dismissSession(item: Session) {
    const keepOther = (current?: Session) =>
      current?.id === item.id && current.invited_at === item.invited_at
        ? undefined
        : current;
    show(keepOther);
    removeSession(keepOther);
    void sessions.refetch();
  }
  const vacancy = (id: string) =>
    jobs.data?.find((j) => j.id === id)?.name || "—";
  return (
    <div className="hrp-workspace iv-library">
      <header className="hrp-header">
        <h1>{ru ? "Видеоинтервью" : "Video interviews"}</h1>
      </header>
      <WorkspaceTabs />
      <div className="iv-panel">
        <div className="iv-line iv-toolbar">
          <div className="iv-segments">
            <button
              type="button"
              title={
                ru
                  ? "Вопросы и блоки для приглашения кандидатов"
                  : "Questions and blocks for inviting candidates"
              }
              aria-pressed={mode === "library"}
              onClick={() => setMode("library")}
            >
              {ru ? "Интервью" : "Interviews"}
            </button>
            <button
              type="button"
              title={
                ru
                  ? "Записанные ролики и их расшифровки"
                  : "Recorded clips and transcripts"
              }
              aria-pressed={mode === "recordings"}
              onClick={() => setMode("recordings")}
            >
              {ru ? "Видео рекрутеров" : "Recruiter videos"}
            </button>
            <button
              type="button"
              aria-pressed={mode === "sessions"}
              onClick={() => setMode("sessions")}
            >
              {ru ? "Приглашения и ответы" : "Invites and answers"}
              {unread > 0 && (
                <b className="iv-unread" aria-hidden="true">
                  {unread}
                </b>
              )}
            </button>
          </div>
          {mode === "sessions" && <PracticeInterview />}
          {mode === "sessions" && (
            <label className="iv-consent">
              <input
                type="checkbox"
                checked={pending}
                onChange={(e) => {
                  filter(e.target.checked);
                  setPage(1);
                }}
              />
              {ru ? "Ждут просмотра" : "To review"}
            </label>
          )}
          <Button
            variant="primary"
            disabled={!jobs.data?.some((j) => !j.archived)}
            onClick={() =>
              edit(newTemplate(jobs.data!.find((j) => !j.archived)!.id))
            }
          >
            <Plus size={17} />
            {ru ? "Создать интервью" : "Create interview"}
          </Button>
        </div>
        {jobs.isError || library.isError ? (
          <ErrorNotice
            retry={() => {
              void jobs.refetch();
              void library.refetch();
            }}
          >
            {ru ? "Не удалось загрузить интервью" : "Could not open library"}
          </ErrorNotice>
        ) : !library.data || !jobs.data ? (
          <Loading layout="interviews" />
        ) : mode === "recordings" ? (
          <Recordings
            ask={ask}
            templates={library.data}
            vacancy={vacancy}
            edit={(t, id) => {
              pickClip(id);
              edit(t);
            }}
          />
        ) : mode === "library" ? (
          !library.data.length ? (
            <div className="iv-placeholder">
              <Video size={35} />
              <h3>{ru ? "Пока нет интервью" : "Your library is empty"}</h3>
              <p>
                {jobs.data.some((j) => !j.archived)
                  ? ru
                    ? "Запишите вопросы один раз и приглашайте кандидатов по личной ссылке."
                    : "Record questions once and invite candidates with private links."
                  : ru
                    ? "Сначала добавьте вакансию в рекрутинге."
                    : "First add a vacancy in Recruiting."}
              </p>
            </div>
          ) : (
            <div className="iv-grid">
              {library.data.map((t) => (
                <article key={t.id}>
                  <div className="iv-line">
                    <button
                      className="iv-icon"
                      type="button"
                      onClick={() => open(t)}
                      aria-label={ru ? "Открыть интервью" : "Open interview"}
                    >
                      <CirclePlay size={23} />
                    </button>
                    <span className="iv-label">
                      {t.draft
                        ? ru
                          ? "Не опубликовано"
                          : "Unpublished"
                        : t.active
                          ? ru
                            ? "Доступно"
                            : "Active"
                          : ru
                            ? "На паузе"
                            : "Paused"}
                    </span>
                  </div>
                  <h2>{t.title || (ru ? "Без названия" : "Untitled")}</h2>
                  <p>{vacancy(t.vacancy_id)}</p>
                  <div className="iv-meta">
                    <CalendarDays size={15} />
                    {date(t.created_at, ru)} <Clock3 size={15} />
                    {duration(t.prompts.reduce((n, p) => n + p.seconds, 0))}
                  </div>
                  <dl>
                    {[
                      [
                        ru ? "Вопросов" : "Questions",
                        t.prompts.filter((p) => p.kind !== "welcome").length,
                      ],
                      [ru ? "Отправлено" : "Sent", t.sent],
                      [ru ? "Завершено" : "Completed", t.completed],
                    ].map(([l, n]) => (
                      <div key={l}>
                        <dt>{l}</dt>
                        <dd>{n}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="iv-actions">
                    {t.active && (
                      <Button
                        variant="primary"
                        disabled={!t.active}
                        onClick={() => choose(t)}
                      >
                        <Send size={16} />
                        {ru ? "Пригласить" : "Invite"}
                      </Button>
                    )}
                    <Button
                      variant={t.active ? "secondary" : "primary"}
                      onClick={() => open(t)}
                    >
                      <Eye size={16} />
                      {ru ? "Смотреть" : "Watch"}
                    </Button>
                    <Button
                      aria-label={ru ? "Изменить" : "Edit"}
                      title={ru ? "Изменить" : "Edit"}
                      onClick={() => edit(t)}
                    >
                      <Pencil size={16} />
                      {!t.active && (ru ? "Изменить" : "Edit")}
                    </Button>
                    <Button
                      aria-label={ru ? "Удалить интервью" : "Delete interview"}
                      title={ru ? "Удалить интервью" : "Delete interview"}
                      onClick={() => ask({ template: t })}
                    >
                      <Trash2 size={16} />
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )
        ) : sessions.isError ? (
          <ErrorNotice retry={() => void sessions.refetch()}>
            {ru ? "Не удалось загрузить ответы" : "Could not load responses"}
          </ErrorNotice>
        ) : !sessions.data ? (
          <Loading layout="responses" />
        ) : (
          <>
            {!sessions.data.items.length && (
              <div className="iv-placeholder">
                {ru ? "Нет интервью для показа" : "No interviews to show"}
              </div>
            )}
            {sessions.data.items.map((s) => {
              const canOpen = !!user?.owner_preview && !s.practice;
              const Row = canOpen ? "div" : "button";
              return (
                <div className="iv-session-row" key={s.id}>
                  <Row
                    type={canOpen ? undefined : "button"}
                    className="iv-session"
                    data-pending={!!s.completed_at && !s.reviewed_at}
                    onClick={canOpen ? undefined : () => show(s)}
                  >
                    <span>
                      {canOpen ? (
                        <button
                          type="button"
                          className="iv-person"
                          aria-label={
                            (ru ? "Открыть карточку — " : "Open profile — ") +
                            s.name
                          }
                          onClick={(event) => {
                            profileTrigger.current = event.currentTarget;
                            showProfile(s);
                          }}
                        >
                          <strong>{s.name}</strong>
                        </button>
                      ) : (
                        <strong>{s.name}</strong>
                      )}
                      <small>{s.vacancy}</small>
                    </span>
                    <span>
                      {s.title || (ru ? "Свои вопросы" : "Custom questions")}
                      {!!s.skipped?.length && (
                        <small>
                          {ru ? "Пропущено " : "Skipped "}
                          {s.skipped.length}
                        </small>
                      )}
                    </span>
                    <span>
                      {s.answered - (s.skipped?.length || 0)} / {s.total}
                    </span>
                    <span className="iv-label">{state(s, ru)}</span>
                    {canOpen ? (
                      <button
                        type="button"
                        className="iv-open-answers"
                        aria-label={
                          (ru ? "Открыть интервью — " : "Open interview — ") +
                          s.name
                        }
                        onClick={() => show(s)}
                      >
                        <ArrowRight size={16} />
                      </button>
                    ) : (
                      <ArrowRight size={16} />
                    )}
                  </Row>
                  {s.can_delete && (
                    <Button
                      variant="ghost"
                      className="iv-remove-session"
                      aria-label={
                        (s.answered
                          ? ru
                            ? "Удалить прохождение "
                            : "Delete submission "
                          : ru
                            ? "Удалить приглашение "
                            : "Delete invitation ") + s.name
                      }
                      title={
                        s.answered
                          ? ru
                            ? "Удалить прохождение"
                            : "Delete submission"
                          : ru
                            ? "Удалить приглашение"
                            : "Delete invitation"
                      }
                      onClick={() => removeSession(s)}
                    >
                      <Trash2 size={17} />
                    </Button>
                  )}
                </div>
              );
            })}
            <div className="iv-actions">
              <Button
                disabled={page === 1}
                aria-label={ru ? "Назад" : "Previous"}
                onClick={() => setPage(page - 1)}
              >
                <ArrowLeft size={16} />
              </Button>
              {page}
              <Button
                aria-label={ru ? "Далее" : "Next"}
                disabled={!sessions.data.more}
                onClick={() => setPage(page + 1)}
              >
                <ArrowRight size={16} />
              </Button>
            </div>
          </>
        )}
      </div>
      <ModalPresence>
        {deleting && (
          <DeleteDialog target={deleting} close={() => ask(undefined)} />
        )}
      </ModalPresence>
      <ModalPresence>
        {editing && jobs.data && (
          <Editor
            latest={library.data}
            value={editing}
            jobs={jobs.data}
            focusClip={selectedClip}
            invite={choose}
            close={() => {
              edit(undefined);
              pickClip(undefined);
            }}
          />
        )}
      </ModalPresence>
      <ModalPresence>
        {view && (
          <Modal
            className="iv-dialog iv-view"
            wide
            title={view.title.trim() || vacancy(view.vacancy_id)}
            onClose={() => open(undefined)}
          >
            <div className="modal-body">
              <LibraryPreview value={view} autoOpen />
            </div>
            <footer className="modal-footer">
              <Button
                onClick={() => {
                  open(undefined);
                  ask({ template: view });
                }}
              >
                <Trash2 size={16} />
                {ru ? "Удалить интервью" : "Delete interview"}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  open(undefined);
                  edit(view);
                }}
              >
                <Pencil size={16} />
                {ru ? "Изменить" : "Edit"}
              </Button>
            </footer>
          </Modal>
        )}
      </ModalPresence>
      <ModalPresence>
        {invite && (
          <Invitation
            value={invite}
            vacancy={vacancy(invite.vacancy_id)}
            close={() => {
              choose(undefined);
              void library.refetch();
            }}
          />
        )}
      </ModalPresence>
      {profile && user?.owner_preview && (
        <Suspense fallback={<Loading layout="questions" />}>
          <InterviewCandidate
            key={profile.id}
            id={profile.id}
            invitedAt={profile.invited_at}
            close={() => {
              showProfile(undefined);
              requestAnimationFrame(() =>
                profileTrigger.current?.focus({ preventScroll: true }),
              );
            }}
          />
        </Suspense>
      )}
      <ModalPresence>
        {selected && (
          <Modal
            className="iv-dialog iv-session-detail"
            wide
            title={selected.name}
            description={
              selected.practice
                ? ru
                  ? "Пробное интервью"
                  : "Practice interview"
                : [selected.vacancy, selected.title]
                    .filter((v, i, a) => v && a.indexOf(v) === i)
                    .join(" — ")
            }
            onClose={() => {
              show(undefined);
              void sessions.refetch();
            }}
          >
            <div className="modal-body">
              <SessionStatus item={selected} ru={ru} />
              <CandidateInterview
                candidateId={selected.id}
                session={{
                  invitedAt: selected.invited_at,
                  practice: selected.practice,
                  onStale: () => dismissSession(selected),
                  onDelete: selected.can_delete
                    ? (revision) => removeSession({ ...selected, revision })
                    : undefined,
                }}
              />
            </div>
          </Modal>
        )}
      </ModalPresence>
      <ModalPresence>
        {removing && (
          <DeleteSession
            session={removing}
            cancel={() => removeSession(undefined)}
            finish={() => dismissSession(removing)}
          />
        )}
      </ModalPresence>
    </div>
  );
}

function SessionStatus({ item, ru }: { item: Session; ru: boolean }) {
  const events = sessionSteps(item, ru);
  const last = events.at(-1);
  const summary = (
    <>
      <span className="iv-session-state" data-ready={!!item.completed_at}>
        {state(item, ru)}
      </span>
      <time dateTime={last?.[0]}>
        {state(item, ru) !== last?.[1] && last?.[1] && last[1] + ", "}
        {date(last?.[0] || item.invited_at, ru, true)}
      </time>
    </>
  );
  return events.length > 1 ? (
    <details className="iv-events">
      <summary>{summary}</summary>
      <dl>
        {events.map(([when, label]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{date(when!, ru, true)}</dd>
          </div>
        ))}
      </dl>
    </details>
  ) : (
    <div className="iv-events">{summary}</div>
  );
}

function DeleteSession({
  session,
  cancel,
  finish,
}: {
  session: Session;
  cancel: () => void;
  finish: () => void;
}) {
  const ru = useI18n().language === "ru";
  const notice = useNotice();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      const params = new URLSearchParams({
        revision: String(session.revision),
        invited_at: session.invited_at,
      });
      await erase(libraryPath + "/sessions/" + session.id + "?" + params);
      notice(
        session.answered
          ? ru
            ? "Прохождение удалено"
            : "Submission deleted"
          : ru
            ? "Приглашение удалено"
            : "Invitation deleted",
      );
      publishUpdate();
    } catch (e) {
      if (!(e instanceof ApiError && [404, 409].includes(e.status))) {
        fail(errorMessage(e));
        setBusy(false);
        return;
      }
      notice(
        ru
          ? "Прохождение изменилось или уже удалено. Проверьте список."
          : "The submission was changed or removed. Check the list.",
      );
    }
    finish();
    for (const key of ["video-library", "hr-interview", "interview-badge"])
      void client.invalidateQueries({ queryKey: [key] });
  }
  return (
    <Confirm
      title={
        session.answered
          ? ru
            ? "Удалить прохождение?"
            : "Delete submission?"
          : ru
            ? "Удалить приглашение?"
            : "Delete invitation?"
      }
      action={ru ? "Удалить для всех" : "Delete for everyone"}
      onConfirm={() => void confirm()}
      onClose={cancel}
      busy={busy}
      error={error}
    >
      <strong>
        {session.name}
        <br />
        {session.title || session.vacancy}
      </strong>
      <br />
      {date(session.completed_at || session.invited_at, ru, true)}
      <br />
      <br />
      {!session.answered
        ? ru
          ? "Приглашение исчезнет из списка у всей команды. Карточка кандидата и шаблон сохранятся."
          : "The invitation will be removed for everyone. The candidate and template will remain."
        : ru
          ? "Видеоответы и расшифровки исчезнут у всей команды. Ссылки перестанут работать. Карточка кандидата и шаблон сохранятся."
          : "Answers and transcripts will be deleted for everyone. Links will stop working. The candidate profile and template will remain."}
    </Confirm>
  );
}

type EditPrompt = VideoPrompt & { file?: Blob; key: string };
async function storeTemplate(
  item: InterviewTemplate,
  prompts: EditPrompt[] | VideoPrompt[],
  draft: boolean,
  remove_clips: string[] = [],
) {
  const form = new FormData();
  form.set(
    "manifest",
    JSON.stringify({
      ...item,
      draft,
      remove_clips,
      transcribe: prompts.some((p) => "file" in p && !!p.file),
      active: draft ? false : item.active,
      prompts: prompts.map(
        ({ text, clip, seconds, kind, name, answer_seconds }) => ({
          answer_seconds:
            kind === "welcome"
              ? undefined
              : (answer_seconds ?? defaultAnswerSeconds),
          kind,
          name,
          text,
          clip,
          seconds,
        }),
      ),
    }),
  );
  prompts.forEach((p, i) => {
    if ("file" in p && p.file instanceof Blob)
      form.set(
        "clip" + i,
        p.file,
        p.file.type === "video/mp4" ? "video.mp4" : "video.webm",
      );
  });
  return request<InterviewTemplate>(
    libraryPath,
    { method: "POST", body: form },
    180000,
  );
}

type Deletion = { template: InterviewTemplate; index?: number };
function publishUpdate() {
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("interview-updates");
    channel.postMessage("refresh");
    channel.close();
  }
}

function DeleteDialog({
  target,
  close,
}: {
  target: Deletion;
  close: (removed?: boolean) => void;
}) {
  const ru = useI18n().language === "ru";
  const { template, index } = target;
  const all = index === undefined || template.prompts.length === 1;
  const block = index === undefined ? undefined : template.prompts[index];
  const empty =
    block &&
    !block.text.trim() &&
    (block.kind === "welcome" || !block.name?.trim());
  const pause =
    !!empty &&
    block.kind !== "welcome" &&
    !template.prompts.some((p, i) => i !== index && p.kind !== "welcome");
  const client = useQueryClient(),
    notice = useNotice();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      if (all)
        await erase(
          libraryPath + "/" + template.id + "?revision=" + template.revision,
        );
      else
        await storeTemplate(
          pause ? { ...template, active: false } : template,
          template.prompts.flatMap((p, i) =>
            i !== index
              ? [p]
              : empty && !pause
                ? []
                : [{ ...p, clip: null, seconds: 0 }],
          ),
          !!template.draft,
          [template.prompts[index].clip!],
        );
      close(true);
      notice(
        all
          ? ru
            ? "Интервью удалено"
            : "Interview deleted"
          : ru
            ? "Запись удалена"
            : "Recording deleted",
      );
      publishUpdate();
      for (const key of ["video-library", "hr-interview", "video-sessions"])
        void client.invalidateQueries({ queryKey: [key] });
    } catch (e) {
      if (e instanceof ApiError && [404, 409].includes(e.status)) {
        close();
        void client.invalidateQueries({ queryKey: ["video-library"] });
        notice(
          ru
            ? "Интервью изменили или удалили. Список обновлён."
            : "Interview changed or deleted. List refreshed.",
        );
      } else fail(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      className="iv-dialog iv-delete"
      dismissible={!busy}
      onClose={() => {
        if (!busy) close();
      }}
      title={
        all
          ? ru
            ? "Удалить интервью?"
            : "Delete interview?"
          : ru
            ? "Удалить запись?"
            : "Delete recording?"
      }
    >
      <div className="modal-body">
        <strong>
          {(index !== undefined && template.prompts[index].text) ||
            template.title ||
            (ru ? "Без названия" : "Untitled")}
        </strong>
        <p>
          {all
            ? ru
              ? "Интервью и все его видеовопросы исчезнут из списка интервью и видео рекрутеров у всей команды."
              : "The interview and its question videos will be deleted from the library and recordings for everyone."
            : pause
              ? ru
                ? "Запись будет удалена у всей команды. Интервью станет неактивным, пока вы не добавите вопрос и не включите его в настройках."
                : "This recording will be deleted for everyone. Add a question and reactivate the interview in settings before inviting candidates."
              : empty
                ? ru
                  ? "Запись и пустой блок будут удалены у всей команды. Остальные блоки сохранятся."
                  : "The recording and empty block will be removed for everyone. Other blocks will remain."
                : ru
                  ? "Этот ролик будет удалён у всей команды. Текст вопроса и остальные записи сохранятся."
                  : "This recording will be removed for everyone. Question text and other recordings will remain."}
        </p>
        {!template.draft && (
          <p>
            {ru
              ? "В выданных приглашениях удалённые видео тоже исчезнут. Текст и ответы кандидатов сохранятся."
              : "Deleted videos will disappear from existing invitations. Text and candidate answers will remain."}
          </p>
        )}
        {error && <ErrorNotice>{error}</ErrorNotice>}
      </div>
      <footer className="modal-footer">
        <Button disabled={busy} onClick={() => close()}>
          {ru ? "Отмена" : "Cancel"}
        </Button>
        <Button variant="primary" busy={busy} onClick={() => void confirm()}>
          {ru ? "Удалить для всех" : "Delete for everyone"}
        </Button>
      </footer>
    </Modal>
  );
}
function Recordings({
  ask,
  templates,
  vacancy,
  edit,
}: {
  ask: (target: Deletion) => void;
  templates: InterviewTemplate[];
  vacancy: (id: string) => string;
  edit: (t: InterviewTemplate, id: string) => void;
}) {
  const ru = useI18n().language === "ru";
  const [playing, play] = useState<string>();
  const rows = templates.flatMap((template) =>
    template.prompts.flatMap((p, index) =>
      p.clip ? [{ template, index, clip: p.clip }] : [],
    ),
  );
  if (!rows.length)
    return (
      <div className="iv-placeholder">
        <Video size={30} />
        <h3>
          {ru ? "Пока нет записей вопросов" : "No question recordings yet"}
        </h3>
        <p>
          {ru
            ? "В редакторе интервью запишите вопрос и нажмите «Использовать запись»."
            : "Record a question in the interview editor and select Use recording."}
        </p>
      </div>
    );
  return (
    <div className="iv-takes">
      {rows.map(({ template: t, index, clip }) => {
        const p = t.prompts[index];
        return (
          <article key={t.id + index}>
            <div className="iv-take">
              <button
                type="button"
                className="iv-watch"
                aria-expanded={playing === clip}
                aria-label={ru ? "Посмотреть запись" : "Watch recording"}
                onClick={() => play(playing === clip ? undefined : clip)}
              >
                {playing === clip ? <X size={21} /> : <CirclePlay size={24} />}
                {duration(p.seconds)}
              </button>
              <div>
                <strong>
                  {p.name || p.text || (ru ? "Блок " : "Block ") + (index + 1)}
                </strong>
                <div className="iv-take-meta">
                  <span>{t.title || (ru ? "Без названия" : "Untitled")}</span>
                  <span>{vacancy(t.vacancy_id)}</span>
                  {t.draft && (
                    <span>{ru ? "Не опубликовано" : "Unpublished"}</span>
                  )}
                </div>
              </div>
              <div className="iv-actions">
                <Button onClick={() => edit(t, clip)}>
                  <Pencil size={16} />
                  {ru ? "Изменить" : "Edit"}
                </Button>
                <Button
                  aria-label={ru ? "Удалить запись" : "Delete recording"}
                  title={ru ? "Удалить запись" : "Delete recording"}
                  onClick={() => {
                    ask({ template: t, index });
                  }}
                >
                  <Trash2 size={16} />
                </Button>
              </div>
            </div>
            {playing === clip && (
              <Recording
                path={libraryPath + "/questions/" + clip}
                clip={clip}
              />
            )}
          </article>
        );
      })}
    </div>
  );
}

function LocalPreview({ file }: { file: Blob }) {
  const [src, source] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    source(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return src ? (
    <video className="iv-video" src={src} controls playsInline />
  ) : null;
}
function Editor({
  invite,
  latest,
  focusClip,
  value,
  jobs,
  close,
}: {
  value: InterviewTemplate;
  jobs: Job[];
  invite: (template: InterviewTemplate) => void;
  latest?: InterviewTemplate[];
  focusClip?: string;
  close: () => void;
}) {
  const ru = useI18n().language === "ru";
  const client = useQueryClient(),
    notice = useNotice();
  const [item, set] = useState(
    value.draft ? { ...value, active: true } : value,
  );
  const [prompts, update] = useState<EditPrompt[]>(() =>
    value.prompts.map((p) => ({ ...p, key: crypto.randomUUID() })),
  );
  const [busy, saveBusy] = useState(false);
  const [recording, record] = useState<string>();
  const [preview, show] = useState<string | undefined>(() =>
    focusClip ? prompts.find((p) => p.clip === focusClip)?.key : undefined,
  );
  const [correcting, setCorrecting] = useState(false);
  const locked = !!recording || correcting;
  const [dirty, mark] = useState(false);
  const [error, fail] = useState("");
  const [deleting, ask] = useState<Deletion>();
  const [stale, setStale] = useState(false);
  const [removed, setRemoved] = useState<string[]>([]);
  useEffect(() => {
    if (busy || !item.revision || !latest) return;
    const found = latest.find((t) => t.id === item.id);
    if (!found) {
      close();
      notice(ru ? "Интервью удалено" : "Interview deleted");
      return;
    }
    if (found.revision > item.revision) {
      if (
        item.prompts.some(
          (p) => p.clip && !found.prompts.some((q) => q.clip === p.clip),
        )
      ) {
        close();
        notice(
          ru ? "Запись удалена или заменена" : "Recording removed or replaced",
        );
      } else setStale(true);
    }
  }, [latest, item, busy]);
  const formRef = useRef<HTMLDivElement>(null);
  const [step, go] = useState(() =>
    Math.max(
      0,
      value.prompts.findIndex((p) => !!focusClip && p.clip === focusClip),
    ),
  );
  const bilingual = (russian: string, english: string) =>
    ru ? russian : english;
  const welcome = prompts[0].kind === "welcome";
  const questionCount = prompts.length - Number(welcome);
  const label = (i: number) =>
    prompts[i].kind === "welcome"
      ? bilingual("Приветствие", "Welcome")
      : bilingual("Блок ", "Block ") + (i + 1);
  const blank = prompts.findIndex(
    (p) =>
      !p.text.trim() &&
      !p.clip &&
      !p.file &&
      !(p.kind !== "welcome" && p.name?.trim()),
  );
  function move(to: number) {
    const next = [...prompts];
    [next[step], next[to]] = [next[to], next[step]];
    update(next);
    go(to);
    mark(true);
  }
  const revealBlockActions = useRef(false);
  function add() {
    revealBlockActions.current = true;
    update([...prompts, { text: "", seconds: 0, key: crypto.randomUUID() }]);
    go(prompts.length);
    mark(true);
  }
  useLayoutEffect(() => {
    if (revealBlockActions.current) {
      revealBlockActions.current = false;
      formRef.current
        ?.querySelector<HTMLElement>(".iv-prompt > .iv-actions")
        ?.scrollIntoView({ block: "nearest", behavior: "instant" });
      return;
    }
    formRef.current
      ?.querySelector<HTMLElement>(".iv-outline [aria-current]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [step, prompts.length]);
  useLayoutEffect(() => {
    if (error)
      formRef.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [error]);
  function exit() {
    if (
      !busy &&
      (!(dirty || locked) ||
        window.confirm(
          ru ? "Закрыть без сохранения?" : "Discard unsaved changes?",
        ))
    )
      close();
  }
  useEffect(() => {
    if (!dirty && !correcting) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, correcting]);
  function change(key: string, patch: Partial<EditPrompt>) {
    mark(true);
    update((prev) => prev.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  }
  async function save(inviteAfter = false) {
    if (busy || locked) return;
    if (!questionCount) {
      fail(
        bilingual(
          "Добавьте блок с вопросом для кандидата.",
          "Add a question for the candidate.",
        ),
      );
      return;
    }
    if (blank !== -1) {
      go(blank);
      fail(
        bilingual(
          "Добавьте видео или текст в блок.",
          "Add a video or text to the block.",
        ),
      );
      return;
    }
    saveBusy(true);
    fail("");
    try {
      const saved = await storeTemplate(item, prompts, false, removed);
      publishUpdate();
      await client.invalidateQueries({ queryKey: ["video-library"] });
      notice(ru ? "Интервью сохранено" : "Interview saved");
      close();
      if (inviteAfter) invite(saved);
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      saveBusy(false);
    }
  }
  return (
    <Modal
      className="iv-dialog iv-template"
      wide
      dismissible={!busy}
      title={
        item.revision
          ? ru
            ? "Изменить интервью"
            : "Edit interview"
          : ru
            ? "Создать интервью"
            : "Create interview"
      }
      onClose={exit}
    >
      <div
        ref={formRef}
        className="modal-body iv-form"
        onChange={() => mark(true)}
      >
        <fieldset disabled={busy}>
          <div className="iv-fields iv-basics">
            <label className="iv-optional">
              {bilingual("Название", "Title")}{" "}
              <span className="iv-hint">
                {bilingual("Необязательно", "Optional")}
              </span>
              <input
                value={item.title}
                maxLength={120}
                placeholder={ru ? "Название интервью" : "Interview title"}
                onChange={(e) => set({ ...item, title: e.target.value })}
              />
            </label>
            <div>
              <span>{ru ? "Вакансия" : "Vacancy"}</span>
              <Select
                value={item.vacancy_id}
                aria-label={ru ? "Вакансия" : "Vacancy"}
                onChange={(e) => {
                  mark(true);
                  set({ ...item, vacancy_id: e.target.value });
                }}
              >
                {jobs
                  .filter((j) => !j.archived || j.id === item.vacancy_id)
                  .map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.name}
                    </option>
                  ))}
              </Select>
            </div>
          </div>
          <details className="iv-options">
            <summary>{ru ? "Настройки" : "Settings"}</summary>
            <div className="iv-actions">
              <label className="iv-consent">
                <input
                  type="checkbox"
                  checked={item.preview}
                  onChange={(e) => set({ ...item, preview: e.target.checked })}
                />
                {ru
                  ? "Показывать ответ перед отправкой"
                  : "Allow answer preview"}
              </label>
              <label className="iv-consent">
                <input
                  type="checkbox"
                  checked={item.active}
                  onChange={(e) => set({ ...item, active: e.target.checked })}
                />
                {ru ? "Доступно для приглашений" : "Accept invitations"}
              </label>
            </div>
          </details>
          {stale && (
            <ErrorNotice>
              {ru
                ? "Интервью изменено. Откройте его заново."
                : "Interview changed. Reopen to edit."}
            </ErrorNotice>
          )}
          <ModalPresence>
            {deleting && (
              <DeleteDialog
                target={deleting}
                close={(removed) => {
                  ask(undefined);
                  if (removed) close();
                }}
              />
            )}
          </ModalPresence>
          <div className="iv-workbench">
            <nav
              className="iv-outline"
              aria-label={bilingual("Блоки интервью", "Interview blocks")}
            >
              {prompts.map((p, i) => {
                const Icon = p.kind === "welcome" ? Hand : MessageCircle;
                return (
                  <button
                    type="button"
                    key={p.key}
                    aria-current={i === step ? "step" : undefined}
                    disabled={locked}
                    onClick={() => {
                      go(i);
                      fail("");
                      show(p.clip || p.file ? p.key : undefined);
                    }}
                  >
                    <Icon size={16} />
                    <span>{p.name?.trim() || label(i)}</span>
                    {p.clip || p.file ? (
                      <small>{duration(p.seconds)}</small>
                    ) : null}
                  </button>
                );
              })}
              {prompts.length < 8 && (
                <button
                  type="button"
                  className="iv-new-block"
                  onClick={add}
                  disabled={locked}
                >
                  <Plus size={16} />
                  {bilingual("Добавить блок", "Add block")}
                </button>
              )}
            </nav>
            {prompts.map(({ text, clip, key, file, name, kind }, i) =>
              i !== step ? null : (
                <div className="iv-prompt" key={key}>
                  <div className="iv-line">
                    <strong>
                      {bilingual("Блок ", "Block ")}
                      {i + 1}
                    </strong>
                    {i === 0 && (
                      <div className="iv-segments">
                        {(["question", "welcome"] as const).map((v) => (
                          <button
                            type="button"
                            key={v}
                            aria-pressed={(kind || "question") === v}
                            disabled={locked}
                            onClick={() => {
                              change(key, { kind: v });
                              fail("");
                            }}
                          >
                            {v === "welcome"
                              ? bilingual("Приветствие", "Welcome")
                              : bilingual("Вопрос", "Question")}
                          </button>
                        ))}
                      </div>
                    )}
                    {prompts.length > 1 && (
                      <div className="iv-shift">
                        <Button
                          variant="ghost"
                          aria-label={bilingual("Выше", "Move up")}
                          disabled={locked || i <= Number(welcome)}
                          onClick={() => move(i - 1)}
                        >
                          <ArrowUp size={16} />
                        </Button>
                        <Button
                          variant="ghost"
                          aria-label={bilingual("Ниже", "Move down")}
                          disabled={
                            locked ||
                            i === prompts.length - 1 ||
                            kind === "welcome"
                          }
                          onClick={() => move(i + 1)}
                        >
                          <ArrowDown size={16} />
                        </Button>
                      </div>
                    )}
                    {prompts.length > 1 && (
                      <Button
                        variant="ghost"
                        aria-label={bilingual("Удалить блок", "Remove block")}
                        disabled={locked}
                        onClick={() => {
                          if (clip) {
                            if (
                              !window.confirm(
                                ru
                                  ? "При сохранении вопрос и видео будут удалены для всех. В выданных приглашениях останется только текст этого вопроса. Продолжить?"
                                  : "Saving removes this question and video for everyone. Existing invitations will keep the text of this question only. Continue?",
                              )
                            )
                              return;
                            setRemoved([...removed, clip]);
                          }
                          mark(true);
                          revealBlockActions.current = true;
                          go(Math.max(0, i - 1));
                          update(prompts.filter((p) => p.key !== key));
                        }}
                      >
                        <X size={16} />
                      </Button>
                    )}
                  </div>
                  {kind === "welcome" && (
                    <p className="iv-muted">
                      {bilingual(
                        "Кандидат увидит приветствие до вопросов. Отвечать на него не нужно.",
                        "Shown before the questions. No answer required.",
                      )}
                    </p>
                  )}
                  <input
                    aria-label={bilingual("Название блока", "Block title")}
                    placeholder={bilingual("Название блока", "Block title")}
                    maxLength={120}
                    value={name || ""}
                    onChange={(e) => change(key, { name: e.target.value })}
                  />
                  <textarea
                    aria-label={
                      bilingual("Текст блока ", "Block text ") + (i + 1)
                    }
                    maxLength={5000}
                    rows={3}
                    placeholder={
                      kind === "welcome"
                        ? bilingual("Текст приветствия", "Welcome message")
                        : bilingual(
                            "Вопрос или описание ситуации",
                            "Question or scenario",
                          )
                    }
                    value={text}
                    onChange={(e) => {
                      fail("");
                      change(key, { text: e.target.value });
                    }}
                  />
                  {recording === key ? (
                    <VideoRecorder
                      staff
                      deferred={!!item.revision && !item.draft}
                      onClose={() => record(undefined)}
                      save={async (file, seconds) => {
                        if (!item.revision || item.draft) {
                          saveBusy(true);
                          try {
                            const next = prompts.map((p) =>
                              p.key === key
                                ? { ...p, file, seconds, clip: null }
                                : p,
                            );
                            const draft = await storeTemplate(
                              item,
                              next,
                              true,
                              removed,
                            );
                            setRemoved([]);
                            publishUpdate();
                            set({
                              ...item,
                              id: draft.id,
                              revision: draft.revision,
                              draft: true,
                              prompts: draft.prompts,
                            });
                            update(
                              draft.prompts.map((p, index) => ({
                                ...p,
                                key: next[index].key,
                              })),
                            );
                            mark(false);
                            await client.invalidateQueries({
                              queryKey: ["video-library"],
                            });
                            notice(
                              ru
                                ? "Видео сохранено в разделе «Видео рекрутеров»"
                                : "Added to Recordings",
                            );
                          } catch (err) {
                            throw new Error(errorMessage(err));
                          } finally {
                            saveBusy(false);
                          }
                        } else {
                          change(key, { file, seconds, clip: null });
                        }
                        record(undefined);
                        show(key);
                      }}
                    />
                  ) : (
                    <div className="iv-actions">
                      <Button
                        variant={file || clip ? "secondary" : "primary"}
                        disabled={locked}
                        onClick={() => {
                          show(undefined);
                          record(key);
                        }}
                      >
                        <Video size={16} />
                        {file || clip
                          ? ru
                            ? "Перезаписать"
                            : "Retake"
                          : ru
                            ? "Записать видео"
                            : "Record video"}
                      </Button>
                      {(file || clip) && (
                        <>
                          <Button
                            disabled={locked}
                            aria-expanded={preview === key}
                            onClick={() =>
                              show(preview === key ? undefined : key)
                            }
                          >
                            <Eye size={16} />
                            {preview === key
                              ? ru
                                ? "Свернуть"
                                : "Hide"
                              : ru
                                ? "Посмотреть"
                                : "Watch"}
                          </Button>
                          <Button
                            variant="ghost"
                            aria-label={
                              ru ? "Убрать запись" : "Remove recording"
                            }
                            disabled={locked}
                            onClick={() => {
                              if (clip) {
                                if (
                                  dirty &&
                                  !window.confirm(
                                    ru
                                      ? "Закрыть без сохранения изменений и перейти к удалению записи?"
                                      : "Discard unsaved changes and proceed to deletion?",
                                  )
                                )
                                  return;
                                ask({
                                  template: item,
                                  index: item.prompts.findIndex(
                                    (p) => p.clip === clip,
                                  ),
                                });
                                return;
                              }
                              change(key, {
                                file: undefined,
                                clip: null,
                                seconds: 0,
                              });
                            }}
                          >
                            <Trash2 size={16} />
                          </Button>
                        </>
                      )}
                      {kind !== "welcome" && (
                        <AnswerLimit
                          seconds={prompts[i].answer_seconds}
                          disabled={locked || busy}
                          onChange={(seconds) =>
                            change(key, { answer_seconds: seconds })
                          }
                        />
                      )}
                    </div>
                  )}
                  {file && (
                    <p className="iv-pending-save" role="status">
                      {ru
                        ? "Нажмите «Сохранить», чтобы заменить запись и запустить расшифровку."
                        : "Select Save to replace the recording and start transcription."}
                    </p>
                  )}
                  {preview === key &&
                    (file ? (
                      <LocalPreview file={file} />
                    ) : clip ? (
                      <Recording
                        path={libraryPath + "/questions/" + clip}
                        key={clip}
                        onEditing={setCorrecting}
                        useText={(next) => {
                          if (
                            !text.trim() ||
                            window.confirm(
                              bilingual(
                                "Заменить текст блока расшифровкой?",
                                "Replace block text with this transcript?",
                              ),
                            )
                          )
                            change(key, { text: next });
                        }}
                        clip={clip}
                      />
                    ) : null)}
                </div>
              ),
            )}
          </div>
        </fieldset>
        {error && <ErrorNotice>{error}</ErrorNotice>}
      </div>
      <footer className="modal-footer">
        <span className="iv-footnote">
          {correcting ? (
            bilingual(
              "Сохраните текст расшифровки",
              "Save the transcript first",
            )
          ) : (
            <>
              {item.draft
                ? bilingual("Видео сохранено. ", "Video saved. ")
                : ""}
              {bilingual("Вопросов", "Questions")} {questionCount}
            </>
          )}
        </span>
        <Button onClick={exit} disabled={busy}>
          {ru ? "Отмена" : "Cancel"}
        </Button>
        <Button
          variant={item.active ? "secondary" : "primary"}
          busy={busy}
          disabled={locked || stale}
          onClick={() => void save()}
        >
          {ru ? "Сохранить" : "Save"}
        </Button>
        {item.active && (
          <Button
            variant="primary"
            disabled={locked || stale || busy}
            onClick={() => void save(true)}
          >
            {ru ? "Сохранить и пригласить" : "Save and invite"}
          </Button>
        )}
      </footer>
    </Modal>
  );
}

function Invitation({
  value,
  vacancy,
  close,
}: {
  value: InterviewTemplate;
  vacancy: string;
  close: () => void;
}) {
  const ru = useI18n().language === "ru";
  const [person, choose] = useState<Candidate>();
  const [link, send] = useState("");
  const [term, input] = useState("");
  const [q, search] = useState("");
  useEffect(() => {
    const t = setTimeout(() => search(term), 280);
    return () => clearTimeout(t);
  }, [term]);
  const candidates = useQuery({
    queryKey: ["video-people", value.vacancy_id, q],
    enabled: !person,
    gcTime: 0,
    queryFn: ({ signal }) =>
      request<{ items: Candidate[] }>(
        `/hr/vacancies/${value.vacancy_id}/candidates?sort=latest&page_size=20&q=${encodeURIComponent(q)}`,
        { signal },
      ),
  });
  return (
    <Modal
      className={"iv-dialog" + (link ? " rc-profile" : "")}
      wide
      title={person?.name || (ru ? "Кого пригласить" : "Invite a candidate")}
      onClose={close}
    >
      <div className="modal-body rc-profile-scroll">
        {person ? (
          link ? (
            <MailTab
              legacy={false}
              composeId={1}
              offer=""
              active
              candidate={person}
              vacancy={vacancy}
              invite={link}
            />
          ) : (
            <>
              <CandidateInterview
                candidateId={person.id}
                vacancyId={value.vacancy_id}
                templateId={value.id}
                onInvite={person.email ? send : undefined}
              />
              {!person.email && (
                <p>
                  {ru
                    ? "У кандидата нет email. Скопируйте ссылку или добавьте адрес в карточку."
                    : "No email. Copy the link or add an address to the candidate profile."}
                </p>
              )}
              <Button variant="ghost" onClick={() => choose(undefined)}>
                <ArrowLeft size={15} />
                {ru ? "Другой кандидат" : "Another candidate"}
              </Button>
            </>
          )
        ) : (
          <div className="iv-choose">
            <p>{[vacancy, value.title].filter(Boolean).join(" — ")}</p>
            <input
              value={term}
              onChange={(e) => input(e.target.value)}
              maxLength={200}
              placeholder={
                ru ? "Имя или email кандидата" : "Candidate name or email"
              }
            />
            {candidates.isError ? (
              <ErrorNotice retry={() => void candidates.refetch()}>
                {ru ? "Ошибка загрузки" : "Could not load candidates"}
              </ErrorNotice>
            ) : !candidates.data ? (
              <Loading layout="responses" />
            ) : !candidates.data.items.length ? (
              <p>{ru ? "Никого не нашли" : "No matches"}</p>
            ) : (
              candidates.data.items.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="iv-session"
                  disabled={q !== term}
                  onClick={() => choose(c)}
                >
                  <span>
                    <strong>{c.name}</strong>
                    <small>{c.email}</small>
                  </span>
                  <ArrowRight size={16} />
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
