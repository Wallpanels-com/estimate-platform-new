import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Phone, RefreshCw, Sparkles } from "lucide-react";
import { request } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { date, label, duration, zone, type Text, type Report } from "./model";
import { CallReview } from "./CallReview";

type Evidence = {
  at: string;
  role: "client" | "sales" | "recording" | "automation" | "unknown";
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
type Page = { events: Evidence[]; before?: string; checked: string };
const day = (d: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(new Date(d));

export default function Brief({
  thread,
  cid,
  s,
  query,
  r,
  name,
  call,
  localHighlight,
}: {
  thread: string;
  cid: string;
  s: Text;
  query: string;
  r: Report;
  name: string;
  call?: string;
  localHighlight?: string;
}) {
  const { user } = useAuth();
  const [audio, setAudio] = useState("");
  const [older, setOlder] = useState<Page[]>([]);
  const [cursor, setCursor] = useState("");
  const [focus, select] = useState<number>();
  const params = new URLSearchParams(query);
  params.delete("bucket");
  params.delete("person");
  params.set("thread_id", thread);
  params.set("contact_id", cid);
  const suffix = params.toString();
  const load = (before: string, signal: AbortSignal) =>
    request<Page>(
      "/crm-reports/history?" +
        suffix +
        (before ? "&before=" + encodeURIComponent(before) : ""),
      { signal, cache: "no-store" },
      30000,
    );
  const history = useQuery({
    queryKey: ["crm", "history", user?.id, suffix],
    queryFn: ({ signal }) => load("", signal),
    retry: false,
    staleTime: 8000,
    gcTime: 120000,
    refetchInterval:
      Date.parse(params.get("last")!) - Date.parse(params.get("first")!) >
      90 * 86400000
        ? 90000
        : 20000,
  });
  const previous = useQuery({
    queryKey: ["crm", "history", user?.id, suffix, cursor],
    queryFn: ({ signal }) => load(cursor, signal),
    enabled: !!cursor,
    retry: false,
    gcTime: 60000,
    staleTime: 60000,
    refetchOnWindowFocus: false,
  });
  const scroll = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ top: number; height: number }>();
  useEffect(() => {
    if (cursor && previous.data) {
      setOlder((old) => [previous.data!, ...old]);
      setCursor("");
    }
  }, [cursor, previous.data]);
  const before = (older[0] || history.data)?.before;
  const events = [
    ...new Map(
      [...older.flatMap((p) => p.events), ...(history.data?.events || [])].map(
        (e) => [e.ref, e],
      ),
    ).values(),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const latest = events.at(-1)?.ref;

  const wasNearBottom = useRef(true);
  const latestShown = useRef<string>();
  useEffect(() => {
    const el = scroll.current;
    if (!el || !latest) return;
    if (anchor.current && !cursor) {
      el.scrollTop =
        anchor.current.top + el.scrollHeight - anchor.current.height;
      anchor.current = undefined;
    } else if (
      !latestShown.current ||
      (latestShown.current !== latest && wasNearBottom.current)
    ) {
      el.scrollTop = el.scrollHeight;
    }
    latestShown.current = latest;
  }, [latest, cursor, older]);

  const summary = useQuery({
    queryKey: ["crm", "brief", user?.id, suffix, s("ru", "en"), audio],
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
      (e) => !e.automated && e.role !== "automation" && e.role !== "unknown",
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
        {s("Источник", "Source")} · {date(event.at, s)}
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
  const time = (at: string) =>
    new Date(at).toLocaleTimeString(s("ru-RU", "en-US"), {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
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
      <button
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
          : s("Кратко о клиенте · ИИ", "Summarize with AI")}
      </button>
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
                {s("События для разбора", "Events reviewed")} ·{" "}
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
                  {who(source)} · {date(source.at, s)}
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
              {date(e.at, s)} ·{" "}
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
      <div className="cr-live-head">
        <strong>{s("Переписка в CRM", "CRM conversation")}</strong>
        <span>{history.data?.checked && time(history.data.checked)}</span>
        <button
          className="cr-btn"
          disabled={history.isFetching}
          aria-label={s("Обновить переписку", "Refresh chat")}
          onClick={() => void history.refetch()}
        >
          <RefreshCw size={14} />
        </button>
      </div>
      {history.isError && (
        <p role="alert">
          {s(
            "CRM не ответила. Обновите переписку.",
            "CRM did not respond. Refresh the conversation.",
          )}
        </p>
      )}
      {history.isLoading && (
        <p role="status">
          {s("Загружаем переписку…", "Loading conversation…")}
        </p>
      )}
      {history.data && (
        <>
          {before && (
            <button
              className="cr-btn cr-previous"
              disabled={!!cursor && !previous.isError}
              onClick={() => {
                if (cursor) {
                  void previous.refetch();
                  return;
                }
                if (scroll.current)
                  anchor.current = {
                    top: scroll.current.scrollTop,
                    height: scroll.current.scrollHeight,
                  };
                setCursor(before);
              }}
            >
              {previous.isError
                ? s("Повторить загрузку", "Retry")
                : cursor
                  ? s("Загружаем…", "Loading…")
                  : s("Предыдущие сообщения", "Earlier messages")}
            </button>
          )}
          <div
            className="cr-chat"
            ref={scroll}
            onScroll={(e) => {
              const el = e.currentTarget;
              wasNearBottom.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 85;
            }}
            tabIndex={0}
            aria-label={s("История общения", "Chat history")}
          >
            {!events.length && (
              <p>
                {s(
                  "В этой части переписки нет доступных сообщений.",
                  "No available messages on this page.",
                )}
              </p>
            )}
            {events.map((event, i) => {
              const d = day(event.at);
              const out = d < params.get("first")! || d > params.get("last")!;
              const callEvent = event.role === "recording";
              const analyzed =
                !stale && data?.events.find((e) => e.ref === event.ref);
              const transcript =
                event.transcript ||
                (analyzed && !analyzed.missing && analyzed.audio
                  ? analyzed.text
                  : "");
              return (
                <div key={event.ref}>
                  {(!i || day(events[i - 1].at) !== d) && (
                    <div className="cr-chat-day">
                      {date(event.at, s, false)}
                      {out && s(" · вне периода", " · outside period")}
                    </div>
                  )}
                  <div
                    className="cr-bubble"
                    data-side={
                      event.automated || event.role === "automation"
                        ? "system"
                        : event.outbound
                          ? "right"
                          : "left"
                    }
                  >
                    <div>
                      <strong>
                        {callEvent && <Phone size={14} />} {who(event)}
                      </strong>
                      {!callEvent && <span>{event.channel}</span>}
                      <time>{time(event.at)}</time>
                    </div>
                    {callEvent && (
                      <p>
                        {event.delivery && label(event.delivery, s, r)}{" "}
                        {!!event.seconds && duration(event.seconds)}
                      </p>
                    )}
                    {event.text && <p>{event.text}</p>}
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
                            <FileText size={14} /> {s("Вложение", "Attachment")}{" "}
                            {i + 1}
                          </>
                        )}
                      </a>
                    ))}
                    {event.voice && (
                      <audio controls preload="none" src={event.voice} />
                    )}
                    {event.audio && callEvent && event.ref !== call && (
                      <CallReview
                        id={event.ref}
                        cid={cid}
                        query={query}
                        s={s}
                      />
                    )}
                    {event.ref === call && (
                      <small>
                        {s(
                          "Запись доступна над перепиской",
                          "Recording controls above chat",
                        )}
                      </small>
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
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
