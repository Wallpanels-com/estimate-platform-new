import GmailConnect from "./GmailConnect";
import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Send,
  Check,
  Mail,
  FilePenLine,
  Paperclip,
  X,
  Download,
  CheckCheck,
  RefreshCw,
} from "lucide-react";
import { patch, post, request, errorMessage, download } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { Button, Field, Loading, ErrorNotice, useNotice } from "./ui";
import { useHRStatuses, statusLabel } from "../lib/hrStatuses";
import type { Candidate } from "../pages/HR";

import type { TextRun } from "../lib/employeePilot";
import { RichText } from "./TaskContent";
import { copyOutreach } from "../lib/outreachRich";
import type { ReviewResult } from "../lib/hrReview";
const RichTextEditor = lazy(() => import("./RichTextEditor"));
type Letter = {
  subject: string;
  body: string;
  formatting?: TextRun[][] | null;
};
const textOf = (lines: TextRun[][]) =>
  lines.map((line) => line.map((run) => run.text).join("")).join("\n");
const asLines = (body: string) =>
  body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((text) => (text ? [{ text }] : []));

function encoded(file: File) {
  return new Promise<{ name: string; data: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
    reader.onload = () =>
      resolve({ name: file.name, data: String(reader.result).split(",")[1] });
    reader.readAsDataURL(file);
  });
}
type Message = Letter & {
  attachments?: { name: string; size: number }[];
  files?: { name: string; size: number }[];
  seen?: boolean;
  id: string;
  recipient: string;
  actor: string;
  state: string;
  created_at: string;
};
type Inbox = {
  personal?: string | null;
  draft_revision: number;
  personal_format?: TextRun[][] | null;
  template_format?: TextRun[][] | null;
  sender: string;
  connected: boolean;
  can_reconnect: boolean;
  oauth_ready: boolean;
  host: string;
  template: (Letter & { revision: number }) | null;
  items: Message[];
  replies: Message[];
  inbox: boolean;
};
type History = {
  actor_name: string;
  created_at: string;
  action: string;
  fields: string[];
  status?: { before?: string; after?: string };
  id: string;
};
const path = "/hr/recruitment";
const when = (s: string) =>
  new Date(s).toLocaleString("ru-RU", {
    dateStyle: "medium",
    timeStyle: "short",
  });
const isSource = (link: string) =>
  /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+\/edit#gid=\d+(&range=A\d+)?$/.test(
    link,
  );

export function HistoryTab({ candidate: c }: { candidate: Candidate }) {
  const { language } = useI18n(),
    ru = language === "ru";
  const statuses = useHRStatuses();
  const history = useQuery({
    queryKey: ["candidate-events", c.id],
    queryFn: () => request<History[]>("/hr/candidates/" + c.id + "/history"),
    staleTime: 0,
  });
  const names: Record<string, string> = {
    status: "Статус",
    channel: "Источник",
    extra_statuses: "Дополнительные статусы",
    answers: "Анкета",
    score_overrides: "Уточнения HR",
    score: "Опыт и навыки",
    notes: "Заметки",
    name: "Имя",
    phone: "Телефон",
    email: "Email",
    priority: "Приоритет",
    hidden: "Видимость",
    telegram_username: "Telegram",
    location: "Местоположение",
  };
  return (
    <div className="rc-events">
      {history.isPending ? (
        <Loading layout="history" />
      ) : history.error ? (
        <ErrorNotice>{errorMessage(history.error)}</ErrorNotice>
      ) : (
        history.data.map((event) => (
          <div key={event.id}>
            <strong>
              {event.action === "create"
                ? ru
                  ? "Создана карточка"
                  : "Created"
                : event.fields
                    .filter(
                      (k) =>
                        !["updated_at", "updated_by", "version"].includes(k),
                    )
                    .map((k) =>
                      k === "status" && event.status?.after
                        ? [event.status.before, event.status.after]
                            .filter(Boolean)
                            .map((v) =>
                              statusLabel(statuses.data || [], v!, language),
                            )
                            .join(" → ")
                        : k === "score_overrides"
                          ? ru
                            ? names[k]
                            : "HR corrections"
                          : ru
                            ? names[k] || k
                            : k,
                    )
                    .join(", ") || (ru ? "Обновлено" : "Updated")}
            </strong>
            <span className="meta-parts">
              <span>{event.actor_name}</span><time>{when(event.created_at)}</time>
            </span>
          </div>
        ))
      )}
      {c.created_at && (
        <div>
          <strong>{ru ? "Источник" : "Source"}</strong>
          <span>
            {isSource(c.source) ? (
              <a href={c.source} target="_blank" rel="noopener noreferrer">
                Google Sheets <ArrowUpRight size={13} />
              </a>
            ) : (
              c.source
            )}{" "}
            <br /><time>{when(c.created_at)}</time>
          </span>
        </div>
      )}
    </div>
  );
}

