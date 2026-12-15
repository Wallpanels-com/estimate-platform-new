import { CallReview } from "./CallReview";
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

export function RecordItem({
  h,
  r,
  s,
  query,
}: {
  h: Item;
  r: Report;
  s: Text;
  query: string;
}) {
  const link = (kind: "contact" | "conversation" | "opportunity", id: string) =>
    ghlLink(r.meta.location, kind, id);
  const status = (key: string) =>
    ({
      open: s("Открыта", "Open"),
      won: s("Выиграна", "Won"),
      lost: s("Проиграна", "Lost"),
      abandoned: s("Закрыта", "Abandoned"),
    })[key] || key;
  const owner = h.contact_owner;
  const actor =
    h.actor && h.actor !== "unknown" ? personName(r, h.actor, s) : "";
  const deal = h.deals[0];
  const topics: Record<string, string> = {
    price: s("Цена и бюджет", "Price and budget"),
    photos: s("Фотографии и размеры", "Photos and measurements"),
    appointment: s("Встреча", "Meeting"),
    brochure: s("Каталог и образцы", "Catalog and samples"),
    call: s("Звонок", "Phone call"),
    project: s("Детали проекта", "Project details"),
    pause: s("Пауза", "On hold"),
    stop: s("Отказ от связи", "Opt-out"),
  };
  const isCurrent = ["owner", "current"].includes(h.basis);
  const responsible = owner || deal?.owner;
  const primary = isCurrent
    ? s("Ответственный за сделку", "Deal owner")
    : h.basis === "creator"
      ? s("Создал запись", "Booked by")
      : h.basis === "author"
        ? s("Сотрудник", "Team member")
        : label(h.basis, s, r).replaceAll(" · ", ", ");
  const last = h.last_call;
  const event =
    h.kind === "current"
      ? s("Карточка сделки", "Deal details")
      : label(h.kind, s, r);
  return (
    <article className="cr-record">
      <div className="cr-record-title">
        <strong>{h.name}</strong>
        <time>{date(h.at, s)}</time>
      </div>
      <div className="cr-line">
        <span>{event}</span>
        {h.delivery && <span>{h.delivery}</span>}
        {h.seconds > 0 && <b>{duration(h.seconds)}</b>}
      </div>
      {h.text && <div className="cr-excerpt">{h.text}</div>}
      <dl className="cr-facts">
        {actor && (!isCurrent || deal?.owner || !owner) && (
          <>
            <dt>{primary}</dt>
            <dd>{actor}</dd>
          </>
        )}
        {owner &&
          (!actor ||
            actor !== personName(r, owner, s) ||
            (isCurrent && !deal?.owner)) && (
            <>
              <dt>{s("Владелец контакта", "Contact owner")}</dt>
              <dd>{personName(r, owner, s)}</dd>
            </>
          )}
        {!actor && !isCurrent && (
          <>
            <dt>{s("Автор события", "Event author")}</dt>
            <dd>
              {h.basis === "system"
                ? s("Автоматизация", "Automation")
                : s("В CRM не указан", "Not specified in CRM")}
            </dd>
          </>
        )}
        {!isCurrent &&
          deal?.owner &&
          deal.owner !== h.actor &&
          deal.owner !== owner && (
            <>
              <dt>{s("Ведёт сделку", "Deal owner")}</dt>
              <dd>{personName(r, deal.owner, s)}</dd>
            </>
          )}
        {isCurrent && !responsible && !actor && (
          <>
            <dt>{s("Ответственный", "Owner")}</dt>
            <dd>{s("Не назначен", "Unassigned")}</dd>
          </>
        )}
        {h.deals.map((d) => (
          <div className="cr-deal" key={d.id}>
            <dt>{h.deals.length > 1 ? d.name : s("Этап", "Stage")}</dt>
            <dd>
              <span>{d.stage}</span>
              <small>{status(d.status)}</small>
            </dd>
          </div>
        ))}
        {h.appointment && (
          <>
            <dt>{s("По календарю", "Scheduled for")}</dt>
            <dd>{date(h.appointment, s)}</dd>
            {h.host && (
              <>
                <dt>{s("Ведущий", "Host")}</dt>
                <dd>{personName(r, h.host, s)}</dd>
              </>
            )}
          </>
        )}
        {h.context && h.context.at !== h.at && (
          <>
            <dt>
              {h.context.customer
                ? s("Клиент написал", "Customer message")
                : s("Менеджер написал", "Rep message")}
            </dt>
            <dd>
              {topics[h.context.topic]} <time>{date(h.context.at, s)}</time>
            </dd>
          </>
        )}
        {last && (
          <>
            <dt>{s("Последнее соединение", "Last connection")}</dt>
            <dd>
              {last.actor !== "unknown" && personName(r, last.actor, s)}{" "}
              <time>{date(last.at, s)}</time> <b>{duration(last.seconds)}</b>
            </dd>
          </>
        )}
      </dl>
      {(h.call_ref || last?.ref) && (
        <CallReview
          key={h.call_ref || last?.ref}
          id={h.call_ref || last!.ref}
          cid={h.cid}
          query={query}
          s={s}
        />
      )}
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
        {h.deals.map((d, i) => (
          <a
            key={d.id}
            href={link("opportunity", d.id)}
            title={d.name}
            target="_blank"
            rel="noopener noreferrer"
          >
            <BriefcaseBusiness size={14} />
            {s("Сделка", "Opportunity")}
            {h.deals.length > 1 ? " " + (i + 1) : ""}
          </a>
        ))}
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
  person: string[];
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
  params.delete("person");
  person.forEach((id) => params.append("person", id));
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
          data.items.map((h, i) => (
            <RecordItem
              key={h.cid + h.at + h.kind + i}
              {...{ h, r, s, query }}
            />
          ))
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
          "Исходящие — попытки звонка. Соединение — исходящий звонок со статусом completed или connected и ненулевой длительностью. Считаем уникальные контакты с такими звонками. CRM иногда отмечает ответ голосовой почты как completed.",
          "Outbound calls are attempts. Connected contacts counts distinct contacts with a completed or connected outbound call lasting over zero seconds. This is a technical connection. Explicit voicemail is excluded.",
        ),
        s(
          "Квалификация — первый известный вход сделки в QUALIFIED LEAD. Дата берётся из истории или из даты текущего этапа. Отметка без даты вынесена на проверку.",
          "Qualification is the first known entry into QUALIFIED LEAD, using history or the current stage timestamp. Undated flags go to review.",
        ),
        s(
          "После соединения — уникальные контакты с однозначной сделкой, квалифицированные после соединения в том же периоде. Засчитываем последнему звонившему. Итоги по людям могут пересекаться.",
          "After connection counts distinct unambiguous contacts qualified after connecting in this period, attributed to the last caller. Contacts can overlap across people.",
        ),
        s(
          "Новые сделки учитываются по текущему ответственному. Звонки и сообщения — по автору. Если автор перехода неизвестен, показан ответственный по доступной истории назначений. Ведущий встречи и создатель записи учитываются отдельно.",
          "New deals use the current owner. Calls and messages use the event author. Stages without an author use the owner from available assignments. Meeting hosts and creators are separate.",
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
  person: string[];
}) {
  const [state, set] = useState("");
  const t = r.totals;
  const summary = [
    "WallPanels · " + period + " · NY",
    person.map((id) => personName(r, id, s)).join(", "),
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

export type View = { metric: string; person: string[]; bucket?: string };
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
    person = view?.person || [];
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
            {range} NY{" "}
            {person.length > 0 && (
              <span>{person.map((id) => personName(r, id, s)).join(", ")}</span>
            )}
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
