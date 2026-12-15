import GmailConnect from "./GmailConnect";
import { useState, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Send, Check, Mail, FilePenLine } from "lucide-react";
import { post, request, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { Button, Field, Loading, ErrorNotice, useNotice } from "./ui";
import { useHRStatuses, statusLabel } from "../lib/hrStatuses";
import type { Candidate } from "../pages/HR";

type Letter = { subject: string; body: string };
type Message = Letter & {
  id: string;
  recipient: string;
  actor: string;
  state: string;
  created_at: string;
};
type Inbox = {
  personal?: string | null;
  sender: string;
  connected: boolean;
  can_reconnect: boolean;
  oauth_ready: boolean;
  host: string;
  template: (Letter & { revision: number }) | null;
  items: Message[];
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
        <Loading />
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
                        : ru
                          ? names[k] || k
                          : k,
                    )
                    .join(" · ") || (ru ? "Обновлено" : "Updated")}
            </strong>
            <span>
              {event.actor_name} · {when(event.created_at)}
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
            · {when(c.created_at)}
          </span>
        </div>
      )}
    </div>
  );
}

export function MailTab({
  candidate: c,
  composeId,
  vacancy,
  invite,
  active,
  offer,
}: {
  candidate: Candidate;
  composeId: number;
  vacancy: string;
  invite: string;
  active: boolean;
  offer: string;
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
    [secret, setSecret] = useState(""),
    [compose, setCompose] = useState(false);
  const data = inbox.data;
  const usedInvite = useRef("");
  useEffect(() => {
    if (composeId) {
      setEdit(false);
      setCompose(true);
    }
  }, [composeId]);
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
  const saved = data?.template || empty;
  const substitute = (s: string) =>
    s.replace(/\{(name|vacancy)\}/g, (_, field) =>
      field === "name" ? c.name : vacancy,
    );
  const base = {
    subject: substitute(saved.subject),
    body: substitute(data?.personal ?? saved.body),
  };
  useEffect(() => {
    if (!active || !data || !invite || usedInvite.current === invite) return;
    usedInvite.current = invite;
    setEdit(false);
    setCompose(true);
    setDraft((prev) => {
      const l = prev ?? base;
      if (l.body.includes(invite)) return l;
      return {
        ...l,
        subject: l.subject || vacancy,
        body:
          (l.body.trim() || (ru ? "Здравствуйте, " : "Hello ") + c.name + "!") +
          "\n\n" +
          (ru ? "Видеоинтервью" : "Video interview") +
          "\n" +
          invite,
      };
    });
  }, [invite, !!data, active]);
  useEffect(() => {
    if (offer && data) {
      setDraft({ ...base, subject: base.subject || vacancy, body: offer });
      setCompose(true);
      setEdit(false);
    }
  }, [offer, !!data]);
  if (!data)
    return inbox.isError ? (
      <ErrorNotice retry={() => void inbox.refetch()}>
        {errorMessage(inbox.error)}
      </ErrorNotice>
    ) : (
      <Loading />
    );
  const letter = edit ? (template ?? saved) : (draft ?? base);
  const update = (changes: Partial<Letter>) => {
    const l = { subject: letter.subject, body: letter.body, ...changes };
    if (edit)
      setTemplate({
        ...l,
        revision: template?.revision ?? data.template?.revision ?? 0,
      });
    else setDraft(l);
  };
  const normalize = (v: string) => v.trim().replace(/\s+/g, " ");
  const already = data.items.some(
    (m) =>
      m.state !== "failed" &&
      m.recipient.toLowerCase() === c.email.toLowerCase() &&
      normalize(m.body) === normalize(letter.body),
  );
  const states: Record<string, string> = ru
    ? {
        sending: "Отправляется",
        sent: "Отправлено",
        failed: "Ошибка отправки",
        unknown: "Проверьте в почте",
      }
    : {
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
  const start =
    compose || edit || !data.items.some((x) => x.state !== "failed");
  return (
    <section className="rc-mail">
      <div className="rc-row">
        <span>
          <Mail size={16} />
          {data.sender} → {c.email || (ru ? "Нет адреса" : "Missing email")}
          {data.connected && data.can_reconnect && (
            <button
              type="button"
              className="rc-feed"
              aria-expanded={reconnect}
              disabled={busy}
              onClick={() => {
                setSecret("");
                setReconnect(!reconnect);
              }}
            >
              {reconnect
                ? ru
                  ? "Отмена"
                  : "Cancel"
                : ru
                  ? "Переподключить Gmail"
                  : "Reconnect Gmail"}
            </button>
          )}
        </span>
        <Button
          disabled={busy}
          onClick={() => {
            setProblem("");
            setEdit(!edit);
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
                          ? "Пароль приложения · " + data.host
                          : "App password · " + data.host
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
      {start ? (
        <>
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
              onChange={(e) => update({ subject: e.target.value })}
            />
          </Field>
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
              onChange={(e) => update({ body: e.target.value })}
            />
          </Field>
          <div className="rc-row">
            {edit ? (
              <Button
                variant="primary"
                busy={busy}
                disabled={!letter.subject.trim() || !letter.body.trim()}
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
                      revision:
                        template?.revision ?? data.template?.revision ?? 0,
                    });
                    void client.invalidateQueries({
                      queryKey: ["hr-outreach"],
                    });
                    void client.invalidateQueries({
                      queryKey: ["hr-vacancies"],
                    });
                    setDraft(null);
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
                    !data.connected ||
                    !c.email ||
                    already ||
                    !letter.subject.trim() ||
                    !letter.body.trim() ||
                    normalize(letter.body) === normalize(substitute(empty.body))
                  }
                  onClick={() =>
                    void run(async () => {
                      await post(url, {
                        subject: letter.subject,
                        body: letter.body,
                        recipient: c.email,
                        version: c.version,
                      });
                      setCompose(false);
                      setDraft(null);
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
        </>
      ) : (
        <div>
          <Button
            onClick={() => {
              setDraft({ ...base, body: already ? "" : base.body });
              setCompose(true);
            }}
          >
            {ru ? "Новое письмо" : "New message"}
          </Button>
        </div>
      )}
      {problem && <ErrorNotice>{problem}</ErrorNotice>}
      {data.items.map((m) => (
        <details key={m.id}>
          <summary>
            {m.state === "sent" && <Check size={14} />} {states[m.state]} ·{" "}
            {when(m.created_at)} · {m.subject}
          </summary>
          <span className="rc-hint">
            {m.actor} → {m.recipient}
          </span>
          <p>{m.body}</p>
        </details>
      ))}
    </section>
  );
}
