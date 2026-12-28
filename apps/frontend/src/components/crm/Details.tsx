import { Loading } from "../PulseLoading";
import "./dialogue.css";
import { Initials, InboxRow, activityName } from "./InboxRow";
import Brief from "./Brief";
import { useAuth } from "../../lib/auth";
import Share from "./Share";
import { CallReview } from "./CallReview";
import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BriefcaseBusiness,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
} from "../StudioIcons";
import { ContactRound, MessageCircle } from "lucide-react";
import { request } from "../../lib/api";
import { ghlLink } from "../sales/GhlLinks";
import {
  type Item,
  type Report,
  type Text,
  label,
  date,
  timeHint,
  personName,
  duration,
  elapsed,
  today,
  num,
} from "./model";

export function RecordItem({
  h,
  r,
  s,
  query,
  selected = false,
  conversation = false,
  review,
}: {
  selected?: boolean;
  conversation?: boolean;
  review?: () => void;
  h: Item;
  r: Report;
  s: Text;
  query: string;
}) {
  const preview = useAuth().user?.crm_reports_enabled === true;
  const [localHighlight, setHighlight] = useState("");
  const advice: Record<string, string> = {
    missing: s(
      "Заполните отмеченные поля в сделке.",
      "Fill in the missing fields on the deal.",
    ),
    flag_missing: s(
      "Проверьте отметку QUALIFIED в сделке.",
      "Check the QUALIFIED field on the deal.",
    ),
    date_missing: s(
      "Сверьте дату квалификации с историей этапов.",
      "Verify the qualification date against stage history.",
    ),
    skipped: s(
      "Сверьте квалификацию с историей сделки.",
      "Verify qualification in the deal history.",
    ),
    unassigned: s(
      "Назначьте ответственного за сделку.",
      "Assign a deal owner.",
    ),
    no_reason: s(
      "Укажите причину закрытия сделки.",
      "Record why the deal was closed.",
    ),
  };
  const issues = h.kind.split("|").filter((k) => advice[k]);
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
    !["system", "unknown"].includes(h.basis) && h.actor && h.actor !== "unknown"
      ? personName(r, h.actor, s)
      : "";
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
        : label(h.basis, s, r);
  const last = h.last_call;
  const event = conversation
    ? activityName(h, s)
    : h.kind === "current"
      ? s("Карточка сделки", "Deal details")
      : label(h.kind, s, r);
  const recording = (h.call_ref || last?.ref) && (
    <CallReview
      key={h.call_ref || last?.ref}
      id={h.call_ref || last!.ref}
      onHighlight={setHighlight}
      cid={h.cid}
      query={query}
      s={s}
    />
  );
  const facts = (
    <dl className="cr-facts">
      {selected &&
        h.deals.length === 1 &&
        deal.name &&
        deal.name !== h.name && (
          <>
            <dt>{s("Сделка", "Opportunity")}</dt>
            <dd>{deal.name}</dd>
          </>
        )}
      {selected && h.deals.length === 1 && deal.pipeline && (
        <>
          <dt>{s("Воронка", "Pipeline")}</dt>
          <dd>{deal.pipeline}</dd>
        </>
      )}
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
        (!actor || deal.owner !== h.actor) &&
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
          <dt>
            {h.deals.length > 1
              ? d.name || s("Сделка", "Opportunity")
              : s("Этап", "Stage")}
          </dt>
          <dd>
            <span>{d.stage}</span>
            <small className="studio-tag" data-state={d.status}>
              {status(d.status)}
            </small>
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
  );
  return (
    <article
      className="cr-record"
      data-conversation={conversation || undefined}
    >
      <div className="cr-record-title">
        {selected && <Initials name={h.name} />}
        <strong>{h.name}</strong>
        <time>{date(h.at, s)}</time>
      </div>
      <div className="cr-line">
        <span>{event}</span>
        {h.delivery && <span>{label(h.delivery, s, r)}</span>}
        {conversation &&
          h.direction &&
          !["CALL", "VOICEMAIL"].includes(h.kind) && (
            <span>
              {h.direction === "inbound"
                ? s("От клиента", "From customer")
                : h.basis === "system"
                  ? s("Автоматизация", "Automation")
                  : s("Исходящее", "Outgoing")}
            </span>
          )}
        {h.seconds > 0 && (
          <b>{selected ? elapsed(h.seconds, s) : duration(h.seconds)}</b>
        )}
      </div>
      {!conversation &&
        h.text &&
        !(selected && h.checks && issues.includes("missing")) && (
          <div className="cr-excerpt">{h.text}</div>
        )}
      {selected && issues.length > 0 && (
        <div className="cr-next">
          {issues.map((k) => (
            <p key={k}>{advice[k]}</p>
          ))}
        </div>
      )}
      {selected && h.checks && (issues.length > 0 || isCurrent) && (
        <ul className="cr-check-fields">
          {h.checks.map((f, i) => (
            <li key={i} data-filled={f.filled}>
              <span>{f.label}</span>
              <b>
                {f.filled
                  ? s("Заполнено", "Complete")
                  : s("Не указано", "Missing")}
              </b>
            </li>
          ))}
        </ul>
      )}
      {conversation ? (
        <details className="cr-contact-info">
          <summary>
            {s("Карточка клиента", "Client details")}
            {deal?.stage && (
              <span className="cr-contact-stage">{deal.stage}</span>
            )}
          </summary>
          {facts}
        </details>
      ) : (
        facts
      )}
      {!selected && recording}
      <div className="cr-links">
        {preview && review && (
          <button className="cr-btn" onClick={review}>
            {s("Разобрать", "Review")}
          </button>
        )}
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
      {selected && recording}
      {preview && selected && h.thread && h.cid && (
        <Brief
          key={JSON.stringify([h.thread, h.cid, query])}
          thread={h.thread}
          cid={h.cid}
          s={s}
          query={query}
          r={r}
          name={h.name}
          localHighlight={localHighlight}
        />
      )}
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
  initial = "",
}: {
  initial?: string;
  r: Report;
  s: Text;
  metric: string;
  person: string[];
  query: string;
  userId: string;
}) {
  const preview = useAuth().user?.crm_reports_enabled === true;
  const [chosen, pick] = useState(initial);
  const [compact, setCompact] = useState(
    () => window.matchMedia("(max-width: 760px)").matches,
  );
  const [reading, setReading] = useState(!!initial);
  const back = useRef<HTMLButtonElement>(null);
  const inbox = useRef<HTMLDivElement>(null);
  const showingDetail = compact && reading;
  useEffect(() => {
    const media = window.matchMedia("(max-width: 760px)");
    const update = () => setCompact(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    if (showingDetail) back.current?.focus({ preventScroll: true });
  }, [showingDetail]);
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
  const refresh = useRef(false);
  const result = useQuery({
    queryKey: ["crm", userId, "items", params.toString()],
    queryFn: ({ signal }) => {
      const suffix = refresh.current ? "&refresh=true" : "";
      refresh.current = false;
      return request<{ total: number; items: Item[] }>(
        "/crm-reports/items?" + params + suffix,
        { signal, cache: "no-store" },
        90000,
      );
    },
    staleTime: 8000,
    refetchOnWindowFocus: params.get("last") === today(),
    refetchInterval:
      preview && params.get("last") === today()
        ? Date.parse(params.get("last")!) - Date.parse(params.get("first")!) >
          90 * 86400000
          ? 90000
          : metric === "dialogs"
            ? 10000
            : 16000
        : false,
  });
  const data = result.data;
  const keyFor = (h: Item) =>
    ["dialogs", "waiting", "longest"].includes(metric)
      ? [h.cid, h.thread].join(":")
      : recordKey(h);
  const current =
    data?.items.find((h) => keyFor(h) === chosen) || data?.items[0];
  // Keep a single highlight inside the scroll container. The browser can
  // retarget its current transition without delaying the next conversation.
  const selection = useRef<HTMLDivElement>(null);
  const searching = term !== q;
  useLayoutEffect(() => {
    const list = inbox.current;
    const marker = selection.current;
    const row = list?.querySelector<HTMLButtonElement>(
      'button[aria-pressed="true"]',
    );
    if (!list || !row || !marker || compact || searching) return;
    const align = () => {
      const top = row.offsetTop;
      const height = row.offsetHeight;
      if (!height) return;
      if (marker.style.height) marker.dataset.ready = "true";
      marker.style.transform = `translateY(${top}px)`;
      marker.style.height = `${height}px`;
    };
    align();
    if (typeof ResizeObserver === "undefined") return;
    // Rows before the selection may wrap as fonts load or the drawer resizes.
    const observer = new ResizeObserver(align);
    list
      .querySelectorAll("button")
      .forEach((button) => observer.observe(button));
    return () => observer.disconnect();
  }, [current, data, compact, searching]);
  useEffect(() => {
    if (!preview || !data) return;
    if (page > 1 && !data.items.length)
      setPage(Math.max(1, Math.ceil(data.total / 40)));
    if (current && keyFor(current) !== chosen) pick(keyFor(current));
  }, [data, preview, current, chosen, page]);
  function returnToList() {
    setReading(false);
    requestAnimationFrame(() =>
      inbox.current
        ?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
        ?.focus(),
    );
  }

  return (
    <>
      {showingDetail && (
        <button ref={back} className="cr-return" onClick={returnToList}>
          <ChevronLeft size={18} />
          {s("К списку", "Back to list")}
        </button>
      )}
      <div className="cr-list-tools" hidden={showingDetail}>
        <label className="cr-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            placeholder={
              preview
                ? s("Поиск", "Search")
                : s("Клиент или фраза", "Client or text")
            }
            aria-label={s("Поиск", "Search")}
            maxLength={120}
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
            }}
          />
        </label>
        {data && (
          <span>
            {preview ? <>{s("Всего", "Total")} </> : null}
            {num(data.total)}
          </span>
        )}
        {preview && data && (
          <button
            className="cr-btn"
            disabled={result.isFetching}
            onClick={() => {
              refresh.current = true;
              void result.refetch();
            }}
          >
            {s("Обновить", "Refresh")}
          </button>
        )}
      </div>
      {result.isError && data && (
        <p role="alert">
          {s(
            "Обновление не удалось. Показаны последние данные.",
            "Update failed. Showing the previous results.",
          )}
        </p>
      )}
      <div
        className={preview ? "cr-scroll cr-split" : "cr-scroll"}
        data-detail={showingDetail || undefined}
        aria-busy={term !== q || result.isFetching}
        key={page + ":" + q}
      >
        {result.isError && !data ? (
          <button className="cr-btn" onClick={() => result.refetch()}>
            {s("Повторить загрузку", "Retry")}
          </button>
        ) : !data || term !== q ? (
          <Loading
            label={s("Загружаем события…", "Loading events…")}
            layout="dialogues"
          />
        ) : !data.total ? (
          <div className="cr-empty">
            {s("Нет подходящих записей", "No matching records")}
          </div>
        ) : preview && current ? (
          <>
            <div
              ref={inbox}
              className="cr-inbox"
              aria-label={s("События отчёта", "Report events")}
            >
              {!compact && (
                <div className="cr-selection" ref={selection} aria-hidden />
              )}
              {data.items.map((h, i) => (
                <InboxRow
                  key={keyFor(h) + (metric === "dialogs" ? "" : ":" + i)}
                  {...{ h, r, s, metric }}
                  selected={keyFor(h) === keyFor(current)}
                  choose={() => {
                    pick(keyFor(h));
                    setReading(true);
                  }}
                />
              ))}
            </div>
            {(!compact || reading) && (
              <div className="cr-selected" key={keyFor(current)}>
                <RecordItem
                  selected
                  conversation={metric === "dialogs"}
                  h={current}
                  {...{ r, s, query }}
                />
              </div>
            )}
          </>
        ) : (
          data.items.map((h, i) => (
            <RecordItem
              key={h.cid + h.at + h.kind + i}
              {...{ h, r, s, query }}
            />
          ))
        )}
      </div>
      {!showingDetail && data && term === q && data.total > 40 && (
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
      <dl className="cr-facts">
        <dt>{s("Последняя проверка сделок", "Last opportunity check")}</dt>
        <dd>{m.deals_checked ? date(m.deals_checked, s) : "—"}</dd>
        <dt>{s("Последняя проверка диалогов", "Last conversation check")}</dt>
        <dd>{m.last ? date(m.last, s) : "—"}</dd>
        <dt>{s("Архив диалогов", "Conversation archive")}</dt>
        <dd>
          {num(Math.max(0, m.scanned - m.pending))} / {num(m.scanned)}{" "}
          {m.complete ? "✓" : s("обнаруженных", "discovered")}
        </dd>
        <dt>{s("Ждут обновления", "Pending updates")}</dt>
        <dd>{num(m.messages)}</dd>
        <dt>{s("Календари", "Calendars")}</dt>
        <dd>
          {m.calendars
            ? s("история загружена", "history imported")
            : s("история неполная", "incomplete history")}
        </dd>
        {!!m.gaps && (
          <>
            <dt>
              {s(
                "Расхождение счётчика API с полученными строками",
                "API count discrepancy",
              )}
            </dt>
            <dd>{num(m.gaps)}</dd>
          </>
        )}
      </dl>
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
          {s("Задержка загрузки", "Data delayed")} <b>{m.errors.join(", ")}</b>
        </p>
      )}
      <h3>{s("Как считаем", "Counting rules")}</h3>
      {[
        s(
          "Границы дней и часы графика — по Нью-Йорку. Время событий — на вашем устройстве. «Все воронки» учитывает доступные воронки CRM и контакты без сделки. Для Recruiting нужен доступ к рекрутингу. Клиенты Verona исключены.",
          "Calendar days and chart hours use New York time. Events use device time. All pipelines includes accessible CRM pipelines and contacts without a deal. Recruiting requires recruitment access. Verona contacts are excluded.",
        ),
        s(
          "В переписках одна строка на диалог. Сверху — последняя активность за период, включая звонки и заметки. Справа открывается вся доступная история, даже если она началась раньше.",
          "One row per conversation, newest activity in the period first, including calls and notes. Opening a conversation shows available history even before the period.",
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

export const recordKey = (h: Item) =>
  [h.cid, h.at, h.ref, h.kind, h.deals[0]?.id, h.actor].join(":");
export type View = {
  metric: string;
  person: string[];
  bucket?: string;
  initial?: string;
};
export function Drawer({
  view: active,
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
  const preview = useAuth().user?.crm_reports_enabled === true;
  // Keep the same contents until Base UI has finished fading the popup.
  const lastView = useRef(active);
  useLayoutEffect(() => {
    if (active) lastView.current = active;
  }, [active]);
  const view = active ?? lastView.current;
  const bucket = view?.bucket;
  const range =
    bucket?.length === 13
      ? period + ", " + bucket.slice(-2) + ":00–" + bucket.slice(-2) + ":59"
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
      open={!!active}
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="cr-overlay" />
        <Dialog.Popup
          className={
            "cr-drawer crm" +
            (preview && !["method", "report"].includes(metric)
              ? " cr-pilot"
              : "") +
            (metric === "report" ? " studio-report" : "")
          }
          aria-describedby={undefined}
        >
          <div className="cr-heading">
            <Dialog.Title>
              {metric === "method"
                ? s("Данные и расчёты", "Data and calculations")
                : metric === "report"
                  ? s("Предпросмотр отчёта", "Report preview")
                  : label(metric, s, r)}
            </Dialog.Title>
            <Dialog.Close
              aria-label={s("Закрыть", "Close")}
              className="cr-close"
              data-tooltip="off"
            >
              <X size={20} />
            </Dialog.Close>
          </div>
          {metric !== "report" && (
            <div className="cr-sub">
              <span>{range}</span>
              <span>{timeHint(s)}</span>
              {person.length > 0 && (
                <span>
                  {person.map((id) => personName(r, id, s)).join(", ")}
                </span>
              )}
            </div>
          )}
          {metric === "method" ? (
            <Method {...{ r, s }} />
          ) : metric === "report" ? (
            <Share {...{ r, s, query, period, person }} />
          ) : metric ? (
            <Items
              key={metric + person}
              initial={view?.initial}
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
