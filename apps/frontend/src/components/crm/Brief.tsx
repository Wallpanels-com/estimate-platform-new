import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, MessagesSquare } from "lucide-react";
import { request } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { date, type Text } from "./model";

type Evidence = {
  at: string;
  role: "client" | "sales" | "recording";
  text: string;
  missing?: boolean;
  voice?: string;
  ref: string;
};
type Analysis = {
  status: "ready" | "insufficient" | "unavailable";
  current: string;
  stage?: string;
  proof?: number;
  reason?: string;
  summary?: { text: string; id: number }[];
  events: Evidence[];
  more: boolean;
};
export default function Brief({
  thread,
  cid,
  s,
  query,
}: {
  thread: string;
  cid: string;
  s: Text;
  query: string;
}) {
  const [show, toggle] = useState(false);
  const { user } = useAuth();
  const lang = s("ru", "en");
  const suffix =
    query +
    "&" +
    new URLSearchParams({ thread_id: thread, contact_id: cid, lang });
  const { data, isError, refetch } = useQuery({
    queryKey: ["crm", "brief", user?.id, suffix],
    queryFn: ({ signal }) =>
      request<Analysis>(
        "/crm-reports/brief?" + suffix,
        { signal, cache: "no-store" },
        125000,
      ),
    enabled: show,
    retry: false,
    staleTime: 60000,
    gcTime: 120000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const role = {
    client: s("Клиент", "Client"),
    sales: s("Менеджер", "Sales"),
    recording: s("Запись", "Recording"),
  };
  const [focus, select] = useState<number>();
  function cite(id: number) {
    return (
      <button
        className="cr-cite"
        onClick={() => select(id === focus ? undefined : id)}
        aria-pressed={id === focus}
        aria-label={s("Показать источник ", "Show source ") + id}
      >
        {id}
      </button>
    );
  }
  function evidence(event: Evidence, index: number) {
    return (
      <div className="cr-evidence" key={event.ref}>
        <strong>
          {index}. {role[event.role]}
        </strong>{" "}
        <time>{date(event.at, s)}</time>
        {event.text && <p>{event.text}</p>}
        {event.voice && <audio controls preload="none" src={event.voice} />}
        {event.missing && (
          <small>{s("Аудио не разобрано", "Audio not analyzed")}</small>
        )}
      </div>
    );
  }
  return (
    <div className="cr-review cr-brief">
      <button
        aria-expanded={show}
        onClick={() => toggle(!show)}
        title={s(
          "Разобрать сообщения и доступное аудио в Groq",
          "Analyze messages and available audio with Groq",
        )}
      >
        <MessagesSquare size={16} />
        {s("Сводка ИИ и история", "AI summary and history")}
        <ChevronDown size={14} />
      </button>
      {show && (
        <div className="cr-brief-body">
          {isError ? (
            <button className="cr-btn" onClick={() => void refetch()}>
              {s("Повторить загрузку", "Retry")}
            </button>
          ) : !data ? (
            <p role="status">
              {s(
                "Проверяем сообщения и записи…",
                "Reviewing messages and audio…",
              )}
            </p>
          ) : (
            <>
              <small>
                {s(
                  "Последние события в CRM, независимо от периода отчёта",
                  "Recent CRM history, regardless of report dates",
                )}
              </small>
              {data.status === "ready" ? (
                <p>
                  {data.summary?.map(({ text, id }, i) => (
                    <span key={i}>
                      {text} {cite(id)}{" "}
                    </span>
                  ))}
                </p>
              ) : (
                <p>
                  {data.status === "insufficient"
                    ? s(
                        "Недостаточно данных для выводов.",
                        "Insufficient evidence for a summary.",
                      )
                    : s(
                        "Нет подтверждённой сводки. Проверьте историю.",
                        "No verified summary. Review the history.",
                      )}
                </p>
              )}
              {data.stage && data.proof && (
                <div className="cr-recommend">
                  <strong>{s("Проверить этап", "Review stage")}</strong>
                  <div>
                    {data.current} → {data.stage}
                  </div>
                  {data.reason} {cite(data.proof)}
                </div>
              )}
              {focus &&
                data.events[focus - 1] &&
                evidence(data.events[focus - 1], focus)}
              {data.events.some((e) => e.missing) && (
                <small>
                  {s(
                    "Часть аудио не вошла в разбор.",
                    "Some audio was excluded from the analysis.",
                  )}
                </small>
              )}
              {data.events.length > 0 && (
                <details>
                  <summary>
                    {s("История", "History")} ({data.events.length}
                    {data.more ? "+" : ""})
                  </summary>
                  {data.events.map((e, i) => evidence(e, i + 1))}
                </details>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
