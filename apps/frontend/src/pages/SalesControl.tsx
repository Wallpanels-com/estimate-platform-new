import { useStudio } from "../components/studioContext";
import { Pair } from "../components/StableLabel";
import { PopupDetails } from "../components/Popup";
import { ChevronDown, Mail, MessageCircle, MessageSquare } from "lucide-react";
import {
  KanbanIcon,
  ChatsIcon,
  NoteIcon,
  PhoneIcon,
} from "@phosphor-icons/react";
import { useState, useDeferredValue } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams, Navigate } from "react-router-dom";
import {
  Activity,
  BriefcaseBusiness,
  Bot,
  BarChart3,
  Phone,
  ShieldCheck,
  Download,
  Search,
  AlertTriangle,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { request, download, errorMessage } from "../lib/api";
import { Button, ErrorNotice, Loading, ModalPresence } from "../components/ui";
import type {
  GhlRecord,
  Lookups,
  SalesStatus,
  Page,
  Review,
  Report,
} from "../components/sales/types";
import {
  useSalesText,
  when,
  userName,
  Pagination,
  Blank,
} from "../components/sales/shared";
import Select from "../components/Select";
import DateFilters from "../components/sales/DateFilters";
import ContactPanel from "../components/sales/ContactPanel";
import ReviewCard from "../components/sales/ReviewCard";
import Numbers from "../components/sales/Numbers";
import DealTable from "../components/sales/DealTable";
import ClientReports from "../components/sales/ClientReports";
import Reports from "../components/sales/Reports";
import PreEstimates from "../components/sales/PreEstimates";
import "./sales-control.css";

export default function SalesControl() {
  const { user } = useAuth();
  return user?.sales_control_enabled ? (
    <SalesWorkspace />
  ) : (
    <Navigate to="/" replace />
  );
}
function SalesWorkspace() {
  const studio = useStudio();
  const s = useSalesText();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") || "activity";
  const requested = Number(params.get("page"));
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  const [contact, setContact] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const q = useDeferredValue(params.get("q") || "");
  const update = (key: string, value: string) =>
    setParams((old) => {
      const n = new URLSearchParams(old);
      value ? n.set(key, value) : n.delete(key);
      if (key !== "page") n.delete("page");
      if (key === "pipeline") n.delete("stage");
      return n;
    });
  const lookup = useQuery({
    queryKey: ["sales", "lookups"],
    queryFn: ({ signal }) => request<Lookups>("/sales/lookups", { signal }),
    refetchInterval: 60000,
  });
  const health = useQuery({
    queryKey: ["sales", "status"],
    queryFn: ({ signal }) => request<SalesStatus>("/sales/status", { signal }),
    refetchInterval: 5000,
  });
  const filter = new URLSearchParams();
  for (const k of [
    "pipeline",
    "stage",
    "owner",
    "status",
    "source",
    "from_date",
    "to_date",
  ]) {
    if (params.get(k)) filter.set(k, params.get(k)!);
  }
  if (q) filter.set("q", q);
  if (tab === "leads") filter.set("status", "review");
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  filter.set("time_zone", timeZone);
  const f = filter.toString();
  const datePrefix = tab === "activity" ? "activity_" : "";
  const fromDate = params.get(datePrefix + "from_date") || "";
  const toDate = params.get(datePrefix + "to_date") || "";
  const activityDates = new URLSearchParams({
    from_date: params.get("activity_from_date") || "",
    to_date: params.get("activity_to_date") || "",
    time_zone: timeZone,
  });
  if (!activityDates.get("from_date")) activityDates.delete("from_date");
  if (!activityDates.get("to_date")) activityDates.delete("to_date");
  const owner = params.get("owner") || "";
  const deals = useQuery({
    queryKey: ["sales", "opportunities", f, page],
    queryFn: ({ signal }) =>
      request<Page<GhlRecord>>(`/sales/opportunities?${f}&page=${page}`, {
        signal,
      }),
    enabled: ["deals", "leads"].includes(tab),
    refetchInterval: 5000,
  });
  const activity = useQuery({
    queryKey: ["sales", "activity", q, owner, page, activityDates.toString()],
    queryFn: ({ signal }) =>
      request<Page<GhlRecord>>(
        `/sales/activity?q=${encodeURIComponent(q)}&owner=${encodeURIComponent(owner)}&page=${page}&${activityDates}`,
        { signal },
      ),
    enabled: tab === "activity",
    refetchInterval: 5000,
  });
  const numbers = useQuery({
    queryKey: ["sales", "numbers"],
    queryFn: () => request<{ items: GhlRecord[] }>("/sales/numbers"),
    enabled: tab === "numbers",
    refetchInterval: 5000,
  });
  const reviews = useQuery({
    queryKey: ["sales", "analyses", page, params.get("concerns")],
    queryFn: () =>
      request<Page<Review>>(
        `/sales/analyses?page=${page}&concerns=${params.get("concerns") === "true"}`,
      ),
    enabled: tab === "reviews",
    refetchInterval: 5000,
  });
  const reports = useQuery({
    queryKey: ["sales", "crmreports", f],
    queryFn: ({ signal }) => request<Report>(`/sales/reports?${f}`, { signal }),
    enabled: tab === "crmreports",
    refetchInterval: 30000,
  });
  const tabs = [
    ["activity", s("Последние диалоги", "Recent conversations"), Activity],
    ["deals", s("Все сделки", "All opportunities"), BriefcaseBusiness],
    ["reviews", s("Разборы ИИ", "AI reviews"), Bot],
    ["preestimates", "AI pre-estimates", BriefcaseBusiness],
    ["leads", s("Потерянные сделки", "Lost opportunities"), AlertTriangle],
    ["reports", s("Отчёты", "Reports"), BarChart3],
    ["crmreports", s("Статистика CRM", "CRM statistics"), BarChart3],
    ["numbers", s("Номера", "Numbers"), Phone],
  ] as const;
  const studioTabs = [
    ["activity", <Pair ru="Диалоги" en="Conversations" />],
    ["deals", <Pair ru="Сделки" en="Deals" />],
    ["reviews", <Pair ru="Разборы ИИ" en="AI reviews" />],
    ["preestimates", <Pair ru="Сметы из заметок" en="AI estimates" />],
    ["leads", <Pair ru="Потери" en="Lost deals" />],
    ["reports", <Pair ru="Отчёты" en="Reports" />],
    ["crmreports", <Pair ru="Статистика CRM" en="CRM statistics" />],
    ["numbers", <Pair ru="Номера" en="Numbers" />],
  ] as const;
  const state = health.data;
  const opportunitySync = state?.resources.find(
    (r) => r.name === "opportunities",
  );
  const initialImport = !opportunitySync?.state.completed_at;
  const latest = state?.resources.find(
    (r) =>
      r.name ===
      (tab === "numbers"
        ? "numbers"
        : tab === "deals" || tab === "crmreports" || tab === "leads"
          ? "opportunity_changes"
          : "recent"),
  );
  const activeQuery =
    tab === "activity"
      ? activity
      : tab === "numbers"
        ? numbers
        : tab === "reviews"
          ? reviews
          : tab === "crmreports"
            ? reports
            : deals;
  const dealFilters = ["deals", "leads", "crmreports"].includes(tab);
  async function exportFile(format: string) {
    setExporting(true);
    setExportError("");
    try {
      await download(
        `/sales/export?${f}&format=${format}`,
        `wallpanels-opportunities.${format}`,
      );
    } catch (e) {
      setExportError(errorMessage(e));
    } finally {
      setExporting(false);
    }
  }
  return (
    <section className="sales-workspace">
      {studio ? (
        <>
          {" "}
          <header className="sales-header">
            <h1>Sales Control</h1>
            <div className="sales-sync-line">
              <span className="sales-owner">
                <ShieldCheck size={16} />
                <Pair ru="Только чтение" en="Read only" />
              </span>
              <PopupDetails className="studio-sync">
                <summary>
                  <span
                    className={"sales-dot " + (latest?.error ? "error" : "")}
                  />
                  <Pair ru="Данные на" en="As of" />{" "}
                  {when(latest?.last_success)} <ChevronDown size={14} />
                </summary>
                <div className="sales-sync-details">
                  {!state?.enabled && (
                    <p>
                      {s(
                        "Фоновая синхронизация выключена",
                        "Background sync is disabled",
                      )}
                    </p>
                  )}
                  {state?.resources.map((r) => (
                    <p key={r.name}>
                      <strong>
                        {new Map([
                          ["opportunities", s("Сделки", "Deals")],
                          ["recent", s("Диалоги", "Conversations")],
                          ["numbers", s("Номера", "Numbers")],
                          [
                            "opportunity_changes",
                            s("Изменения сделок", "Deal updates"),
                          ],
                        ]).get(r.name) || r.name}
                      </strong>{" "}
                      <time>{when(r.last_success)}</time>{" "}
                      {r.state.total != null &&
                        ` ${r.state.loaded ?? r.state.total} / ${r.state.total}`}{" "}
                      {r.error && (
                        <span className="sales-error">{r.error}</span>
                      )}
                    </p>
                  ))}
                  <p>
                    {s("Очередь", "Queue")}:{" "}
                    {Object.entries(state?.jobs || {})
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(", ") || "0"}
                  </p>
                  <p>
                    {s(
                      "Авторазборы и распознавание Groq отключены",
                      "Automatic Groq reviews and transcription are off",
                    )}
                  </p>
                  {state?.job_errors.map((e, i) => (
                    <p key={i}>
                      {e.kind}: {e.count} <span>{e.error}</span>
                    </p>
                  ))}
                </div>
              </PopupDetails>
            </div>
          </header>
          <nav
            className="sales-tabs"
            aria-label={s("Разделы Sales Control", "Sales Control sections")}
          >
            {studioTabs.map(([key, label]) => (
              <button
                key={key}
                aria-current={tab === key ? "page" : undefined}
                onClick={() => update("tab", key)}
              >
                {label}
              </button>
            ))}
          </nav>
          {tab !== "reports" && (
            <div className="sales-metrics">
              <article>
                <KanbanIcon aria-hidden weight="duotone" size={28} />
                <span>{s("Сделки в CRM", "Synced opportunities")}</span>
                <strong>
                  {(state?.counts.opportunities || 0).toLocaleString()}
                </strong>
              </article>
              <article>
                <ChatsIcon aria-hidden weight="duotone" size={28} />
                <span>{s("Диалоги", "Conversations")}</span>
                <strong>
                  {(state?.counts.conversations || 0).toLocaleString()}
                </strong>
              </article>
              <article>
                <NoteIcon aria-hidden weight="duotone" size={28} />
                <span>{s("Разборы ИИ", "AI reviews")}</span>
                <strong>{(state?.analyses || 0).toLocaleString()}</strong>
              </article>
              <article>
                <PhoneIcon aria-hidden weight="duotone" size={28} />
                <span>{s("Номера компании", "Company lines")}</span>
                <strong>{state?.counts.numbers || 0}</strong>
              </article>
            </div>
          )}
        </>
      ) : (
        <>
          {" "}
          <header className="sales-header">
            <div>
              {tab !== "reports" && (
                <div className="sales-eyebrow">WALL PANELS / ESTIMATOR</div>
              )}
              <h1>Sales Control</h1>
              {tab !== "reports" && (
                <p>
                  {s(
                    "Работа с клиентами, качество разговоров и состояние сделок",
                    "Client activity, conversation quality and opportunity oversight",
                  )}
                </p>
              )}
            </div>
            <span className="sales-owner">
              <ShieldCheck size={16} />
              {s("CRM только для чтения", "Read-only CRM")}
            </span>
          </header>
          {tab !== "reports" && (
            <div className="sales-metrics">
              <article>
                <span>{s("Opportunities в базе", "Synced opportunities")}</span>
                <strong>
                  {(state?.counts.opportunities || 0).toLocaleString()}
                </strong>
                <small>
                  {s("Все доступные статусы", "All available statuses")}
                </small>
              </article>
              <article>
                <span>{s("Диалоги", "Conversations")}</span>
                <strong>
                  {(state?.counts.conversations || 0).toLocaleString()}
                </strong>
                <small>
                  {s(
                    "История загружается постепенно",
                    "History loads progressively",
                  )}
                </small>
              </article>
              <article>
                <span>{s("Разборы Groq", "Groq reviews")}</span>
                <strong>{(state?.analyses || 0).toLocaleString()}</strong>
                <small>
                  {s("Сохранено за всё время", "Saved across all dates")}
                </small>
              </article>
              <article>
                <span>{s("Номера компании", "Company numbers")}</span>
                <strong>{state?.counts.numbers || 0}</strong>
                <small>{s("Назначения из GHL", "Assignments from GHL")}</small>
              </article>
            </div>
          )}
          {tab !== "reports" && (
            <div className="sales-sync-line">
              <span className={"sales-dot " + (latest?.error ? "error" : "")} />
              <span>
                {s("Последняя загрузка", "Last fetched")}:{" "}
                {when(latest?.last_success)}
              </span>
              <details>
                <summary>
                  {s("Состояние подключения", "Connection status")}
                </summary>
                <div className="sales-sync-details">
                  {!state?.enabled && (
                    <p>
                      {s(
                        "Фоновая синхронизация выключена",
                        "Background sync is disabled",
                      )}
                    </p>
                  )}
                  {state?.resources.map((r) => (
                    <p key={r.name}>
                      <strong>{r.name}</strong> <time>{when(r.last_success)}</time>{" "}
                      {r.state.total != null &&
                        ` ${r.state.loaded ?? r.state.total} / ${r.state.total}`}{" "}
                      {r.error && (
                        <span className="sales-error">{r.error}</span>
                      )}
                    </p>
                  ))}
                  <p>
                    {s("Очередь", "Queue")}:{" "}
                    {Object.entries(state?.jobs || {})
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(", ") || "0"}
                  </p>
                  <p>
                    {s(
                      "Авторазборы и распознавание Groq отключены",
                      "Automatic Groq reviews and transcription are off",
                    )}
                  </p>
                  {state?.job_errors.map((e, i) => (
                    <p key={i}>
                      {e.kind}: {e.count} <span>{e.error}</span>
                    </p>
                  ))}
                </div>
              </details>
            </div>
          )}
        </>
      )}
      {health.error && <ErrorNotice>{errorMessage(health.error)}</ErrorNotice>}
      {latest?.error && <ErrorNotice>{latest.error}</ErrorNotice>}
      {state?.enabled && initialImport && (
        <p className="sales-import-note" role="status">
          {s("Первичная загрузка сделок", "Initial opportunity import")}:{" "}
          {(state?.counts.opportunities || 0).toLocaleString()}
          {opportunitySync?.state.total != null &&
            ` / ${opportunitySync.state.total.toLocaleString()}`}
          .{" "}
          {s(
            "Отчёты и выгрузки пока содержат только загруженные записи.",
            "Reports and exports currently contain only imported records.",
          )}
        </p>
      )}
      {!!state?.concerns && (
        <div className="sales-attention" role="status">
          <AlertTriangle size={18} />
          <span>
            {s(
              "Разборы с замечаниями, которые стоит проверить",
              "Reviews with findings to check",
            )}
            : {state.concerns}
          </span>
          <button
            className="sales-text-button"
            onClick={() => setParams({ tab: "reviews", concerns: "true" })}
          >
            {s("Посмотреть", "View")}
          </button>
        </div>
      )}
      {!studio && (
        <nav
          className="sales-tabs"
          aria-label={s("Разделы Sales Control", "Sales Control sections")}
        >
          {tabs.map(([key, label, Icon]) => (
            <button
              key={key}
              aria-current={tab === key ? "page" : undefined}
              onClick={() => update("tab", key)}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </nav>
      )}
      {(dealFilters || tab === "activity") && (
        <div
          className={studio ? "studio-filterbar" : undefined}
          data-deals={dealFilters}
          style={studio ? undefined : { display: "contents" }}
        >
          <div className="sales-filters">
            <label className="sales-search">
              <Search size={17} />
              <input
                aria-label={s("Поиск клиента", "Search clients")}
                placeholder={s("Клиент или сделка…", "Client or opportunity…")}
                maxLength={200}
                value={params.get("q") || ""}
                onChange={(e) => update("q", e.target.value)}
              />
            </label>
            <Select
              aria-label={s("Менеджер", "Manager")}
              value={owner}
              onChange={(e) => update("owner", e.target.value)}
            >
              <option value="">{s("Все менеджеры", "All managers")}</option>
              {lookup.data?.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
            {dealFilters && (
              <>
                <Select
                  aria-label={s("Воронка", "Pipeline")}
                  value={params.get("pipeline") || ""}
                  onChange={(e) => update("pipeline", e.target.value)}
                >
                  <option value="">{s("Все воронки", "All pipelines")}</option>
                  {lookup.data?.pipelines.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label={s("Этап", "Stage")}
                  value={params.get("stage") || ""}
                  onChange={(e) => update("stage", e.target.value)}
                >
                  <option value="">{s("Все этапы", "All stages")}</option>
                  {lookup.data?.pipelines
                    .filter(
                      (p) =>
                        !params.get("pipeline") ||
                        p.id === params.get("pipeline"),
                    )
                    .flatMap((p) => p.stages)
                    .map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                </Select>
                {tab !== "leads" && (
                  <Select
                    aria-label={s("Статус", "Status")}
                    value={params.get("status") || ""}
                    onChange={(e) => update("status", e.target.value)}
                  >
                    <option value="">{s("Все статусы", "All statuses")}</option>
                    {["open", "won", "lost", "abandoned"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </Select>
                )}
                <input
                  aria-label={s("Источник", "Source")}
                  placeholder={s(
                    "Источник: точное значение",
                    "Source: exact value",
                  )}
                  value={params.get("source") || ""}
                  onChange={(e) => update("source", e.target.value)}
                />
                <div className="sales-exports">
                  <Button
                    variant="secondary"
                    disabled={exporting}
                    onClick={() => exportFile("xlsx")}
                  >
                    <Download size={16} />
                    XLSX
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={exporting}
                    onClick={() => exportFile("csv")}
                  >
                    CSV
                  </Button>
                </div>
              </>
            )}
          </div>
          <DateFilters
            from={fromDate}
            to={toDate}
            activity={tab === "activity"}
            onChange={(from, to) =>
              setParams((old) => {
                const next = new URLSearchParams(old);
                for (const [key, value] of [
                  [datePrefix + "from_date", from],
                  [datePrefix + "to_date", to],
                ]) {
                  value ? next.set(key, value) : next.delete(key);
                }
                next.delete("page");
                return next;
              })
            }
          />
        </div>
      )}
      <div className="sales-tab-explanation">
        {tab === "activity" &&
          s(
            "Каждая карточка — диалог с клиентом. Сверху — последнее событие в GHL: сообщение, звонок, заметка или изменение сделки. Это не список новых лидов и не индикатор текущего звонка. Фильтр дат относится к последнему событию диалога.",
            "Each card is a client conversation, sorted by its latest GHL event: message, call, note or opportunity update. These are not newly created leads or live-call indicators. Dates filter the conversation’s latest event.",
          )}
        {tab === "deals" &&
          s(
            "Все загруженные opportunities из GHL. Один клиент может иметь несколько сделок. Фильтруйте по воронке, этапу, ответственному и дате создания сделки.",
            "All imported GHL opportunities. One client can have multiple opportunities. Filter by pipeline, stage, owner and opportunity creation date.",
          )}
        {tab === "crmreports" &&
          s(
            "Текущее распределение сделок по менеджерам, воронкам, этапам и статусам, плюс суммы из GHL. Даты выбирают сделки по времени создания; это не история конверсии и не оценка качества менеджера.",
            "Current opportunity counts and GHL values by owner, pipeline, stage and status. Dates select opportunities by creation time; this is not historical conversion or a manager quality score.",
          )}
        {tab === "reviews" && (
          <>
            <span>
              {s(
                "Разбор — оценка одного звонка или загруженного фрагмента переписки: что хорошо, что стоит проверить и как улучшить. Число разборов не равно числу клиентов.",
                "A review evaluates one call or an imported conversation excerpt: strengths, concerns and suggestions. The review count is not the client count.",
              )}
            </span>
            <strong>
              {s("Готово всего", "Total ready")}: {state?.analyses ?? 0},{" "}
              {s("В очереди", "Queued")}: {state?.jobs.analysis ?? 0}
            </strong>
            <span>
              {s("Запросы сегодня (UTC)", "Requests today (UTC)")}:{" "}
              {s("разбор", "reviews")} — {state?.ai_usage?.reviews ?? 0},{" "}
              {s("расшифровка аудио", "audio transcription")} —{" "}
              {state?.ai_usage?.transcriptions ?? 0}.{" "}
              {s(
                "Это счётчик обращений портала, не счёт за услуги Groq.",
                "These are portal request counters, not a Groq billing statement.",
              )}
            </span>
            <span>
              {s(
                "Архив разборов. Новые разговоры в Groq не отправляются.",
                "Saved reviews. New conversations are not sent to Groq.",
              )}
            </span>
          </>
        )}
      </div>
      {exportError && <ErrorNotice>{exportError}</ErrorNotice>}
      {tab === "leads" && (
        <p className="sales-muted">
          {s(
            "Сделки со статусом lost / abandoned. Откройте клиента, чтобы увидеть объяснения сейлза в жёлтых комментариях и разбор Groq. Статус сделки сам по себе не доказывает, что лид некачественный.",
            "Opportunities marked lost / abandoned. Open a client to read the sales explanation in internal comments and the Groq review. A lost deal does not by itself prove a poor-quality lead.",
          )}
        </p>
      )}
      {tab === "reports" ? (
        <ClientReports />
      ) : tab === "preestimates" ? (
        <PreEstimates />
      ) : activeQuery.isLoading ? (
        <Loading layout={tab === "activity" ? "activity" : tab === "crmreports" ? "summary" : "list"} />
      ) : activeQuery.error ? (
        <ErrorNotice>{errorMessage(activeQuery.error)}</ErrorNotice>
      ) : (
        <>
          {tab === "activity" && activity.data && (
            <>
              {!activity.data.items.length ? (
                <Blank>
                  {s(
                    "По выбранным датам и фильтрам диалогов нет",
                    "No conversations match these dates and filters",
                  )}
                </Blank>
              ) : (
                <div className="sales-activity-grid">
                  {activity.data.items.map((c) => (
                    <button
                      className="sales-activity-card"
                      key={c._id}
                      onClick={() => c.contactId && setContact(c.contactId)}
                    >
                      <div className="sales-row">
                        {studio ? (
                          <>
                            {" "}
                            <h2>
                              {c.contactName || c.fullName || c.contactId}
                            </h2>
                          </>
                        ) : (
                          <>
                            {" "}
                            <span className="sales-avatar">
                              {(c.contactName || c.fullName || "?").slice(0, 1)}
                            </span>
                          </>
                        )}
                        <time>{when(c.lastMessageDate)}</time>
                      </div>
                      {studio ? (
                        <></>
                      ) : (
                        <>
                          {" "}
                          <h2>{c.contactName || c.fullName || c.contactId}</h2>
                        </>
                      )}
                      <p className="sales-preview">
                        {(c.lastMessageBody || "").replace(/<[^>]+>/g, " ") ||
                          s(
                            "Последнее событие без текста",
                            "Last event has no text",
                          )}
                      </p>
                      <footer>
                        <span>{userName(lookup.data, c.assignedTo)}</span>
                        <span>
                          {studio ? (
                            <>
                              {" "}
                              {c.lastMessageType?.includes("EMAIL") ? (
                                <Mail size={15} />
                              ) : c.lastMessageType?.includes("WHATSAPP") ? (
                                <MessageCircle size={15} />
                              ) : c.lastMessageType?.includes("CALL") ? (
                                <Phone size={15} />
                              ) : (
                                <MessageSquare size={15} />
                              )}
                              {c.lastMessageType
                                ?.replace("TYPE_", "")
                                .replace("WHATSAPP", "WhatsApp")
                                .replace("EMAIL", "Email") || "—"}
                            </>
                          ) : (
                            <>
                              {" "}
                              {c.lastMessageType?.replace("TYPE_", "") || "—"}
                            </>
                          )}
                        </span>
                      </footer>
                    </button>
                  ))}
                </div>
              )}
              <Pagination
                {...activity.data}
                onPage={(n) => update("page", String(n))}
              />
            </>
          )}
          {["deals", "leads"].includes(tab) && deals.data && (
            <>
              <DealTable
                items={deals.data.items}
                lookups={lookup.data}
                onContact={setContact}
                showComments={tab === "leads"}
              />
              <Pagination
                {...deals.data}
                onPage={(n) => update("page", String(n))}
              />
            </>
          )}
          {tab === "numbers" && numbers.data && (
            <Numbers items={numbers.data.items} lookups={lookup.data} />
          )}
          {tab === "reviews" && reviews.data && (
            <>
              <label className="sales-concerns-filter">
                <input
                  type="checkbox"
                  checked={params.get("concerns") === "true"}
                  onChange={(e) =>
                    update("concerns", e.target.checked ? "true" : "")
                  }
                />
                {s("Только с замечаниями", "Only reviews with concerns")}
              </label>
              <p className="sales-muted">
                {s(
                  "Анализ после разговора. Каждое замечание связано с точной цитатой. Регламент Sales Ops пока не предоставлен; замечания ИИ требуют проверки.",
                  "Post-conversation analysis. Every finding links to an exact quote. Sales Ops policy has not been provided; AI findings require review.",
                )}
              </p>
              <div className="sales-review-list">
                {reviews.data.items.length ? (
                  reviews.data.items.map((r) => (
                    <ReviewCard key={r.id} review={r} onContact={setContact} />
                  ))
                ) : (
                  <Blank>
                    {s("Сохранённых разборов нет", "No saved reviews")}
                  </Blank>
                )}
              </div>
              <Pagination
                {...reviews.data}
                onPage={(n) => update("page", String(n))}
              />
            </>
          )}
          {tab === "crmreports" && reports.data && (
            <Reports report={reports.data} lookups={lookup.data} />
          )}
        </>
      )}
      <ModalPresence>
        {contact && (
          <ContactPanel
            key={contact}
            id={contact}
            onClose={() => setContact(null)}
            lookups={lookup.data}
          />
        )}
      </ModalPresence>
    </section>
  );
}