function Conversation({
  sentId,
  messages,
  active,
  ru,
  sender,
  name,
  states,
  read,
  saveFile,
}: {
  sentId: string;
  messages: Message[];
  active: boolean;
  ru: boolean;
  sender: string;
  name: string;
  states: Record<string, string>;
  read: (id: string) => Promise<void>;
  saveFile: (id: string, index: number, name: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [marking, setMarking] = useState<string | null>(null);
  const last = messages.at(-1);
  useEffect(() => {
    const node = list.current;
    if (!node || !active) return;
    const sent = node.querySelector<HTMLElement>("[data-just-sent]");
    if (sent && sentId === last?.id) {
      sent.querySelector("footer")?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    const firstUnread = node.querySelector<HTMLElement>('[data-unread="true"]');
    node.scrollTop = firstUnread
      ? firstUnread.offsetTop - 12
      : node.scrollHeight;
  }, [active, last?.id, sentId]);
  if (!last) return null;
  return (
    <div
      className="mail-conversation"
      ref={list}
      tabIndex={0}
      role="region"
      aria-label={ru ? "Переписка" : "Conversation"}
    >
      {messages.map((m) => {
        const received = m.state === "received";
        const unread = received && !m.seen;
        const date = new Date(m.created_at);
        return (
          <article
            key={(received ? "in" : "out") + m.id}
            className="mail-entry"
            data-just-sent={sentId === m.id || undefined}
            data-direction={received ? "in" : "out"}
            data-unread={unread}
          >
            <header>
              <strong>{received ? name : m.actor || sender}</strong>
              <time dateTime={m.created_at}>
                {date.toLocaleString(ru ? "ru-RU" : "en-US", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
            </header>
            <div className="mail-subject">
              {m.subject || (ru ? "Без темы" : "No subject")}
            </div>
            {m.formatting?.length ? (
              <RichText description={m.formatting} />
            ) : (
              <p dir="auto">{m.body}</p>
            )}
            {m.attachments?.map((f, i) => (
              <span className="mail-file" key={i}>
                <Paperclip size={15} />
                {f.name} ({Math.ceil(f.size / 1024)} KB)
              </span>
            ))}
            {m.files?.map((f, i) => (
              <button
                className="mail-file"
                type="button"
                key={i}
                disabled={f.size > 20 * 1024 * 1024}
                onClick={() => saveFile(m.id, i, f.name)}
              >
                <Download size={15} />
                {f.name} ({Math.ceil(f.size / 1024)} KB)
              </button>
            ))}
            {unread ? (
              <button
                type="button"
                className="mail-read"
                disabled={marking !== null}
                onClick={async () => {
                  setMarking(m.id);
                  try {
                    await read(m.id);
                  } finally {
                    setMarking(null);
                  }
                }}
              >
                <CheckCheck size={16} />
                {ru ? "Отметить прочитанным" : "Mark as read"}
              </button>
            ) : (
              !received && (
                <footer data-state={m.state}>
                  {m.state === "sent" && <Check size={14} />}
                  {states[m.state]}
                </footer>
              )
            )}
          </article>
        );
      })}
    </div>
  );
}

export function MailTab({
  legacy,
  composeId,
  offer,
  candidate: c,

  vacancy,
  invite,
  active,
}: {
  candidate: Candidate;
  legacy: boolean;
  composeId: number;
  offer: string;

  vacancy: string;
  invite: string;
  active: boolean;
}) {
  const { language } = useI18n(),
    ru = language === "ru";
  const { user } = useAuth(),
    notify = useNotice();
  const client = useQueryClient();

  const url = path + "/mail/" + c.id;
  const inbox = useQuery({
    queryKey: ["hr-mail", user?.id, c.id],
    queryFn: () => request<Inbox>(url),
    enabled: active,
    refetchInterval: active ? 30000 : false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const [edit, setEdit] = useState(false),
    [draft, setDraft] = useState<Letter | null>(null),
    [template, setTemplate] = useState<(Letter & { revision: number }) | null>(
      null,
    );
  const [busy, setBusy] = useState(false),
    [reconnect, setReconnect] = useState(false),
    [problem, setProblem] = useState(""),
    [secret, setSecret] = useState("");
  const [sentId, setSentId] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const data = inbox.data;
  const [files, setFiles] = useState<File[]>([]);
  const usedInvite = useRef("");
  useEffect(() => {
    if (composeId) {
      setEdit(false);
    }
  }, [composeId]);

  const [linkOpen, setLinkOpen] = useState(false);
  // Subscribe to the open card's result. The mail tab must never launch a review.
  const review = useQuery<ReviewResult>({
    queryKey: ["hr-ai", c.id],
    queryFn: skipToken,
    enabled: false,
  }).data?.review;
  const fallback =
    (!review?.stale &&
      (ru
        ? review?.message_draft
        : review?.message_draft_en || review?.message_draft)) ||
    "";
  useEffect(() => {
    if (!active) {
      setSecret("");
      setReconnect(false);
    }
  }, [active]);
  const empty = {
    subject: "",
    body: "",
  };
  const saved: Letter = {
    ...(data?.template || empty),
    formatting: data?.template_format,
  };
  const personal = data?.personal != null;
  const formatted = personal ? data.personal_format : saved.formatting;
  const substitute = (s: string) =>
    s.replace(/\{(name|vacancy)\}/g, (_, field) =>
      field === "name" ? c.name : vacancy,
    );
  const messages = [...(data?.items ?? []), ...(data?.replies ?? [])].sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
  const previous = messages
    .filter((m) => m.state === "sent" || m.state === "received")
    .at(-1);
  const replySubject = previous?.subject
    ?.trim()
    .replace(/^(?:(?:re|ответ|відповідь)\s*:\s*)+/i, "")
    .trim();
  const body = data?.personal ?? (saved.body || (legacy ? "" : fallback));
  const personalized = formatted?.map((line) =>
    line
      .map((run) => ({ ...run, text: substitute(run.text) }))
      .filter((run) => run.text),
  );
  const normalize = (v: string) => v.trim().replace(/\s+/g, " ");
  const pendingText =
    personal &&
    !data.items.some(
      (m) =>
        m.state !== "failed" &&
        normalize(m.body) === normalize(substitute(body)),
    );
  const base: Letter =
    previous && !pendingText
      ? {
          subject: replySubject
            ? ("Re: " + replySubject).slice(0, 240)
            : vacancy,
          body: "",
        }
      : {
          subject:
            previous && replySubject
              ? ("Re: " + replySubject).slice(0, 240)
              : substitute(saved.subject) || (legacy ? "" : vacancy),
          body: personalized ? textOf(personalized) : substitute(body),
          formatting: personalized,
        };
  useEffect(() => {
    if (!active || !data || !invite || usedInvite.current === invite) return;
    usedInvite.current = invite;
    setEdit(false);

    setDraft((prev) => {
      const l = prev ?? base;
      if (l.body.includes(invite)) return l;
      const lines = l.body.trim()
        ? (l.formatting ?? asLines(l.body))
        : asLines((ru ? "Здравствуйте, " : "Hello ") + c.name + "!");
      const formatting = [
        ...lines,
        [],
        [{ text: ru ? "Видеоинтервью" : "Video interview" }],
        [{ text: invite, href: invite }],
      ];
      return { ...l, body: textOf(formatting), formatting };
    });
  }, [invite, !!data, active]);
  useEffect(() => {
    if (offer && data) {
      setDraft({ subject: base.subject, body: offer });
      setEdit(false);
    }
  }, [offer, !!data]);
  if (!data)
    return inbox.isError ? (
      <ErrorNotice retry={() => void inbox.refetch()}>
        {errorMessage(inbox.error)}
      </ErrorNotice>
    ) : (
      <Loading layout="editor" />
    );
  const letter = edit ? (template ?? saved) : (draft ?? base);
  const update = (changes: Partial<Letter>) => {
    const l = {
      subject: letter.subject,
      body: letter.body,
      formatting: letter.formatting,
      ...changes,
    };
    if (edit)
      setTemplate({
        ...l,
        revision: template?.revision ?? data.template?.revision ?? 0,
      });
    else setDraft(l);
  };
  const unchanged =
    letter.body === base.body &&
    JSON.stringify(letter.formatting ?? null) ===
      JSON.stringify(base.formatting ?? null);
  const formatPayload = letter.formatting?.some((line) =>
    line.some((r) => r.bold || r.italic || r.underline || r.href),
  )
    ? letter.formatting
    : null;
  const already = data.items.some(
    (m) =>
      m.state !== "failed" &&
      m.recipient?.toLowerCase() === c.email.toLowerCase() &&
      normalize(m.body) === normalize(letter.body),
  );
  const states: Record<string, string> = ru
    ? {
        received: "Входящее",
        sending: "Отправляется",
        sent: "Отправлено",
        failed: "Ошибка отправки",
        unknown: "Проверьте в почте",
      }
    : {
        received: "Incoming",
        sending: "Sending",
        sent: "Sent",
        failed: "Failed",
        unknown: "Check sent folder",
      };
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      await action();
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      await inbox.refetch();
      setBusy(false);
    }
  }
  return (
    <section className="rc-mail" aria-busy={busy}>
      <div className="mail-toolbar">
        <div className="mail-sender">
          <span className="contact-symbol mail">
            <Mail size={17} />
          </span>
          <div>
            <strong>{data.sender}</strong>
            <small>
              {data.inbox
                ? ru
                  ? "Приём подключён"
                  : "Inbox connected"
                : ru
                  ? "Приём не подключён"
                  : "Inbox disconnected"}
            </small>
          </div>
        </div>
        <div className="mail-controls">
          {data.connected && data.can_reconnect && (
            <Button
              disabled={busy}
              aria-expanded={reconnect}
              onClick={() => {
                setSecret("");
                setReconnect(!reconnect);
              }}
            >
              <RefreshCw size={15} />
              {reconnect
                ? ru
                  ? "Отмена"
                  : "Cancel"
                : ru
                  ? "Переподключить Gmail"
                  : "Reconnect Gmail"}
            </Button>
          )}
          <Button
            disabled={busy}
            onClick={() => {
              setProblem("");
              setEdit(!edit);
              if (!edit && !template)
                setTemplate({
                  ...saved,
                  revision: data.template?.revision ?? 0,
                });
            }}
          >
            <FilePenLine size={15} />
            {edit
              ? ru
                ? "К письму"
                : "Compose"
              : ru
                ? "Шаблон вакансии"
                : "Job template"}
          </Button>
        </div>
      </div>
      {(!data.connected || reconnect) && (
        <details
          className="rc-gmail"
          open={reconnect}
          onToggle={(event) => {
            if (!event.currentTarget.open) {
              setSecret("");
              setReconnect(false);
            }
          }}
        >
          <summary>
            {reconnect
              ? data.oauth_ready
                ? ru
                  ? "Переподключить Gmail"
                  : "Reconnect Gmail"
                : ru
                  ? "Новый пароль приложения"
                  : "New app password"
              : ru
                ? "Подключить Gmail"
                : "Connect Gmail"}
          </summary>
          <div className="rc-setup">
            {user?.can_manage_access ? (
              <>
                {data.oauth_ready ? (
                  <GmailConnect inline />
                ) : (
                  <>
                    <a
                      className="rc-feed"
                      href="https://myaccount.google.com/apppasswords"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {ru ? "Создать пароль приложения" : "Create app password"}{" "}
                      ↗
                    </a>
                    <Field
                      label={
                        ru
                          ? "Пароль приложения для " + data.host
                          : "App password for " + data.host
                      }
                    >
                      <input
                        type="password"
                        autoComplete="new-password"
                        placeholder="xxxx xxxx xxxx xxxx"
                        value={secret}
                        onChange={(e) => setSecret(e.target.value)}
                      />
                    </Field>
                    <Button
                      disabled={!secret || busy}
                      onClick={() =>
                        void run(async () => {
                          setSecret("");
                          await post(path + "/account", { secret });
                          setReconnect(false);
                          notify(ru ? "Почта подключена" : "Mailbox connected");
                        })
                      }
                    >
                      {ru ? "Подключить" : "Connect"}
                    </Button>
                  </>
                )}
              </>
            ) : ru ? (
              "Владелец платформы ещё не подключил почту."
            ) : (
              "Mailbox not connected."
            )}
          </div>
        </details>
      )}
      {!edit && (
        <Conversation
          sentId={sentId}
          messages={messages}
          active={active}
          ru={ru}
          sender={data.sender}
          name={c.name}
          states={states}
          read={async (id) => {
            try {
              await post(url + "/seen/" + id);
              await Promise.all([
                client.invalidateQueries({ queryKey: ["hr-replies"] }),
                inbox.refetch(),
              ]);
            } catch (err) {
              setProblem(errorMessage(err));
            }
          }}
          saveFile={(id, i, name) =>
            void download(url + "/files/" + id + "/" + i, name).catch((e) =>
              setProblem(errorMessage(e)),
            )
          }
        />
      )}
      <div
        className="mail-compose"
        ref={(node) => {
          if (node) node.inert = busy;
        }}
      >
        {!edit && (
          <div className="mail-to">
            <span>{ru ? "Кому" : "To"}</span>
            <strong>{c.email || (ru ? "Нет адреса" : "Missing email")}</strong>
          </div>
        )}
        {edit && (
          <span className="rc-hint">
            {ru
              ? "Для всех кандидатов этой вакансии. {name} — имя, {vacancy} — вакансия."
              : "For this vacancy. Use {name} and {vacancy}."}
          </span>
        )}
        <Field label={ru ? "Тема" : "Subject"}>
          <input
            value={letter.subject}
            maxLength={240}
            disabled={busy}
            onChange={(e) => update({ subject: e.target.value })}
          />
        </Field>
        {legacy ? (
          <Field
            label={
              edit
                ? ru
                  ? "Шаблон письма"
                  : "Template"
                : ru
                  ? "Сообщение"
                  : "Message"
            }
          >
            <textarea
              rows={7}
              maxLength={15000}
              value={letter.body}
              onChange={(e) =>
                update({ body: e.target.value, formatting: null })
              }
            />
          </Field>
        ) : (
          <Suspense fallback={<Loading layout="editor" />}>
            <RichTextEditor
              mail
              label={
                edit
                  ? ru
                    ? "Шаблон письма"
                    : "Template"
                  : ru
                    ? "Сообщение"
                    : "Message"
              }
              key={
                String(edit) +
                ":" +
                (edit
                  ? (template?.revision ?? data.template?.revision)
                  : data.template?.revision) +
                ":" +
                data.draft_revision
              }
              value={letter.formatting ?? asLines(letter.body)}
              onChange={(formatting) =>
                update({ formatting, body: textOf(formatting) })
              }
              setLinkOpen={setLinkOpen}
            />
          </Suspense>
        )}
        {!edit && (
          <div className="mail-attachments">
            <input
              type="file"
              multiple
              hidden
              ref={fileInput}
              disabled={busy}
              onChange={(e) => {
                const selected = [
                  ...files,
                  ...Array.from(e.target.files ?? []),
                ];
                e.target.value = "";
                if (
                  selected.length > 5 ||
                  selected.some((f) => !f.size || f.name.length > 180) ||
                  selected.reduce((size, f) => size + f.size, 0) >
                    8 * 1024 * 1024
                ) {
                  setProblem(
                    ru
                      ? "До 5 непустых файлов, всего до 8 МБ. Проверьте размер и имя."
                      : "Choose up to 5 non-empty files, 8 MB total. Check file names.",
                  );
                  return;
                }
                setFiles(selected);
                setProblem("");
              }}
            />
            <Button disabled={busy} onClick={() => fileInput.current?.click()}>
              <Paperclip size={16} />
              {ru ? "Прикрепить файл" : "Attach file"}
            </Button>
            <small>
              {ru ? "До 5 файлов, всего 8 МБ" : "Up to 5 files, 8 MB total"}
            </small>
            {files.map((file, i) => (
              <button
                type="button"
                key={i}
                className="mail-file"
                disabled={busy}
                aria-label={(ru ? "Убрать " : "Remove ") + file.name}
                onClick={() => {
                  setFiles(files.filter((_, index) => index !== i));
                  setProblem("");
                }}
              >
                {file.name}
                <X size={15} />
              </button>
            ))}
          </div>
        )}
        <div className="rc-row mail-actions">
          {edit ? (
            <Button
              variant="primary"
              busy={busy}
              disabled={
                linkOpen || !letter.subject.trim() || !letter.body.trim()
              }
              onClick={() =>
                void run(async () => {
                  if (
                    !window.confirm(
                      ru
                        ? "Заменить сообщение для всех кандидатов этой вакансии, включая личные варианты? Письма не отправятся."
                        : "Replace all messages for this vacancy, including personal drafts? No emails will be sent.",
                    )
                  )
                    return;
                  await post(path + "/template/" + c.vacancy_id, {
                    subject: letter.subject,
                    body: letter.body,
                    formatting: formatPayload,
                    revision:
                      template?.revision ?? data.template?.revision ?? 0,
                  });
                  void client.invalidateQueries({
                    queryKey: ["hr-outreach"],
                  });
                  void client.invalidateQueries({
                    queryKey: ["hr-vacancies"],
                  });
                  await inbox.refetch();
                  if (!previous) setDraft(null);
                  setTemplate(null);
                  setEdit(false);
                  notify(ru ? "Шаблон сохранён" : "Template saved");
                })
              }
            >
              {ru
                ? "Сохранить для всех по вакансии"
                : "Save for all candidates in this vacancy"}
            </Button>
          ) : (
            <>
              {!legacy && (
                <div className="rc-mail-tools">
                  <Button
                    disabled={busy || !letter.body.trim()}
                    onClick={async () => {
                      try {
                        await copyOutreach(letter.body);
                        notify(ru ? "Текст скопирован" : "Text copied");
                      } catch {
                        setProblem(
                          ru ? "Не удалось скопировать" : "Could not copy",
                        );
                      }
                    }}
                  >
                    {ru ? "Скопировать текст" : "Copy text"}
                  </Button>
                  <Button
                    disabled={
                      busy ||
                      linkOpen ||
                      !letter.body.trim() ||
                      (personal && unchanged) ||
                      !!letter.body.match(/\/(?:i|interview)#/i)
                    }
                    onClick={() =>
                      void run(async () => {
                        await patch(path + "/message/" + c.id, {
                          scope: "candidate",
                          body: letter.body,
                          formatting: formatPayload,
                          template_revision: data.template?.revision ?? 0,
                          revision: data.draft_revision,
                        });
                        notify(
                          ru
                            ? "Текст сохранён для кандидата"
                            : "Message saved for candidate",
                        );
                      })
                    }
                  >
                    {ru ? "Сохранить текст" : "Save text"}
                  </Button>
                </div>
              )}
              <span className="rc-hint">
                {already
                  ? ru
                    ? "Это письмо уже есть в истории"
                    : "Already in history"
                  : null}
              </span>
              <Button
                variant="primary"
                busy={busy}
                disabled={
                  linkOpen ||
                  !data.connected ||
                  !c.email ||
                  already ||
                  !letter.subject.trim() ||
                  !letter.body.trim() ||
                  normalize(letter.body) === normalize(substitute(empty.body))
                }
                onClick={() =>
                  void run(async () => {
                    const sent = await post<Message>(url, {
                      subject: letter.subject,
                      body: letter.body,
                      formatting: formatPayload,
                      recipient: c.email,
                      attachments: await Promise.all(files.map(encoded)),
                      version: c.version,
                    });
                    if (sent?.state === "sent" && sent.created_at) {
                      setSentId(sent.id);
                      client.setQueryData<Inbox>(
                        ["hr-mail", user?.id, c.id],
                        (prev) =>
                          prev && {
                            ...prev,
                            items: [
                              sent,
                              ...prev.items.filter(
                                (item) => item.id !== sent.id,
                              ),
                            ],
                          },
                      );
                    }
                    setFiles([]);
                    setDraft({
                      subject: letter.subject.match(/^re:/i)
                        ? letter.subject
                        : ("Re: " + letter.subject).slice(0, 240),
                      body: "",
                    });
                    notify(ru ? "Письмо отправлено" : "Sent");
                  })
                }
              >
                <Send size={15} />
                {ru ? "Отправить" : "Send"}
              </Button>
            </>
          )}
        </div>
      </div>
      {problem && <ErrorNotice>{problem}</ErrorNotice>}
    </section>
  );
}
