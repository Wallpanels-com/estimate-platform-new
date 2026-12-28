import { Loading } from "../PulseLoading";
import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Phone, RefreshCw, Sparkles, StickyNote } from "lucide-react";
import { request } from "../../lib/api";
import { reportScope } from "./reportQuery";
import { useAuth } from "../../lib/auth";
import {
  date,
  label,
  duration,
  zone,
  clock as time,
  calendarDay,
  type Text,
  type Report,
} from "./model";
import { ghlLink } from "../sales/GhlLinks";
import { CallReview } from "./CallReview";

import {
  ActivityRow,
  ChatText,
  useConversation,
  type Activity,
} from "./Conversation";

type Evidence = {
  activity?: Activity;
  reaction?: boolean;
  subject?: string;
  unavailableFiles?: number;
  openOriginal?: boolean;
  at: string;
  role:
    | "client"
    | "sales"
    | "recording"
    | "automation"
    | "unknown"
    | "activity"
    | "note";
  text: string;
  outbound?: boolean;
  automated?: boolean;
  delivery?: string;
  channel?: string;
  seconds?: number;
  actor?: string;
  missing?: boolean;
  reason?: string;
  voice?: string;
  audio?: boolean;
  playable?: boolean;
  transcript?: string;
  files?: string[];
  ref: string;
};
type Analysis = {
  status: "ready" | "insufficient" | "unavailable";
  current: string;
  through?: string;
  stage?: string;
  proof?: number;
  reason?: string;
  summary?: { text: string; id: number }[];
  events: Evidence[];
  more: boolean;
};

const nyDay = new Intl.DateTimeFormat("sv-SE", { timeZone: zone });
const day = (d: string) => nyDay.format(new Date(d));

