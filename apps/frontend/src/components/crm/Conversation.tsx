import { useEffect, useRef, useState } from "react";
import { BellOff, BriefcaseBusiness, CalendarDays, Info } from "lucide-react";
import { request } from "../../lib/api";
import { ghlLink } from "../sales/GhlLinks";
import type { Text } from "./model";

export type Activity = {
  kind?: string;
  title?: string;
  deal?: string;
  name?: string;
  pipeline?: string;
  stage?: string;
  previous?: string;
  oldStatus?: string;
  status?: string;
  channels?: string;
};
type Entry = { ref: string; at: string };
type Page<T> = {
  events: T[];
  before?: string;
  checked: string;
  incomplete?: boolean;
};

export function useConversation<T extends Entry>(suffix: string) {
  const [data, setData] = useState<Page<T>>();
  const [isError, error] = useState(false);
  const [isFetching, busy] = useState(false);
  const [partial, fail] = useState(false);
  const [backfill, loading] = useState(false);
  const refresh = useRef<() => void>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer = 0,
      archiveTimer = 0;
    let active = false,
      reading = false,
      started = false,
      failures = 0;
    let cursor = "",
      checked = "";
    const visited = new Set<string>();
    const entries = new Map<string, T>();
    let head = new Set<string>();
    const fetchPage = (before: string) =>
      request<Page<T>>(
        "/crm-reports/history?" +
          suffix +
          (before ? "&before=" + encodeURIComponent(before) : ""),
        { signal, cache: "no-store" },
        30000,
      );
    function merge(page: Page<T>, older: boolean) {
      // Retain rows pushed off page one by new replies, including during backfill.
      const overlap = page.events.some((e) => entries.has(e.ref));
      if (!older) {
        checked = page.checked;
        head = new Set(page.events.map((e) => e.ref));
        if (!page.before && !page.incomplete) entries.clear();
      }
      for (const e of page.events)
        if (!older || !head.has(e.ref)) entries.set(e.ref, e);
      if (
        older ||
        !started ||
        (!overlap && page.before && page.events.length) ||
        (!page.before && !page.incomplete)
      ) {
        if (!older) visited.clear();
        cursor = page.before || "";
        if (page.incomplete || visited.has(cursor)) {
          cursor = "";
          fail(true);
        } else fail(false);
      }
      started = true;
      setData({
        checked,
        events: [...entries.values()].sort(
          (a, b) => Date.parse(a.at) - Date.parse(b.at),
        ),
      });
    }
    async function earlier() {
      window.clearTimeout(archiveTimer);
      if (!cursor || reading || document.hidden || signal.aborted) return;
      reading = true;
      loading(true);
      const key = cursor;
      try {
        const page = await fetchPage(key);
        if (signal.aborted || key !== cursor) return;
        visited.add(key);
        merge(page, true);
        if (cursor) archiveTimer = window.setTimeout(earlier, 350);
      } catch {
        if (!signal.aborted) fail(true);
      } finally {
        reading = false;
        if (!signal.aborted) {
          loading(Boolean(cursor && visited.has(key)));
          if (key !== cursor && cursor && !visited.has(key)) void earlier();
        }
      }
    }
    async function latest(manual = false) {
      if (active || document.hidden || signal.aborted) return;
      window.clearTimeout(timer);
      active = true;
      busy(true);
      try {
        const page = await fetchPage("");
        if (signal.aborted) return;
        const prior = cursor;
        if (manual && !cursor) started = false;
        merge(page, false);
        failures = 0;
        error(false);
        if (cursor && (prior !== cursor || manual)) void earlier();
      } catch {
        if (!signal.aborted) {
          error(true);
          failures++;
        }
      } finally {
        active = false;
        if (!signal.aborted) {
          busy(false);
          timer = window.setTimeout(
            latest,
            Math.min(60000, 5000 * 2 ** failures),
          );
        }
      }
    }
    function visibility() {
      if (!document.hidden) {
        void latest();
        void earlier();
      }
    }
    refresh.current = () => void latest(true);
    document.addEventListener("visibilitychange", visibility);
    void latest();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.clearTimeout(archiveTimer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [suffix]);
  return {
    data,
    isError,
    isLoading: !data && !isError,
    isFetching,
    backfill,
    partial,
    refetch: () => refresh.current?.(),
  };
}

export function ActivityRow({
  event,
  time,
  location,
  s,
}: {
  event: Activity;
  time: string;
  location: string;
  s: Text;
}) {
  const kind = event.kind || "";
  const muted = kind === "contact_dnd_enabled";
  const Icon = event.deal
    ? BriefcaseBusiness
    : muted
      ? BellOff
      : kind.startsWith("appointment_")
        ? CalendarDays
        : Info;
  const title: Record<string, string> = {
    opportunity_created: s("Создана сделка", "Opportunity created"),
    opportunity_stage_updated:
      event.previous && event.previous !== event.stage
        ? s("Изменён этап сделки", "Stage changed")
        : s("Сделка обновлена", "Opportunity updated"),
    opportunity_status_updated: s(
      "Изменён статус сделки",
      "Opportunity status changed",
    ),
    opportunity_updated: s("Сделка обновлена", "Opportunity updated"),
    contact_dnd_enabled: s(
      "Включён запрет на сообщения",
      "Do not disturb enabled",
    ),
    contact_dnd_disabled: s(
      "Запрет на сообщения снят",
      "Do not disturb disabled",
    ),
    appointment_created: s("Создана встреча", "Appointment created"),
    appointment_updated: s("Встреча обновлена", "Appointment updated"),
    appointment_cancelled: s("Встреча отменена", "Appointment cancelled"),
  };
  const status = (key: string) =>
    ({
      open: s("Открыта", "Open"),
      won: s("Выиграна", "Won"),
      lost: s("Проиграна", "Lost"),
      abandoned: s("Закрыта", "Abandoned"),
    })[key] || key;
  return (
    <div className="cr-activity" data-muted={muted}>
      <Icon size={15} />
      <div>
        <strong>
          {title[kind] || event.title || s("Событие CRM", "CRM event")}
        </strong>
        {event.deal ? (
          <a
            href={ghlLink(location, "opportunity", event.deal)}
            target="_blank"
            rel="noopener noreferrer"
          >
            {event.name || s("Сделка", "Opportunity")}
          </a>
        ) : (
          event.name && <span>{event.name}</span>
        )}
        {event.channels && <span>{event.channels}</span>}
        {event.pipeline && <span>{event.pipeline}</span>}
        {event.stage && (
          <span>
            {event.previous &&
              event.previous !== event.stage &&
              event.previous + " → "}
            {event.stage}
          </span>
        )}
        {event.status && (
          <span>
            {event.oldStatus && status(event.oldStatus) + " → "}
            {status(event.status)}
          </span>
        )}
      </div>
      <time>{time}</time>
    </div>
  );
}

export function ChatText({ text }: { text: string }) {
  return (
    <p>
      {text.split(/(https?:\/\/[^\s<>"“”]+)/gi).map((part, i) =>
        i % 2 ? (
          <a key={i} target="_blank" rel="noopener noreferrer" href={part}>
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </p>
  );
}
