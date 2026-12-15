import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BriefcaseBusiness,
  ContactRound,
  MessageCircle,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  Printer,
  Check,
} from "lucide-react";
import { request, download } from "../../lib/api";
import { ghlLink } from "../sales/GhlLinks";
import {
  type Item,
  type Report,
  type Text,
  fields,
  label,
  date,
  personName,
  duration,
  num,
  pct,
  partial,
} from "./model";

export function RecordItem({ h, r, s }: { h: Item; r: Report; s: Text }) {
  const link = (kind: "contact" | "conversation" | "opportunity", id: string) =>
    ghlLink(r.meta.location, kind, id);
  const topics: Record<string, string> = {
    price: s("Цена и бюджет", "Price and budget"),
    photos: s("Фотографии и размеры", "Photos and measurements"),
    appointment: s("Встреча", "Meeting"),
    brochure: s("Каталог и образцы", "Catalog and samples"),
    call: s("Звонок", "Phone call"),
    project: s("Детали проекта", "Project details"),
    pause: s("Возможная пауза", "Possible pause"),
    stop: s("Возможный отказ от связи", "Possible opt-out"),
  };
  return (
    <article className="cr-record">
      <div className="cr-heading">
        <strong>{h.name}</strong>
        <time>{date(h.at, s)}</time>
      </div>
      <div className="cr-line">
        {label(h.kind, s, r)} {h.delivery && " · " + h.delivery}{" "}
        {h.seconds > 0 && <b> · {duration(h.seconds)}</b>}
      </div>
      {h.text && <div className="cr-excerpt">{h.text}</div>}
      {h.context && (
        <p>
          {topics[h.context.topic] && <b>{topics[h.context.topic]} · </b>}
          {h.context.customer
            ? s(
                "Последним за период написал клиент",
                "Customer sent the last message in this period",
              )
            : s(
                "Последним за период написал менеджер",
                "Rep sent the last message in this period",
              )}{" "}
          · {date(h.context.at, s)}
        </p>
      )}
      {h.appointment && (
        <div>
          {s("По календарю", "Calendar")} · {date(h.appointment, s)}{" "}
          {h.host && " · " + personName(r, h.host, s)}
        </div>
      )}
      <p>
        {personName(r, h.actor, s)} · {label(h.basis, s, r)}
      </p>
      {h.deals.map((d) => (
        <div className="cr-deal" key={d.id}>
          <span>
            {d.stage} · {d.status}
            {h.deals.length > 1 ? " · " + d.name : ""}
          </span>
          <a
            href={link("opportunity", d.id)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <BriefcaseBusiness size={14} />
            {s("Сделка", "Opportunity")}
          </a>
        </div>
      ))}
      <div className="cr-links">
        {h.cid && (
          <a
            href={link("contact", h.cid)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ContactRound size={15} />
            {s("Контакт", "Contact")}
          </a>
        )}
        {h.thread && (
          <a
            href={link("conversation", h.thread)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle size={15} />
            {s("Переписка", "Conversation")}
          </a>
        )}
      </div>
    </article>
  );
}
export function Items({
  r,
  s,
  metric,
  person,
  query,
  userId,
}: {
  r: Report;
  s: Text;
  metric: string;
  person: string;
  query: string;
  userId: string;
}) {
  const [page, setPage] = useState(1),
    [term, setTerm] = useState("");
  const [q, search] = useState("");
  useEffect(() => {
    if (term === q) return;
    const t = setTimeout(() => {
      search(term);
      setPage(1);
    }, 180);
    return () => clearTimeout(t);
  }, [term, q]);
  const params = new URLSearchParams(query);
  params.set("metric", metric);
  params.set("person", person);
  params.set("page", String(page));
  params.set("q", q);
  const result = useQuery({
    queryKey: ["crm", userId, "items", params.toString()],
    queryFn: ({ signal }) =>
      request<{ total: number; items: Item[] }>(
        "/crm-reports/items?" + params,
        { signal },
        90000,
      ),
    staleTime: 10000,
  });
  const data = result.data;
  return (
    <>
      <div className="cr-list-tools">
        <label className="cr-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            placeholder={s("Клиент или фраза", "Client or text")}
            aria-label={s("Поиск", "Search")}
            maxLength={120}
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
            }}
          />
        </label>
        {data && <span>{num(data.total)}</span>}
      </div>
      <div
        className="cr-scroll"
        aria-busy={term !== q || result.isFetching}
        key={page + ":" + q}
      >
        {result.isError ? (
          <button className="cr-btn" onClick={() => result.refetch()}>
            {s("Повторить загрузку", "Retry")}
          </button>
        ) : !data || term !== q ? (
          <div className="cr-load" role="status">
            {s("Загружаем события…", "Loading events…")}
          </div>
        ) : !data.total ? (
          <div className="cr-empty">
            {s("Нет подходящих записей", "No matching records")}
          </div>
        ) : (
          data.items.map((h, i) => <RecordItem key={i} {...{ h, r, s }} />)
        )}
      </div>
      {data && term === q && data.total > 40 && (
        <div className="cr-pager">
          <button
            className="cr-btn"
            aria-label={s("Назад", "Previous")}
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          {page} / {Math.ceil(data.total / 40)}
          <button
            className="cr-btn"
            aria-label={s("Далее", "Next")}
            disabled={page * 40 >= data.total}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </>
  );
}
export function Method({ r, s }: { r: Report; s: Text }) {
  const m = r.meta;
  return (
    <div className="cr-scroll cr-method">
      <h3>{s("Синхронизация", "Synchronization")}</h3>
      <p>
        {s("Последняя проверка диалогов", "Last conversation check")} ·{" "}
        {m.last ? date(m.last, s) : "—"} NY
      </p>
      <p>
        {s("Архив диалогов", "Conversation archive")} ·{" "}
        {num(Math.max(0, m.scanned - m.pending))} / {num(m.scanned)}{" "}
        {m.complete ? "✓" : s("обнаруженных", "discovered")}.{" "}
        {s("Ждут обновления", "Pending updates")} · {num(m.messages)}
      </p>
      <p>
        {s("Календари", "Calendars")} ·{" "}
        {m.calendars
          ? s("история загружена", "history imported")
          : s("история неполная", "incomplete history")}
      </p>
      {!!m.gaps && (
        <p>
          {s(
            "Расхождение счётчика API с полученными строками",
            "API count discrepancy",
          )}{" "}
          · {m.gaps}
        </p>
      )}
      {!m.forms && (
        <p>
          {s(
            "Справочник полей ещё не загружен.",
            "Field definitions not ready.",
          )}
        </p>
      )}
      {m.errors.includes("storage") && (
        <p>
          {s(
            "Архив приостановлен для защиты свободного места.",
            "Archive paused to preserve disk space.",
          )}
        </p>
      )}
      {!!m.errors.length && (
        <p role="alert">
          {s("Задержка загрузки", "Data delayed")} · {m.errors.join(", ")}
        </p>
      )}
      <h3>{s("Как считаем", "Counting rules")}</h3>
      {[
        s(
          "По времени Нью-Йорка. Включены PIPELINE и Cheap Leads. Без фильтров по сделкам также видны диалоги без сделки. Исключены Recruiting, B2B, Investors и источники Verona.",
          "New York time. PIPELINE and Cheap Leads. Without deal filters, unlinked conversations are included. Recruiting, B2B, Investors and Verona sources are excluded.",
        ),
        s(
          "Исходящие — попытки звонка. Дозвон — уникальный контакт с исходящим completed или connected и положительной длительностью. Это техническое соединение. Голосовая почта с отдельным статусом исключена.",
          "Outbound calls are attempts. Reached counts distinct contacts with a completed or connected outbound call lasting over zero seconds. This is a technical connection. Explicit voicemail is excluded.",
        ),
        s(
          "Квалификация — первый известный вход сделки в QUALIFIED LEAD. Дата берётся из истории или из даты текущего этапа. Отметка без даты вынесена на проверку.",
          "Qualification is the first known entry into QUALIFIED LEAD, using history or the current stage timestamp. Undated flags go to review.",
        ),
        s(
          "После дозвона — уникальные контакты с однозначной сделкой, квалифицированные после соединения в том же периоде. Засчитываем последнему звонившему. Итоги по людям могут пересекаться.",
          "After connection counts distinct unambiguous contacts qualified after connecting in this period, attributed to the last caller. Contacts can overlap across people.",
        ),
        s(
          "Звонки и сообщения — по автору. Если автор перехода неизвестен, показан ответственный по доступной истории назначений. Ведущий встречи и создатель записи учитываются отдельно.",
          "Calls and messages use the event author. Stages without an author use the owner from available assignments. Meeting hosts and creators are separate.",
        ),
        s(
          "Проверка карточек использует текущее заполнение по одной из двух форм для сделок с активностью за период. Сигналы по тексту — повод проверить контекст. Карточки и рассылки не изменяются.",
          "Card checks use the current values of one of two forms for deals active in the period. Text signals are prompts for review. No cards or campaigns are modified.",
        ),
      ].map((x) => (
        <p key={x}>{x}</p>
      ))}
    </div>
  );
}

export function Share({
  r,
  s,
  query,
  period,
  person,
}: {
  r: Report;
  s: Text;
  query: string;
  period: string;
  person: string;
}) {
  const [state, set] = useState("");
  const t = r.totals;
  const summary = [
    "WallPanels · " + period + " · NY",
    person ? personName(r, person, s) : "",
    partial(r)
      ? s("Предварительно · данные неполные", "Preliminary · incomplete data")
      : "",
    "",
    ...[
      "leads",
      "calls",
      "connections",
      "reached",
      "qualified",
      "converted",
      "booked",
      "meeting",
      "attended",
      "messages",
      "waiting",
      "callback",
      "issues",
      "signals",
    ].map((k) => label(k, s, r) + " — " + num(t[k])),
    s("Конверсия", "Conversion") + " — " + pct(t.converted, t.reached),
    "",
    ...r.team.map(
      ({ id, metrics }) =>
        personName(r, id, s) +
        "\n" +
        fields.map((k) => label(k, s, r) + " " + num(metrics[k])).join(" · "),
    ),
  ].join("\n");
  async function act(copy: boolean) {
    try {
      if (copy) await navigator.clipboard.writeText(summary);
      else
        await download(
          "/crm-reports/export?" + query,
          "WallPanels CRM " + period + ".xlsx",
          { signal: AbortSignal.timeout(90000) },
        );
      set(copy ? "ok" : "");
    } catch {
      set("error");
    }
  }
  return (
    <>
      <div className="cr-share">
        <button className="cr-btn cr-primary" onClick={() => act(true)}>
          {state === "ok" ? <Check size={16} /> : <Copy size={16} />}
          {state === "ok"
            ? s("Скопировано", "Copied")
            : s("Копировать", "Copy")}
        </button>
        <button className="cr-btn" onClick={() => act(false)}>
          <FileSpreadsheet size={16} />
          Excel
        </button>
        <button className="cr-btn" onClick={() => window.print()}>
          <Printer size={16} />
          PDF
        </button>
      </div>
      {state === "error" && (
        <p role="alert">
          {s(
            "Не удалось сохранить. Повторите или выделите текст.",
            "Could not save. Retry or select the text.",
          )}
        </p>
      )}
      <pre className="cr-scroll cr-summary">{summary}</pre>
    </>
  );
}

export type View = { metric: string; person: string; bucket?: string };
export function Drawer({
  view,
  close,
  r,
  s,
  query,
  period,
  userId,
}: {
  view: View | null;
  close: () => void;
  r: Report;
  s: Text;
  query: string;
  period: string;
  userId: string;
}) {
  const bucket = view?.bucket;
  const range =
    bucket?.length === 13
      ? period + " · " + bucket.slice(-2) + ":00–" + bucket.slice(-2) + ":59"
      : bucket?.length === 10
        ? date(bucket, s, false)
        : bucket?.length === 7
          ? new Date(bucket + "-01T12:00:00Z").toLocaleDateString(
              s("ru-RU", "en-US"),
              { month: "long", year: "numeric", timeZone: "America/New_York" },
            )
          : period;
  const metric = view?.metric || "",
    person = view?.person || "";
  return (
    <Dialog.Root
      open={!!view}
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="cr-overlay" />
        <Dialog.Popup className="cr-drawer crm" aria-describedby={undefined}>
          <div className="cr-heading">
            <Dialog.Title>
              {metric === "method"
                ? s("Данные и расчёты", "Data and calculations")
                : metric === "report"
                  ? s("Отчёт за период", "Period report")
                  : label(metric, s, r)}
            </Dialog.Title>
            <Dialog.Close
              aria-label={s("Закрыть", "Close")}
              className="cr-close"
            >
              <X size={20} />
            </Dialog.Close>
          </div>
          <div className="cr-sub">
            {range} · NY {person && " · " + personName(r, person, s)}
          </div>
          {metric === "method" ? (
            <Method {...{ r, s }} />
          ) : metric === "report" ? (
            <Share {...{ r, s, query, period, person }} />
          ) : metric ? (
            <Items
              key={metric + person}
              {...{ r, s, metric, person, userId }}
              query={
                bucket ? query + "&bucket=" + encodeURIComponent(bucket) : query
              }
            />
          ) : null}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