export default function Brief({
  thread,
  cid,
  s,
  query,
  r,
  name,
  localHighlight,
}: {
  thread: string;
  cid: string;
  s: Text;
  query: string;
  r: Report;
  name: string;
  localHighlight?: string;
}) {
  const { user } = useAuth();
  const [audio, setAudio] = useState("");
  const [focus, select] = useState<number>();
  const params = new URLSearchParams(query);
  params.delete("bucket");
  params.delete("person");
  params.set("thread_id", thread);
  params.set("contact_id", cid);
  const suffix = params.toString();
  const history = useConversation<Evidence>(suffix);
  const events = history.data?.events || [];
  const [filter, setFilter] = useState("all");
  const visible = filter === "all" ? events : events.filter(event => event.role === filter);
  const scroll = useRef<HTMLDivElement>(null);
  const latest = visible.at(-1)?.ref;
  const [unseen, notify] = useState(false);
  const near = useRef(true);
  const last = useRef<string>();
  const anchor = useRef<{ id: string; offset: number }>();
  function remember(el: HTMLDivElement) {
    near.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (near.current) {
      anchor.current = undefined;
      notify(false);
      return;
    }
    const top = el.getBoundingClientRect().top;
    const first = Array.from(el.children).find(
      (row) => row.getBoundingClientRect().bottom > top,
    ) as HTMLElement | undefined;
    if (first?.dataset.ref)
      anchor.current = {
        id: first.dataset.ref,
        offset: first.getBoundingClientRect().top - top,
      };
  }
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !latest) return;
    if (near.current) el.scrollTop = el.scrollHeight;
    else {
      if (anchor.current) {
        const row = Array.from(el.children).find(
          (r) => (r as HTMLElement).dataset.ref === anchor.current?.id,
        );
        if (row)
          el.scrollTop +=
            row.getBoundingClientRect().top -
            el.getBoundingClientRect().top -
            anchor.current.offset;
      }
      if (last.current && last.current !== latest) notify(true);
    }
    last.current = latest;
  }, [events, latest, filter]);

  // Keep the newest message in view on rotation or after the layout settles.
  // Never interrupt someone scrolling up through earlier messages.
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !latest || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (near.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [latest]);

  const summary = useQuery({
    queryKey: [
      "crm",
      "brief",
      user && reportScope(user),
      suffix,
      s("ru", "en"),
      audio,
    ],
    queryFn: ({ signal }) =>
      request<Analysis>(
        "/crm-reports/brief?" +
          suffix +
          "&lang=" +
          s("ru", "en") +
          (audio ? "&audio_ref=" + encodeURIComponent(audio) : ""),
        { signal, cache: "no-store" },
        125000,
      ),
    enabled: false,
    retry: false,
    gcTime: 120000,
  });
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    if (requested) {
      setRequested(false);
      void summary.refetch();
    }
  }, [requested, summary.refetch]);
  function analyze(ref = "") {
    setAudio(ref);
    select(undefined);
    setRequested(true);
  }
  const data = summary.data;
  const newest = events
    .filter(
      (e) =>
        !e.activity &&
        !e.reaction &&
        !e.automated &&
        e.role !== "note" &&
        e.role !== "automation" &&
        e.role !== "unknown",
    )
    .at(-1);
  const stale = !!(
    data &&
    newest &&
    Date.parse(newest.at) >
      Date.parse(data.through || data.events.at(-1)?.at || "1970-01-01")
  );
  function cite(id: number) {
    const event = data?.events[id - 1];
    if (!event) return null;
    return (
      <button
        className="cr-cite"
        onClick={() => select(id === focus ? undefined : id)}
        aria-pressed={id === focus}
      >
        {s("Источник", "Source")} <time>{date(event.at, s)}</time>
      </button>
    );
  }
  function who(e: Evidence) {
    if (e.automated || e.role === "automation")
      return s("Автоматизация", "Automation");
    if (e.role === "recording")
      return e.outbound == null
        ? s("Звонок", "Call")
        : e.outbound
          ? s("Исходящий звонок", "Outbound call")
          : s("Входящий звонок", "Incoming call");
    if (e.role === "client") return name;
    return e.actor && r.people[e.actor] && r.people[e.actor] !== "—"
      ? r.people[e.actor]
      : e.role === "sales"
        ? s("Менеджер", "Manager")
        : s("Отправитель не указан", "Unknown sender");
  }
  const source = focus && data?.events[focus - 1];
  const status = summary.isFetching
    ? s(
        "Проверяем сообщения и доступные записи…",
        "Checking messages and recordings…",
      )
    : summary.isError
      ? s(
          "Не удалось получить разбор. Обновите переписку и повторите.",
          "Could not load analysis. Refresh the conversation and retry.",
        )
      : stale
        ? s(
            "После разбора появились новые события. Обновите сводку.",
            "New activity since analysis. Refresh the summary.",
          )
        : !data || data.status === "ready"
          ? ""
          : data.status === "unavailable"
            ? s(
                "Не удалось подтвердить выводы по переписке.",
                "The analysis could not be verified against messages.",
              )
            : !data.events.length
              ? s(
                  "В последних событиях нет доступных сообщений или разговоров.",
                  "No accessible messages or calls in recent activity.",
                )
              : !data.events.some((e) => e.role !== "sales" && e.text)
                ? s(
                    "Нет текста от клиента или расшифрованного разговора.",
                    "No customer text or transcribed conversation yet.",
                  )
                : s(
                    "В доступных сообщениях мало деталей о запросе клиента.",
                    "The available messages give too few details about the request.",
                  );
  return (
    <div className="cr-review cr-brief cr-dialogue">
      <div className="cr-live-head">
        <div className="cr-stream-filter" role="group" aria-label={s("Тип события", "Event type")}>
          {[
            ["all", s("Все", "All")],
            ["recording", s("Звонки", "Calls")],
            ["note", s("Заметки", "Notes")],
          ].map(([id, title]) => (
            <button key={id} type="button" aria-pressed={filter === id}
              onClick={() => {
                near.current = true;
                notify(false);
                setFilter(id);
              }}>
              {title}
            </button>
          ))}
        </div>
        <button
          className="cr-summary-action"
          disabled={summary.isFetching}
          onClick={() => analyze()}
          title={s(
            "По последним сообщениям и аудио в Groq",
            "Analyze recent messages and audio with Groq",
          )}
        >
          <Sparkles size={15} />
          {data
            ? s("Обновить сводку ИИ", "Refresh AI summary")
            : s("Сводка ИИ", "AI summary")}
        </button>
        <span>
          {history.data?.checked &&
            s("Проверено ", "Checked at ") + time(history.data.checked)}
        </span>
        <button
          className="cr-btn"
          disabled={history.isFetching}
          aria-label={s("Обновить переписку", "Refresh chat")}
          onClick={() => void history.refetch()}
        >
          <RefreshCw size={14} />
        </button>
      </div>
      {localHighlight && (
        <div className="cr-local">
          <strong>
            {s("Из расшифровки на устройстве", "From the local transcript")}
          </strong>
          <p>{localHighlight}</p>
        </div>
      )}
      {status ? (
        <p role="status">{status}</p>
      ) : (
        data && (
          <section className="cr-insight">
            {data.events.length > 0 && (
              <small>
                {s("События для разбора", "Events reviewed")} —{" "}
                {date(data.events[0].at, s, false)} –{" "}
                {date(data.events.at(-1)!.at, s, false)}
              </small>
            )}
            {data.summary?.map(({ id, text }, i) => (
              <div key={i}>
                <strong>
                  {i === 0
                    ? s("Запрос клиента", "Customer request")
                    : i === 2 && data.summary?.length === 3
                      ? s("Рекомендация", "Suggested action")
                      : s("По итогам общения", "Conversation highlights")}
                </strong>
                <p>{text}</p>
                {cite(id)}
              </div>
            ))}
            {data.stage && data.proof && (
              <div>
                <strong>
                  {s("Предположение ИИ об этапе", "Suggested stage for review")}
                </strong>
                <p>
                  {data.current} → {data.stage}
                </p>
                {data.reason} {cite(data.proof)}
              </div>
            )}
            {source && (
              <div className="cr-evidence">
                <strong>
                  {who(source)}, {date(source.at, s)}
                </strong>
                <p>{source.text}</p>
              </div>
            )}
          </section>
        )
      )}
      {data &&
        !summary.isFetching &&
        !summary.isError &&
        !stale &&
        data.events
          .filter((e) => e.missing)
          .map((e) => (
            <p className="cr-missing" key={e.ref}>
              {date(e.at, s)} —{" "}
              {e.reason === "not_requested"
                ? s(
                    "Запись не выбрана для автоматического разбора",
                    "Recording not selected for automatic review",
                  )
                : s(
                    "Не удалось получить расшифровку записи",
                    "Recording transcript unavailable",
                  )}
            </p>
          ))}
      {history.isError && (
        <p role="alert">
          {s(
            "CRM не ответила. Обновите переписку.",
            "CRM did not respond. Refresh the conversation.",
          )}
        </p>
      )}
      {history.isLoading && (
        <Loading label={s("Загружаем переписку…", "Loading conversation…")} layout="chat" />
      )}
      {history.data && (
        <>
          {history.partial ? (
            <button className="cr-btn cr-previous" onClick={history.refetch}>
              {s(
                "История загружена не полностью. Повторить",
                "History incomplete. Retry",
              )}
            </button>
          ) : (
            history.backfill && (
              <small role="status">
                {s(
                  "Загружаем предыдущие сообщения…",
                  "Loading earlier messages…",
                )}
              </small>
            )
          )}
          {unseen && (
            <button
              className="cr-btn cr-previous"
              onClick={() => {
                if (scroll.current) {
                  scroll.current.scrollTop = scroll.current.scrollHeight;
                  remember(scroll.current);
                }
              }}
            >
              {s("К новым сообщениям ↓", "New messages ↓")}
            </button>
          )}
          <div
            className="cr-chat"
            ref={scroll}
            onScroll={(e) => remember(e.currentTarget)}
            tabIndex={0}
            aria-label={s("История общения", "Chat history")}
          >
            {!visible.length && (
              <p>
                {filter !== "all" ? s("В загруженной истории нет таких событий.", "No matches in the loaded history.") : s(
                  "В этой части переписки нет доступных сообщений.",
                  "No available messages on this page.",
                )}
              </p>
            )}
            {visible.map((event, i) => {
              const d = day(event.at);
              const out = d < params.get("first")! || d > params.get("last")!;
              const callEvent = event.role === "recording";
              const note = event.role === "note";
              const analyzed =
                !stale && data?.events.find((e) => e.ref === event.ref);
              const transcript =
                event.transcript ||
                (analyzed && !analyzed.missing && analyzed.audio
                  ? analyzed.text
                  : "");
              return (
                <div key={event.ref} data-ref={event.ref}>
                  {(!i ||
                    calendarDay(visible[i - 1].at) !== calendarDay(event.at) ||
                    day(visible[i - 1].at) !== d) && (
                    <div className="cr-chat-day">
                      {date(event.at, s, false)}
                      {out && s(" (вне периода)", " (outside period)")}
                    </div>
                  )}
                  {event.activity ? (
                    <ActivityRow
                      event={event.activity}
                      time={time(event.at)}
                      location={r.meta.location}
                      s={s}
                    />
                  ) : (
                    <div
                      className="cr-bubble"
                      data-call={callEvent || undefined}
                      data-side={
                        note
                          ? "note"
                          : event.automated || event.role === "automation"
                            ? "system"
                            : event.outbound
                              ? "right"
                              : "left"
                      }
                    >
                      <div>
                        <strong>
                          {callEvent && <Phone size={14} />}
                          {note ? (
                            <>
                              <StickyNote size={14} aria-hidden />
                              {s("Внутренняя заметка", "Internal note")}
                            </>
                          ) : (
                            who(event)
                          )}
                        </strong>
                        {!callEvent && (
                          <span>
                            {note
                              ? who(event)
                              : event.reaction
                                ? s("Реакция", "Reaction")
                                : event.channel}
                          </span>
                        )}
                        <time>{time(event.at)}</time>
                      </div>
                      {callEvent && (
                        <p>
                          {event.delivery && label(event.delivery, s, r)}{" "}
                          {!!event.seconds && duration(event.seconds)}
                        </p>
                      )}
                      {event.subject && <strong>{event.subject}</strong>}
                      {event.text && <ChatText text={event.text} />}
                      {!callEvent &&
                        event.delivery &&
                        [
                          "failed",
                          "undelivered",
                          "canceled",
                          "cancelled",
                          "bounced",
                          "queued",
                          "scheduled",
                          "pending",
                          "sending",
                        ].includes(event.delivery) && (
                          <small>
                            {[
                              "queued",
                              "scheduled",
                              "pending",
                              "sending",
                            ].includes(event.delivery)
                              ? s("Ожидает отправки", "Pending delivery")
                              : s("Не доставлено", "Not delivered")}
                          </small>
                        )}
                      {(event.openOriginal || !!event.unavailableFiles) && (
                        <a
                          href={ghlLink(
                            r.meta.location,
                            "conversation",
                            thread,
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {note
                            ? s("Открыть заметку в CRM", "View note in CRM")
                            : event.openOriginal
                              ? s(
                                  "Открыть сообщение в CRM",
                                  "Open message in CRM",
                                )
                              : s("Вложения в CRM", "Attachments in CRM") +
                                " (" +
                                event.unavailableFiles +
                                ")"}
                        </a>
                      )}
                      {event.files?.map((url, i) => (
                        <a
                          href={url}
                          key={url}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          {/\.(png|jpe?g|webp|gif)$/i.test(
                            new URL(url).pathname,
                          ) ? (
                            <img
                              referrerPolicy="no-referrer"
                              src={url}
                              loading="lazy"
                              alt={s("Фото", "Photo") + " " + (i + 1)}
                            />
                          ) : (
                            <>
                              <FileText size={14} />{" "}
                              {s("Вложение", "Attachment")} {i + 1}
                            </>
                          )}
                        </a>
                      ))}
                      {event.voice && (
                        <audio controls preload="none" src={event.voice} />
                      )}
                      {(event.audio || event.playable) && callEvent && (
                        <CallReview
                          id={event.ref}
                          cid={cid}
                          query={query}
                          s={s}
                        />
                      )}
                      {event.audio && transcript && (
                        <details>
                          <summary>{s("Расшифровка", "Transcript")}</summary>
                          {transcript}
                        </details>
                      )}
                      {event.audio && (
                        <button
                          className="cr-btn"
                          disabled={summary.isFetching}
                          onClick={() => analyze(event.ref)}
                        >
                          {s(
                            "Сводка с этой записью",
                            "Summarize with this audio",
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
