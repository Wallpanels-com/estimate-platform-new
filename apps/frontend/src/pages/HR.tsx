import { HRExport } from "../components/HRExport";
import {
  ApplicationAnswer,
  ApplicationDetails,
} from "../components/ApplicationDetails";
import "./candidateCard.css";
import { StudioInput } from "../components/StudioDate";
import { useStudio } from "../components/studioContext";
import StableLabel from "../components/StableLabel";
import { PopupDetails } from "../components/Popup";
import {
  FileSpreadsheet,
  ChevronDown as ExcelArrow,
} from "../components/StudioIcons";
import { WorkspaceTabs } from "../components/WorkspaceTabs";
import { ProfileFacts } from "../components/MatchScore";
import { SourceIcon } from "../components/IntakeControls";
import { CandidateStatusMark } from "../components/HRStatusSelect";
import "./hr-preview.css";
import "./recruitment.css";
import {
  channels,
  Source,
  SourceButtons,
  StatusPicker,
  type IntakeField,
} from "../components/IntakeControls";
import { detailsFrom, detailFields } from "../lib/candidateIntake";
import PMRefresh from "../components/PMRefresh";
import ReplyNotice, { useReplyCounts } from "../components/ReplyNotice";
import VacancySource, {
  readySource,
  type SourceChoice,
  type SheetConfig,
} from "../components/VacancySource";
import { HireCandidate } from "../components/StaffEditor";
import GmailConnect from "../components/GmailConnect";
import { MailTab, HistoryTab } from "../components/RecruitmentTools";
import CandidateInterview from "../components/CandidateInterview";

import { useSearchParams } from "react-router-dom";
import { canAccess } from "../lib/access";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Trash2,
  RotateCcw,
  Plus,
  Mail,
  Phone,
  ScanText,
  NotebookPen,
  Video,
  History,
  Upload,
  Download,
  ArrowUpRight,
  Pencil,
  Star,
  Search,
  MapPin,
  BriefcaseBusiness,
  Eye,
  EyeOff,
  StickyNote,
  UsersRound,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  request,
  retryHRRead,
  post,
  patch,
  errorMessage,
  safeFilename,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import {
  ModalPresence,
  Button,
  Field,
  Modal,
  Loading,
  ErrorNotice,
  EmptyState,
  useNotice,
} from "../components/ui";
import Select from "../components/Select";
import HRPagination from "../components/HRPagination";
import CopyContact from "../components/CopyContact";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { Filter } from "../components/crm/Filter";
import VacancyList, {
  VacancyPicker,
  useVacancyLayout,
} from "../components/VacancyList";
import HRStatusManager from "../components/HRStatusManager";
import ManualCandidate from "../components/ManualCandidate";
import { useCandidateDismiss } from "../hooks/useCandidateDismiss";
import CandidateLink from "../components/CandidateLink";
import CandidateFiles, {
  OriginalApplication,
} from "../components/CandidateFiles";
import { defaultStatuses, statusLabel, useHRStatuses } from "../lib/hrStatuses";
import {
  type Rubric,
  type ScoreChanges,
  defaultRubric,
  ScoreEditor,
  rubricError,
  ScoreLine,
  ScoreCells,
  ScoreDetail,
} from "../components/MatchScore";
import CandidateAI from "../components/CandidateAI";
import ImportDialog from "../components/CandidateImport";
import { useHRLocalization } from "../lib/hrLocalization";

type Vacancy = {
  intake_fields?: IntakeField[];
  rubric?: Rubric;
  template?: { body: string; subject: string; revision: number } | null;
  sheet?: SheetConfig | null;
  id: string;
  name: string;
  description: string;
  muted?: boolean;
  archived: boolean;
  updated_at: string;
  count: number;
};
export type Candidate = {
  score_overrides?: ScoreChanges;
  intake_fields?: IntakeField[];
  id: string;
  name: string;
  email: string;
  phone: string;
  telegram_username?: string | null;
  created_at: string;
  vacancy_id: string;
  answers: Record<string, string>;
  source: string;
  channel: string;
  extra_statuses: string[];
  status: string;
  priority: boolean;
  hidden: boolean;
  location: string;
  location_verified: boolean;
  notes: string;
  version: number;
  updated_by: string;
  updated_at: string;
  contact_flags: string[];
  score: number | null;
  coverage?: number;
  unscored?: Pick<
    Candidate["evidence"][number],
    "criterion" | "short" | "months" | "answer"
  >[];
  evidence: {
    criterion: string;
    question: string;
    answer: string;
    points: number | null;
    short?: string;
    months?: number | null;
    origin?: "cv" | "form" | "both" | "text" | "hr";
    automatic?: Omit<
      Candidate["evidence"][number],
      "automatic" | "criterion" | "question" | "maximum"
    >;
    maximum: number;
  }[];
};
type Results = {
  page_token?: string;
  limit?: number;
  items: Candidate[];
  page: number;
  total: number;
  counts: Record<string, number>;
};
const professional = (answers: Record<string, string>) =>
  Object.entries(answers).filter(
    ([k]) =>
      ![
        "id",
        "created_time",
        "lead_status",
        "Исходная анкета",
        "Priority",
        "platform",
        "is_organic",
      ].includes(k) &&
      !k.match(/^(ad|adset|campaign|form)_/i) &&
      !k.match(/имя|адрес|номер|email|name|phone/i),
  );
export default function HR({ workspace = false }: { workspace?: boolean }) {
  const studio = useStudio();
  const { user } = useAuth();
  if (studio && !workspace && canAccess(user, "hr_preview_recruitment")) {
    return <StudioRecruitmentRedirect />;
  }
  return workspace ? <Workspace /> : <Board workspace={false} />;
}
function StudioRecruitmentRedirect() {
  const [params] = useSearchParams();
  return (
    <Navigate
      replace
      to={{ pathname: "/hr-preview/recruitment", search: params.toString() }}
    />
  );
}
type JobSource = {
  vacancy_id: string;
  name: string;
  url: string;
  connected: boolean;
};
function Workspace() {
  const [params, setParams] = useSearchParams();
  const sourcesOpen = params.get("view") === "sources";
  function showSources(open: boolean) {
    const next = new URLSearchParams(params);
    if (open) next.set("view", "sources");
    else next.delete("view");
    setParams(next, { replace: true });
  }
  return (
    <Board workspace sourcesOpen={sourcesOpen} showSources={showSources} />
  );
}
function Board({
  workspace,
  sourcesOpen = false,
  showSources = () => {},
}: {
  workspace: boolean;
  sourcesOpen?: boolean;
  showSources?: (open: boolean) => void;
}) {
  const { user } = useAuth();
  const studio = useStudio();
  const replies = useReplyCounts(studio && workspace ? user?.id : undefined);
  const unreadById = new Map(replies.data?.map((r) => [r.candidate, r.count]));
  const { t, language } = useI18n();
  const client = useQueryClient();
  const notify = useNotice();
  const ru = language === "ru";
  const feedKey = ["recruitment-feed", user?.id];
  const feed = useQuery({
    queryKey: feedKey,
    queryFn: ({ signal }) => {
      const cursor = client.getQueryData<{ cursor?: string }>(feedKey)?.cursor;
      const suffix = cursor ? "?after=" + encodeURIComponent(cursor) : "";
      return request<{
        cursor: string;
        revision?: string;
        feeds: Record<
          string,
          { added: number; checked: string | null; error: boolean }
        >;
        url: string;
        vacancy_id: string;
        checked: string | null;
        enabled: boolean;
        error: boolean;
        added: number;
      }>("/hr/recruitment/feed" + suffix, { signal });
    },
    enabled: workspace,
    retry: retryHRRead,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    refetchInterval: (query) =>
      query.state.data?.enabled && query.state.data.cursor && !query.state.error
        ? 400
        : 5000,
  });
  const [sort, setSort] = useState(workspace ? "latest" : "match");
  const layout = useVacancyLayout(workspace, user?.id);
  const [organize, setOrganize] = useState<"list" | "create" | null>(null);
  const vacancies = useQuery({
    refetchInterval: workspace ? 30000 : false,
    queryKey: ["hr-vacancies", user?.id],
    queryFn: ({ signal }) => request<Vacancy[]>("/hr/vacancies", { signal }),
    retry: retryHRRead,
  });
  const vacancyText = useHRLocalization(
    { scope: "vacancies" },
    (vacancies.data || []).flatMap((v) => [v.name, v.description]),
    !workspace,
  );
  const [selected, setSelected] = useState("");
  const [removing, setRemoving] = useState(false);
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [channel, setChannel] = useState<string[]>([]);
  const [mailStart, setMailStart] = useState(false);
  const [status, setStatus] = useState<string[]>([]);
  const statusesQuery = useHRStatuses();
  const statuses = statusesQuery.data || defaultStatuses;
  const [manageStatuses, setManageStatuses] = useState(false);
  // A background refresh can reorder vacancies while the form is open.
  const [addingCandidate, setAddingCandidate] = useState<Vacancy>();
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState({
    contact: "",
    notes: false,
    score_min: "",
    score_max: "",
    created_from: "",
    created_to: "",
  });
  const filterCount = Object.values(filters).filter(Boolean).length;
  useEffect(() => {
    if (
      statusesQuery.data &&
      status.some((k) => !statuses.some((s) => s.key === k))
    )
      setStatus(status.filter((k) => statuses.some((s) => s.key === k)));
  }, [statusesQuery.data, status]);
  const [priority, setPriority] = useState(false);
  const [hiddenView, setHiddenView] = useState(false);
  const [notesFocus, setNotesFocus] = useState(false);
  const [pendingRows, setPendingRows] = useState<Set<string>>(new Set());
  const actionLocks = useRef(new Set<string>());
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => {
    try {
      const stored = Number(localStorage.getItem("wallpanels.hr.page-size"));
      return [20, 50, 100].includes(stored) ? stored : 50;
    } catch {
      return 50;
    }
  });
  const board = useRef<HTMLElement>(null);
  function goToPage(value: number) {
    setPage(value);
    board.current?.scrollIntoView({ block: "start" });
  }
  const [edit, setEdit] = useState<Vacancy | "new" | null>(null);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [importing, setImporting] = useState<Vacancy | null>(null);
  const [source, setSource] = useState<SourceChoice>({ mode: "manual" });
  const [rubric, setRubric] = useState(defaultRubric);
  function editJob(job: Vacancy | "new") {
    setRubric(job === "new" ? defaultRubric : job.rubric || defaultRubric);
    setSource({ mode: job !== "new" && job.sheet ? "google" : "manual" });
    setError("");
    setRemoving(false);
    setEdit(job);
  }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const available = (vacancies.data || []).filter((v) => !v.archived);
  const visible = available.filter((v) => !workspace || !v.muted);
  const removed = (vacancies.data || []).filter((v) => v.archived);
  const current = visible.find((v) => v.id === selected) || visible[0];
  const sources = useQuery({
    queryKey: ["vacancy-sources", user?.id],
    queryFn: ({ signal }) =>
      request<JobSource[]>("/hr/recruitment/sources", { signal }),
    enabled: sourcesOpen,
    staleTime: 0,
    gcTime: 0,
  });
  const lastAdded = useRef<Record<string, number>>({});
  const lastRevision = useRef<string>();
  const [incoming, setIncoming] = useState<{
    id: string;
    name: string;
    count: number;
  }>();
  useEffect(() => {
    if (!workspace || !feed.data) return;
    // Committed HR edits and Excel imports wake the same feed as Sheets.
    // Keep these separate from the new-response counters.
    let refreshNeeded =
      lastRevision.current !== undefined &&
      lastRevision.current !== feed.data.revision;
    lastRevision.current = feed.data.revision;
    for (const [id, tick] of Object.entries(feed.data.feeds || {})) {
      const previous = lastAdded.current[id];
      lastAdded.current[id] = tick.added;
      if (previous === tick.added) continue;
      if (previous === undefined) {
        if (tick.added > 0) refreshNeeded = true;
        continue;
      }
      refreshNeeded = true;
      const delta = tick.added - previous;
      if (delta <= 0) continue;
      const name = visible.find((v) => v.id === id)?.name;
      if (!name) continue;
      if (
        id === current?.id &&
        page === 1 &&
        sort === "latest" &&
        !search &&
        !channel.length &&
        !status.length &&
        !priority &&
        !hiddenView &&
        !filterCount
      )
        notify(
          (ru ? "Новые отклики по вакансии " : "New responses for ") +
            name +
            " +" +
            delta,
        );
      else
        setIncoming((prev) => ({
          id,
          name,
          count: (prev?.id === id ? prev.count : 0) + delta,
        }));
    }
    if (refreshNeeded) void refresh();
  }, [feed.data?.cursor]);
  const ident = current?.id;
  useEffect(() => setChannel([]), [ident]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(q);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);
  const params = new URLSearchParams({
    ...Object.fromEntries(
      Object.entries(filters)
        .filter(([, v]) => v !== false && v !== "")
        .map(([k, v]) => [
          k,
          k.startsWith("created_") ? String(v) + "T00:00:00Z" : String(v),
        ]),
    ),
    ...(workspace ? { sort } : {}),

    q: search,

    priority: String(priority),
    page: String(page),
    page_size: String(pageSize),
    hidden: String(hiddenView),
  });
  channel.forEach((v) => params.append("channel", v));
  status.forEach((v) => params.append("status", v));
  const resultURL = `/hr/vacancies/${ident}/candidates?${params}`;
  const [chosen, choose] = useState<{ url: string; ids: string[] }>({
    url: "",
    ids: [],
  });
  const [showExport, setShowExport] = useState(false);
  const query = useQuery({
    queryKey: [
      "hr-candidates",
      ident,
      search,
      channel,
      status,
      priority,
      page,
      pageSize,
      hiddenView,
      sort,
      filters,
      user?.id,
    ],
    enabled: !!ident,
    queryFn: async ({ signal, queryKey }) => {
      // Never reuse placeholder rows from another search, vacancy or account.
      const previous = client.getQueryData<Results>(queryKey);
      if (!previous?.page_token) return request<Results>(resultURL, { signal });
      const data = await request<Results | { unchanged: true }>(
        resultURL + "&known_page=" + encodeURIComponent(previous.page_token),
        { signal },
      );
      return "unchanged" in data ? previous : data;
    },
    retry: retryHRRead,
    placeholderData: (prev, old) =>
      studio && old?.queryKey[1] === ident ? prev : undefined,
    staleTime: workspace ? 10000 : 0,
    refetchInterval: 20000,
    refetchOnWindowFocus: true,
  });
  const pageIds = query.data?.items.map((c) => c.id) || [];
  const picked =
    chosen.url === resultURL
      ? chosen.ids.filter((id) => pageIds.includes(id))
      : [];
  const selectRows = (ids: string[]) => choose({ url: resultURL, ids });
  const exportParams = new URLSearchParams({
    export: picked.length ? "selected" : "all",
  });
  for (const id of picked) exportParams.append("ids", id);
  useEffect(() => {
    if (!query.isPlaceholderData && query.data && query.data.page !== page)
      setPage(query.data.page);
  }, [query.data, page, query.isPlaceholderData]);
  function refresh() {
    return Promise.all([
      client.invalidateQueries({ queryKey: ["hr-report"] }),
      client.invalidateQueries({ queryKey: ["hr-candidates"] }),
      client.invalidateQueries({ queryKey: ["hr-vacancies"] }),
      client.invalidateQueries({ queryKey: ["vacancy-sources"] }),
    ]);
  }
  async function quickAction(c: Candidate, key: "priority" | "hidden") {
    if (actionLocks.current.has(c.id)) return;
    actionLocks.current.add(c.id);
    setPendingRows(new Set(actionLocks.current));
    try {
      await patch<Candidate>(`/hr/candidates/${c.id}/quick`, {
        version: c.version,
        [key]: !c[key],
      });
      await refresh();
      if (key === "hidden")
        notify(
          t(c.hidden ? "Candidate restored" : "Candidate moved to Hidden"),
        );
    } catch (e) {
      notify(t(errorMessage(e)), true);
      await refresh();
    } finally {
      actionLocks.current.delete(c.id);
      setPendingRows(new Set(actionLocks.current));
    }
  }
  async function changeVisibility(job: Vacancy, restore: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await request("/hr/vacancies/" + job.id + (restore ? "/restore" : ""), {
        method: restore ? "POST" : "DELETE",
        body: JSON.stringify({ expected_updated_at: job.updated_at }),
      });
      setSelected(restore ? job.id : "");
      setHiddenView(false);
      setPage(1);
      setQ("");
      setSearch("");
      setStatus([]);
      setPriority(false);
      setFilters({
        contact: "",
        notes: false,
        score_min: "",
        score_max: "",
        created_from: "",
        created_to: "",
      });
      setIncoming(undefined);
      await refresh();
      setEdit(null);
      notify(
        restore
          ? ru
            ? "Вакансия восстановлена"
            : "Vacancy restored"
          : ru
            ? "Вакансия удалена"
            : "Vacancy removed",
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function saveVacancy(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (
      busy ||
      removing ||
      !edit ||
      (workspace && (!readySource(source) || source.pending))
    )
      return;
    const f = new FormData(e.currentTarget);
    const message = String(f.get("message") || "").trim();
    if (workspace && rubricError(rubric, ru)) {
      setError(rubricError(rubric, ru));
      return;
    }
    const previous = edit === "new" ? null : edit.template;
    const changed = message !== (previous?.body || "").trim();
    if (
      edit !== "new" &&
      changed &&
      !window.confirm(
        ru
          ? "Заменить сообщение для всех кандидатов этой вакансии, включая личные варианты? Письма не отправятся."
          : "Replace all messages for this vacancy, including personal drafts? No emails will be sent.",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const body = {
        ...(workspace ? { rubric } : {}),
        ...(workspace && source.sheet !== undefined
          ? { sheet: source.sheet }
          : {}),
        name: f.get("name"),
        ...(changed
          ? { message, template_revision: previous?.revision || 0 }
          : {}),
        expected_updated_at: edit !== "new" ? edit?.updated_at : undefined,
      };
      const v =
        edit === "new"
          ? await post<Vacancy>("/hr/vacancies", body)
          : await patch<Vacancy>(`/hr/vacancies/${edit?.id}`, body);
      setSelected(v.id);
      setPage(1);
      setQ("");
      setSearch("");
      setHiddenView(false);
      setPriority(false);
      setStatus([]);
      setFilters({
        contact: "",
        notes: false,
        score_min: "",
        score_max: "",
        created_from: "",
        created_to: "",
      });
      if (workspace && source.mode === "excel") setImporting(v);
      setEdit(null);
      refresh();
      void client.invalidateQueries({ queryKey: ["hr-ai"] });
      void client.invalidateQueries({ queryKey: ["hr-outreach"] });
      void client.invalidateQueries({ queryKey: ["hr-mail"] });
      notify(t("Vacancy saved"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={workspace ? "hr-page rc-board hrp-workspace" : "hr-page"}>
      <header className={workspace ? "hrp-header" : "page-header"}>
        <div className="min-zero">
          <h1>
            {workspace
              ? ru
                ? "Рекрутинг"
                : "Recruitment"
              : t("HR department old")}
          </h1>
        </div>
        <div
          className={
            workspace
              ? studio
                ? "hrp-header-actions studio-recruit"
                : "hrp-header-actions"
              : "page-actions"
          }
        >
          {incoming && (
            <Button
              onClick={() => {
                setSelected(incoming.id);
                setQ("");
                setSearch("");
                setStatus([]);
                setPage(1);
                setHiddenView(false);
                setPriority(false);
                setSort("latest");
                setFilters({
                  contact: "",
                  notes: false,
                  score_min: "",
                  score_max: "",
                  created_from: "",
                  created_to: "",
                });
                setIncoming(undefined);
              }}
            >
              {incoming.name} +{incoming.count}
            </Button>
          )}
          {workspace && studio && replies.isError && (
            <Button
              variant="ghost"
              onClick={() => void replies.refetch()}
              disabled={replies.isFetching}
            >
              <Mail size={16} />
              {ru
                ? "Ответы недоступны. Повторить"
                : "Replies unavailable. Retry"}
            </Button>
          )}
          {workspace && (
            <ReplyNotice
              vacancies={available}
              counts={studio ? (replies.data ?? []) : undefined}
              open={(person) => {
                if (!studio) setSelected(person.vacancy_id);
                setMailStart(true);
                setNotesFocus(false);
                setCandidate(person);
              }}
            />
          )}
          {workspace && <GmailConnect />}
          {workspace && (
            <button
              className="hrp-text-button"
              onClick={() => showSources(true)}
            >
              {ru ? "Источники" : "Sources"}
            </button>
          )}
          {!workspace && canAccess(user, "hr") && (
            <Link className="button" to="/hr/staff">
              <UsersRound size={17} />
              {language === "ru" ? "Сотрудники" : "Staff"}
            </Link>
          )}
          {studio ? (
            <>
              {" "}
              {workspace ? (
                <PopupDetails className="studio-excel">
                  <summary>
                    <FileSpreadsheet size={16} />
                    Excel
                    <ExcelArrow size={14} />
                  </summary>
                  <div
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest("button")) {
                        const root = e.currentTarget.closest("details");
                        if (root) {
                          root.open = false;
                          root.querySelector("summary")?.focus();
                        }
                      }
                    }}
                  >
                    <Button
                      variant="ghost"
                      disabled={!current || current.archived}
                      onClick={() => setImporting(current)}
                    >
                      <Upload size={17} />
                      <StableLabel text="Import Excel" />
                    </Button>
                    {workspace && (
                      <Button
                        disabled={
                          query.isPlaceholderData ||
                          !query.data?.total ||
                          !!query.isError ||
                          search !== q
                        }
                        onClick={() => setShowExport(true)}
                        title={
                          picked.length
                            ? ru
                              ? "Только отмеченные кандидаты"
                              : "Selected candidates"
                            : ru
                              ? "Все кандидаты по текущим фильтрам"
                              : "All matching candidates"
                        }
                      >
                        <Download size={16} />
                        {ru ? "Скачать Excel" : "Download Excel"}
                        {picked.length > 0 ? " (" + picked.length + ")" : ""}
                      </Button>
                    )}
                  </div>
                </PopupDetails>
              ) : (
                <Button
                  variant="primary"
                  disabled={!current || current.archived}
                  onClick={() => setImporting(current)}
                >
                  <Upload size={17} />
                  <StableLabel text="Import Excel" />
                </Button>
              )}
              <Button
                onClick={() => {
                  editJob("new");
                  setError("");
                }}
              >
                <Plus size={17} />
                <StableLabel text="Add vacancy" />
              </Button>
              <Button
                disabled={!current || current.archived}
                variant={workspace ? "primary" : "secondary"}
                onClick={() => setAddingCandidate(current)}
              >
                <Plus size={17} />
                <StableLabel text="Add candidate" />
              </Button>
            </>
          ) : (
            <>
              {" "}
              <Button
                disabled={!current || current.archived}
                variant={workspace ? "primary" : "secondary"}
                onClick={() => setAddingCandidate(current)}
              >
                <Plus size={17} />
                {t("Add candidate")}
              </Button>
              <Button
                onClick={() => {
                  editJob("new");
                  setError("");
                }}
              >
                <Plus size={17} />
                {t("Add vacancy")}
              </Button>
              <Button
                variant={workspace ? "secondary" : "primary"}
                disabled={!current || current.archived}
                onClick={() => setImporting(current)}
              >
                <Upload size={17} />
                {t("Import Excel")}
              </Button>
              {workspace && (
                <Button
                  disabled={
                    !query.data?.total || !!query.isError || search !== q
                  }
                  onClick={() => setShowExport(true)}
                  title={
                    picked.length
                      ? ru
                        ? "Только отмеченные кандидаты"
                        : "Selected candidates"
                      : ru
                        ? "Все кандидаты по текущим фильтрам"
                        : "All matching candidates"
                  }
                >
                  <Download size={16} />
                  {ru ? "Скачать Excel" : "Download Excel"}
                  {picked.length > 0 ? " (" + picked.length + ")" : ""}
                </Button>
              )}
            </>
          )}
        </div>
      </header>
      <WorkspaceTabs />
      <ModalPresence>
        {showExport && current && query.data && (
          <HRExport
            key={resultURL}
            url={resultURL + "&" + exportParams}
            recruitment
            ru={ru}
            caption={
              current.name +
              ", " +
              (picked.length
                ? (ru ? "Выбрано: " : "Selected: ") + picked.length
                : (ru ? "По фильтрам: " : "Matching: ") + query.data.total)
            }
            filename={
              safeFilename(current.name + (ru ? " Кандидаты" : " Candidates")) +
              ".xlsx"
            }
            close={() => setShowExport(false)}
          />
        )}
      </ModalPresence>
      <ModalPresence>
        {sourcesOpen && (
          <Modal
            title={ru ? "Источники вакансий" : "Vacancy sources"}
            onClose={() => showSources(false)}
          >
            <div className="modal-body rc-sources">
              {sources.isLoading ? (
                <Loading layout="history" />
              ) : sources.isError ? (
                <ErrorNotice retry={() => void sources.refetch()}>
                  {errorMessage(sources.error)}
                </ErrorNotice>
              ) : !sources.data?.length ? (
                <p>
                  {ru
                    ? "Нет ссылок на Google Sheets"
                    : "No Google Sheets links"}
                </p>
              ) : (
                sources.data.map((item) => {
                  const state = feed.data?.feeds?.[item.vacancy_id];
                  const paused =
                    vacancies.data?.find((v) => v.id === item.vacancy_id)
                      ?.archived || feed.data?.enabled === false;
                  return (
                    <div
                      key={item.vacancy_id + item.url}
                      className="rc-source-entry"
                    >
                      <span>{item.name}</span>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={item.url}
                      >
                        Google Sheets <ArrowUpRight size={14} />
                      </a>
                      {user?.can_manage_access &&
                        item.url.endsWith(
                          "/1rxoOL44FEcMvhM3RCitYRTyZVoMQErSGdtcUGdXRXck/edit#gid=1370646579",
                        ) && <PMRefresh refresh={refresh} />}
                      {item.connected && (
                        <small>
                          {paused
                            ? ru
                              ? "Пауза"
                              : "Paused"
                            : state?.error
                              ? ru
                                ? "Не удалось обновить"
                                : "Update failed"
                              : state?.checked
                                ? (ru ? "Проверено " : "Checked ") +
                                  new Date(state.checked).toLocaleTimeString(
                                    ru ? "ru-RU" : "en-US",
                                  )
                                : null}
                        </small>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </Modal>
        )}
      </ModalPresence>
      {vacancies.isPending ? (
        <Loading layout="recruitment" />
      ) : vacancies.isError ? (
        <ErrorNotice retry={() => void vacancies.refetch()}>
          {errorMessage(vacancies.error)}
        </ErrorNotice>
      ) : (
        <>
          <div className="hr-vacancy-bar">
            {workspace ? (
              <>
                {!!current && (
                  <VacancyPicker
                    jobs={visible.map((job) => ({
                      id: job.id,
                      name: vacancyText.display(job.name),
                      count: job.count,
                    }))}
                    layout={layout.data}
                    create={() => setOrganize("create")}
                    value={ident || ""}
                    choose={(id) => {
                      setSelected(id);
                      setPage(1);
                      setQ("");
                      setSearch("");
                      setStatus([]);
                      setPriority(false);
                      setHiddenView(false);
                    }}
                  />
                )}
                <div className="rc-vacancy-actions">
                  {current && (
                    <Button
                      variant="ghost"
                      aria-label={t("Edit vacancy")}
                      title={t("Edit vacancy")}
                      onClick={() => editJob(current)}
                    >
                      <Pencil size={16} />
                    </Button>
                  )}
                  {!!available.length && (
                    <VacancyList
                      mode={organize}
                      setMode={setOrganize}
                      layout={layout}
                      jobs={available}
                      changed={(id, muted) => {
                        client.setQueryData<Vacancy[]>(
                          ["hr-vacancies", user?.id],
                          (old) =>
                            old?.map((v) =>
                              v.id === id ? { ...v, muted } : v,
                            ),
                        );
                        if (muted && current?.id === id) {
                          setSelected("");
                          setQ("");
                          setSearch("");
                          setStatus([]);
                          setHiddenView(false);
                          setPage(1);
                          setPriority(false);
                          setFilters({
                            contact: "",
                            notes: false,
                            score_min: "",
                            score_max: "",
                            created_from: "",
                            created_to: "",
                          });
                        }
                        if (muted && incoming?.id === id)
                          setIncoming(undefined);
                        void vacancies.refetch();
                      }}
                    />
                  )}
                </div>
                {current && (
                  <Select
                    aria-label={ru ? "Порядок" : "Sort"}
                    value={sort}
                    onChange={(e) => {
                      setSort(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="latest">
                      {ru ? "Сначала новые" : "Newest first"}
                    </option>
                    <option value="match">
                      {ru ? "По соответствию" : "Professional match"}
                    </option>
                    <option value="oldest">
                      {ru ? "Сначала старые" : "Oldest first"}
                    </option>
                    <option value="name">{ru ? "По имени" : "Name"}</option>
                  </Select>
                )}
              </>
            ) : (
              <div
                className="hr-tabs"
                role="tablist"
                aria-label={t("Vacancies")}
              >
                {visible.map((v) => (
                  <button
                    key={v.id}
                    role="tab"
                    aria-selected={ident === v.id}
                    className={ident === v.id ? "active" : ""}
                    onClick={() => {
                      setSelected(v.id);
                      setPage(1);
                      setStatus([]);
                      setQ("");
                    }}
                  >
                    <BriefcaseBusiness size={16} />
                    <span>
                      {vacancyText.display(v.name)}
                      {v.archived ? ` (${t("Archived")})` : ""}
                    </span>
                    <small>{v.count}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
          {!current && workspace && available.length ? (
            <p>
              {ru
                ? "Все вакансии скрыты. Вернуть их можно в списке вакансий."
                : "All vacancies hidden. Use Vacancy list to restore them."}
            </p>
          ) : !current ? (
            <EmptyState
              title="No vacancies yet"
              action={
                <Button onClick={() => editJob("new")}>
                  {t("Add vacancy")}
                </Button>
              }
            >
              {t("Create a vacancy, then import its candidate workbook.")}
            </EmptyState>
          ) : (
            <section className="hr-board" ref={board}>
              {!workspace && (
                <div className="hr-board-heading">
                  <div className="min-zero">
                    <h2>{vacancyText.display(current.name)}</h2>
                    {current.description && (
                      <p className="hr-description">
                        {vacancyText.translating
                          ? t("Translating HR content…")
                          : vacancyText.display(current.description)}
                      </p>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    aria-label={t("Edit vacancy")}
                    onClick={() => {
                      editJob(current);
                      setError("");
                    }}
                  >
                    <Pencil size={17} />
                  </Button>
                </div>
              )}
              <div
                className={
                  workspace ? "hr-view-tabs roster-office" : "hr-view-tabs"
                }
                role="group"
                aria-label={t("Candidate visibility")}
              >
                <Button
                  variant={studio ? "ghost" : !hiddenView ? "primary" : "ghost"}
                  aria-pressed={!hiddenView}
                  onClick={() => {
                    setHiddenView(false);
                    setPriority(false);
                    setStatus([]);
                    setPage(1);
                  }}
                >
                  {!workspace && <Eye size={16} />}
                  {t("Visible candidates")}
                </Button>
                <Button
                  variant={studio ? "ghost" : hiddenView ? "primary" : "ghost"}
                  aria-pressed={hiddenView}
                  onClick={() => {
                    setHiddenView(true);
                    setPriority(false);
                    setStatus([]);
                    setPage(1);
                  }}
                >
                  {!workspace && <EyeOff size={16} />}
                  {t("Hidden candidates")}
                </Button>
              </div>
              <div className="hr-toolbar">
                <div className={workspace ? "hrp-search" : "hr-search"}>
                  <Search size={17} />
                  <input
                    aria-label={t("Search candidates")}
                    placeholder={t("Search name, email or phone")}
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                  />
                </div>
                {workspace && (
                  <Filter
                    values={channel}
                    label={ru ? "Источник" : "Source"}
                    all={ru ? "Все источники" : "All sources"}
                    change={(v) => {
                      setChannel(v);
                      setPage(1);
                    }}
                    options={Object.entries(channels).map(([value, label]) => ({
                      value,
                      icon: studio ? <SourceIcon id={value} /> : undefined,
                      label:
                        !ru && value === "manual"
                          ? "Manual"
                          : !ru && value === "other"
                            ? "Other"
                            : label,
                    }))}
                  />
                )}
                <StatusPicker
                  filter
                  values={status}
                  change={(v) => {
                    setStatus(v);
                    setPage(1);
                  }}
                  onManage={() => setManageStatuses(true)}
                />
                <Button
                  aria-pressed={priority}
                  onClick={() => {
                    setPriority(!priority);
                    setPage(1);
                  }}
                >
                  <Star size={16} fill={priority ? "currentColor" : "none"} />
                  {t("Priority")}
                </Button>
                <Button
                  aria-expanded={showFilters}
                  onClick={() => setShowFilters(!showFilters)}
                >
                  <SlidersHorizontal size={17} />
                  {t("Filters")}
                  {filterCount > 0 && <span>{filterCount}</span>}
                </Button>
              </div>
              {showFilters && (
                <div className="hr-filter-panel form-grid">
                  <Field label="Contact available">
                    <Select
                      value={filters.contact}
                      onChange={(e) => {
                        setFilters({ ...filters, contact: e.target.value });
                        setPage(1);
                      }}
                    >
                      <option value="">{t("Any contact")}</option>
                      <option value="email">{t("Email")}</option>
                      <option value="phone">{t("Phone")}</option>
                      <option value="telegram">Telegram</option>
                    </Select>
                  </Field>
                  <Field label="Notes">
                    <Select
                      value={String(filters.notes)}
                      onChange={(e) => {
                        setFilters({
                          ...filters,
                          notes: e.target.value === "true",
                        });
                        setPage(1);
                      }}
                    >
                      <option value="false">{t("Any candidate")}</option>
                      <option value="true">{t("With HR notes")}</option>
                    </Select>
                  </Field>
                  {(
                    [
                      ["score_min", "Minimum match"],
                      ["score_max", "Maximum match"],
                      ["created_from", "Added from"],
                      ["created_to", "Added through"],
                    ] as const
                  ).map(([key, label]) => (
                    <Field key={key} label={label}>
                      <StudioInput
                        type={key.startsWith("created_") ? "date" : "number"}
                        min={key.startsWith("score_") ? 0 : undefined}
                        max={key.startsWith("score_") ? 100 : undefined}
                        value={filters[key]}
                        onChange={(e) => {
                          setFilters({ ...filters, [key]: e.target.value });
                          setPage(1);
                        }}
                      />
                    </Field>
                  ))}
                  <div className="span-all">
                    <Button
                      variant="ghost"
                      disabled={!filterCount}
                      onClick={() => {
                        setFilters({
                          contact: "",
                          notes: false,
                          score_min: "",
                          score_max: "",
                          created_from: "",
                          created_to: "",
                        });
                        setPage(1);
                      }}
                    >
                      <X size={15} />
                      {t("Clear filters")}
                    </Button>
                  </div>
                </div>
              )}
              {query.isPending ? (
                <Loading layout="candidates" />
              ) : query.isError ? (
                <ErrorNotice retry={() => void query.refetch()}>
                  {errorMessage(query.error)}
                </ErrorNotice>
              ) : query.data?.items.length ? (
                <>
                  <div
                    key={
                      studio ? String(query.data.items[0].hidden) : undefined
                    }
                    className="hr-table-wrap"
                    aria-busy={query.isPlaceholderData}
                    ref={(node) => {
                      if (node) node.inert = query.isPlaceholderData;
                    }}
                  >
                    <table
                      className="hr-table"
                      lang={!studio ? undefined : ru ? "ru" : "en"}
                    >
                      <thead>
                        <tr>
                          <th className="hr-number">
                            {workspace ? (
                              <input
                                type="checkbox"
                                aria-label={
                                  ru
                                    ? "Выбрать всю страницу"
                                    : "Select this page"
                                }
                                checked={picked.length === pageIds.length}
                                ref={(el) => {
                                  if (el)
                                    el.indeterminate =
                                      !!picked.length &&
                                      picked.length < pageIds.length;
                                }}
                                onChange={(e) =>
                                  selectRows(e.target.checked ? pageIds : [])
                                }
                              />
                            ) : (
                              "№"
                            )}
                          </th>
                          <th>{t("Candidate")}</th>
                          {workspace && <th>{ru ? "Контакты" : "Contacts"}</th>}
                          {workspace ? (
                            <>
                              <th scope="col" className="rc-points">
                                {ru ? "Оценка" : "Score"}
                              </th>
                              <th scope="col" className="rc-english">
                                {t("English")}
                              </th>
                              <th scope="col" className="rc-duration">
                                {t("Experience")}
                              </th>
                            </>
                          ) : (
                            <th>{t("Experience & skills")}</th>
                          )}
                          <th>
                            {workspace ? t("Status") : t("Candidate status")}
                          </th>
                          <th>{t("Actions")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {query.data.items.map((c, index) => (
                          <tr
                            key={c.id}
                            data-has-reply={unreadById.has(c.id) || undefined}
                            className={c.priority ? "hr-priority" : ""}
                            onClick={(event) => {
                              if (
                                !studio ||
                                !workspace ||
                                pendingRows.has(c.id) ||
                                (event.target as Element).closest(
                                  "button, a, input, label, .hr-number, .hr-action-cell",
                                ) ||
                                window.getSelection()?.toString()
                              )
                                return;
                              event.currentTarget
                                .querySelector<HTMLButtonElement>(".hr-name")
                                ?.focus({ preventScroll: true });
                              setNotesFocus(false);
                              setCandidate(c);
                            }}
                          >
                            <td className="hr-number">
                              {workspace ? (
                                <input
                                  type="checkbox"
                                  aria-label={
                                    (ru ? "Выбрать " : "Select ") + c.name
                                  }
                                  checked={picked.includes(c.id)}
                                  onChange={(e) =>
                                    selectRows(
                                      e.target.checked
                                        ? [...picked, c.id]
                                        : picked.filter((id) => id !== c.id),
                                    )
                                  }
                                />
                              ) : (
                                (query.data!.page - 1) * pageSize + index + 1
                              )}
                            </td>
                            <td>
                              <div
                                className={
                                  studio
                                    ? "studio-candidate-heading"
                                    : undefined
                                }
                                style={
                                  studio ? undefined : { display: "contents" }
                                }
                              >
                                <button
                                  className="hr-name"
                                  disabled={pendingRows.has(c.id)}
                                  onClick={() => {
                                    setNotesFocus(false);
                                    setCandidate(c);
                                  }}
                                >
                                  {c.name}
                                </button>
                                {unreadById.has(c.id) && (
                                  <button
                                    type="button"
                                    className="studio-reply"
                                    aria-label={
                                      (ru ? "Новые ответы" : "New replies") +
                                      ", " +
                                      c.name +
                                      ", " +
                                      unreadById.get(c.id)
                                    }
                                    disabled={pendingRows.has(c.id)}
                                    onClick={() => {
                                      setMailStart(true);
                                      setNotesFocus(false);
                                      setCandidate(c);
                                    }}
                                  >
                                    <Mail size={14} />
                                    {unreadById.get(c.id)}
                                  </button>
                                )}
                              </div>
                              {workspace && c.created_at && (
                                <time className="rc-date">
                                  {new Date(c.created_at).toLocaleString(
                                    ru ? "ru-RU" : "en-US",
                                    {
                                      dateStyle: "medium",
                                      timeStyle: "short",
                                      timeZone: "Europe/Kyiv",
                                    },
                                  )}
                                </time>
                              )}
                              {workspace && <Source id={c.channel} />}
                              {!workspace && <CandidateContacts c={c} />}
                            </td>
                            {workspace && (
                              <td>
                                <CandidateContacts c={c} />
                              </td>
                            )}
                            {workspace ? (
                              <ScoreCells candidate={c} />
                            ) : (
                              <td>
                                <ScoreLine candidate={c} />
                              </td>
                            )}
                            <td>
                              {[c.status, ...(c.extra_statuses || [])].map(
                                (k) => (
                                  <span
                                    key={k}
                                    className={`hr-status hr-status-${k}`}
                                  >
                                    {studio && (
                                      <CandidateStatusMark status={k} />
                                    )}
                                    {statusLabel(statuses, k, language)}
                                  </span>
                                ),
                              )}
                            </td>

                            <td className="hr-action-cell">
                              <div className="hr-row-actions">
                                <Button
                                  variant="ghost"
                                  className={
                                    c.priority ? "hr-star-selected" : ""
                                  }
                                  aria-label={t(
                                    c.priority
                                      ? "Remove candidate priority"
                                      : "Prioritize candidate",
                                  )}
                                  aria-pressed={c.priority}
                                  disabled={pendingRows.has(c.id)}
                                  onClick={() =>
                                    void quickAction(c, "priority")
                                  }
                                >
                                  <Star
                                    size={17}
                                    fill={c.priority ? "currentColor" : "none"}
                                  />
                                </Button>
                                <Button
                                  variant="ghost"
                                  aria-label={t("Candidate note")}
                                  className={c.notes ? "hr-note-present" : ""}
                                  disabled={pendingRows.has(c.id)}
                                  onClick={() => {
                                    setNotesFocus(true);
                                    setCandidate(c);
                                  }}
                                >
                                  <StickyNote size={17} />
                                </Button>
                                <Button
                                  variant="ghost"
                                  aria-label={t(
                                    c.hidden
                                      ? "Restore candidate"
                                      : "Hide candidate",
                                  )}
                                  disabled={pendingRows.has(c.id)}
                                  onClick={() => void quickAction(c, "hidden")}
                                >
                                  {c.hidden ? (
                                    <Eye size={17} />
                                  ) : (
                                    <EyeOff size={17} />
                                  )}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <HRPagination
                    page={query.data.page}
                    pageSize={
                      query.isPlaceholderData
                        ? query.data.limit || pageSize
                        : pageSize
                    }
                    total={query.data.total}
                    onChange={goToPage}
                    sizeControl={
                      <div className="hr-page-size">
                        <Field label="Candidates per page">
                          <Select
                            value={pageSize}
                            onChange={(e) => {
                              const value = Number(e.target.value);
                              setPageSize(value);
                              studio ? goToPage(1) : setPage(1);
                              try {
                                localStorage.setItem(
                                  "wallpanels.hr.page-size",
                                  String(value),
                                );
                              } catch {
                                /* Preference is optional. */
                              }
                            }}
                          >
                            {[20, 50, 100].map((n) => (
                              <option key={n} value={n}>
                                {t("{0} / page", n)}
                              </option>
                            ))}
                          </Select>
                        </Field>
                      </div>
                    }
                  />
                </>
              ) : (
                <EmptyState
                  title={
                    hiddenView ? "No hidden candidates" : "No candidates found"
                  }
                >
                  {t(
                    hiddenView
                      ? "Hidden candidates appear here and can be restored at any time."
                      : "Import an Excel file or change your filters.",
                  )}
                </EmptyState>
              )}
            </section>
          )}
        </>
      )}
      <ModalPresence>
        {edit && (
          <Modal
            className={studio ? "studio-vacancy" : undefined}
            title={
              removing
                ? ru
                  ? "Удалить вакансию?"
                  : "Remove vacancy?"
                : edit === "new"
                  ? "Add vacancy"
                  : "Edit vacancy"
            }
            onClose={() => {
              if (!busy) setEdit(null);
            }}
          >
            {removing && edit !== "new" && (
              <>
                <div className="modal-body">
                  <strong>{edit.name}</strong>
                  <p>
                    {ru
                      ? "Приём откликов остановится. Вакансию и её кандидатов можно восстановить через «Добавить вакансию»."
                      : "Intake will stop. Restore this job and its candidates from Add vacancy."}
                  </p>
                  {error && (
                    <p role="alert" className="error-message">
                      {error}
                    </p>
                  )}
                </div>
                <footer className="modal-footer">
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setRemoving(false);
                      setError("");
                    }}
                  >
                    {t("Cancel")}
                  </Button>
                  <Button
                    busy={busy}
                    className="rc-remove-confirm"
                    onClick={() => void changeVisibility(edit, false)}
                  >
                    {ru ? "Подтвердить удаление" : "Confirm removal"}
                  </Button>
                </footer>
              </>
            )}
            <form hidden={removing} onSubmit={saveVacancy}>
              <div className="modal-body form-grid">
                <Field label="Vacancy name" className="span-all">
                  <input
                    name="name"
                    required
                    maxLength={160}
                    defaultValue={edit === "new" ? "" : edit.name}
                  />
                </Field>
                <Field
                  label={
                    ru
                      ? "Сообщение кандидату (необязательно)"
                      : "Candidate message (optional)"
                  }
                  className="span-all"
                >
                  <textarea
                    name="message"
                    rows={5}
                    maxLength={15000}
                    defaultValue={
                      edit === "new" ? "" : edit.template?.body || ""
                    }
                    placeholder={
                      ru
                        ? "Здравствуйте, {name}! Спасибо за отклик на вакансию «{vacancy}»."
                        : "Hello {name}, thank you for applying for {vacancy}."
                    }
                  />
                </Field>
                {workspace && (
                  <VacancySource
                    initial={edit === "new" ? null : edit.sheet}
                    value={source}
                    change={setSource}
                    busy={busy}
                  />
                )}
                {workspace && <ScoreEditor value={rubric} change={setRubric} />}
                {edit === "new" && removed.length > 0 && (
                  <details className="span-all rc-removed">
                    <summary>
                      {ru ? "Восстановить вакансию" : "Restore vacancy"}{" "}
                      {removed.length}
                    </summary>
                    {removed.map((v) => (
                      <div key={v.id}>
                        <span>{v.name}</span>
                        <Button
                          disabled={busy}
                          onClick={() => void changeVisibility(v, true)}
                        >
                          <RotateCcw size={14} />
                          {ru ? "Восстановить" : "Restore"}
                        </Button>
                      </div>
                    ))}
                  </details>
                )}
                {error && (
                  <p role="alert" className="error-message span-all">
                    {error}
                  </p>
                )}
              </div>
              <footer className="modal-footer">
                {edit !== "new" && (
                  <Button
                    disabled={busy}
                    className="rc-remove-job"
                    aria-label={ru ? "Удалить вакансию" : "Remove vacancy"}
                    variant="ghost"
                    onClick={() => {
                      setError("");
                      setRemoving(true);
                    }}
                  >
                    <Trash2 size={15} />
                    <span>{ru ? "Удалить вакансию" : "Remove vacancy"}</span>
                  </Button>
                )}
                <Button disabled={busy} onClick={() => setEdit(null)}>
                  {t("Cancel")}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  busy={busy}
                  disabled={
                    workspace && (!readySource(source) || source.pending)
                  }
                >
                  {workspace && source.mode === "excel"
                    ? ru
                      ? "Сохранить и выбрать Excel"
                      : "Save and choose Excel"
                    : t("Save vacancy")}
                </Button>
              </footer>
            </form>
          </Modal>
        )}
      </ModalPresence>
      <ModalPresence>
        {candidate && (
          <CandidateCard
            workspace={workspace}
            rubric={
              available.find((j) => j.id === candidate.vacancy_id)?.rubric ??
              defaultRubric
            }
            initial={candidate}
            mailStart={mailStart}
            unread={unreadById.get(candidate.id) ?? 0}
            vacancy={
              available.find((j) => j.id === candidate.vacancy_id)?.name || ""
            }
            focusNotes={notesFocus}
            onManageStatuses={() => setManageStatuses(true)}
            onClose={() => {
              setCandidate(null);
              setMailStart(false);
            }}
            onSaved={(c) => {
              setCandidate((old) =>
                old?.id === c.id && old.version <= c.version ? c : old,
              );
              refresh();
            }}
          />
        )}
      </ModalPresence>
      <ModalPresence>
        {manageStatuses && (
          <HRStatusManager close={() => setManageStatuses(false)} />
        )}
      </ModalPresence>
      <ModalPresence>
        {addingCandidate && (
          <ManualCandidate
            key={addingCandidate.id}
            initialFields={addingCandidate.intake_fields}
            vacancyName={addingCandidate.name}
            refresh={() => void refresh()}
            vacancyId={addingCandidate.id}
            close={() => setAddingCandidate(undefined)}
            onManage={() => setManageStatuses(true)}
            saved={(c) => {
              setAddingCandidate(undefined);
              setCandidate(c);
              void refresh();
              notify(t("Candidate added"));
            }}
          />
        )}
      </ModalPresence>
      <ModalPresence>
        {importing && (
          <ImportDialog
            vacancy={{
              ...importing,
              name: vacancyText.display(importing.name),
            }}
            onClose={() => setImporting(null)}
            onDone={(r) => {
              setHiddenView(false);
              setPage(1);
              refresh();
              setImporting(null);
              notify(
                t(
                  "Imported: {0}. Duplicates skipped: {1}.",
                  r.added,
                  r.duplicates,
                ),
              );
            }}
          />
        )}
      </ModalPresence>
    </div>
  );
}
// The video list stays mounted so that its page, filters and scroll survive.
export function InterviewCandidate({
  id,
  invitedAt,
  close,
}: {
  id: string;
  invitedAt: string;
  close: () => void;
}) {
  const { user } = useAuth();
  const ru = useI18n().language === "ru";
  const client = useQueryClient();
  const replies = useReplyCounts(user?.id);
  const [manage, setManage] = useState(false);
  const [saved, setSaved] = useState<Candidate>();
  const canRecruit = canAccess(user, "hr_preview_recruitment");
  const profile = useQuery({
    queryKey: ["interview-candidate", user?.id, id, invitedAt],
    queryFn: ({ signal }) =>
      request<{ candidate: Candidate; vacancy: string; rubric: Rubric }>(
        "/hr/video-interviews/sessions/" +
          id +
          "/candidate?" +
          new URLSearchParams({ invited_at: invitedAt }),
        { signal },
      ),
    enabled: canRecruit,
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
  if (!canRecruit) return null;
  if (!profile.data || profile.data.candidate.id !== id)
    return (
      <Modal title={ru ? "Карточка кандидата" : "Candidate"} onClose={close}>
        <div className="modal-body">
          {profile.isError || profile.data ? (
            <ErrorNotice retry={() => void profile.refetch()}>
              {ru
                ? "Не удалось открыть карточку кандидата"
                : "Could not open the candidate"}
            </ErrorNotice>
          ) : (
            <Loading layout="questions" />
          )}
        </div>
      </Modal>
    );
  const { candidate, vacancy, rubric } = profile.data;
  return (
    <div className="hr-page rc-board hrp-workspace iv-profile-host">
      <CandidateCard
        workspace
        rubric={rubric ?? defaultRubric}
        vacancy={vacancy}
        initial={
          saved && saved.version >= candidate.version ? saved : candidate
        }
        mailStart={false}
        unread={replies.data?.find((r) => r.candidate === id)?.count ?? 0}
        onManageStatuses={() => setManage(true)}
        onClose={close}
        onSaved={(next) => {
          if (next.id !== id) return;
          setSaved((old) => (old && old.version > next.version ? old : next));
          for (const key of [
            "hr-candidates",
            "hr-report",
            "video-sessions",
            "hr-vacancies",
          ])
            void client.invalidateQueries({ queryKey: [key] });
        }}
      />
      <ModalPresence>
        {manage && <HRStatusManager close={() => setManage(false)} />}
      </ModalPresence>
    </div>
  );
}

function CandidateCard({
  workspace,
  rubric,
  initial: c,
  mailStart,
  unread,
  vacancy,
  focusNotes = false,
  onClose,
  onSaved,
  onManageStatuses,
}: {
  onManageStatuses: () => void;
  workspace: boolean;
  rubric: Rubric;
  initial: Candidate;
  mailStart: boolean;
  unread: number;
  vacancy: string;
  focusNotes?: boolean;
  onClose: () => void;
  onSaved: (c: Candidate) => void;
}) {
  const { t } = useI18n();
  const studio = useStudio();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invite, setInvite] = useState("");
  const reviewCache = useQueryClient();
  const [composeId, compose] = useState(0);
  const [offer, setOffer] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const [messageVersion, syncMessage] = useState(0);
  const [cardTab, setCardTab] = useState<
    "ai" | "application" | "mail" | "interview" | "history"
  >(mailStart ? "mail" : focusNotes ? "application" : "ai");
  useEffect(() => {
    if (workspace && panel.current) panel.current.scrollTop = 0;
    else
      document.querySelector("dialog.hr-review-modal[open]")?.scrollTo?.(0, 0);
  }, [cardTab]);
  const notesInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focusNotes) notesInput.current?.focus();
  }, [focusNotes]);
  const { language } = useI18n();
  const djinni = /^https:\/\/djinni\.co\/home\/inbox\/\d+\/$/.test(c.source);
  const work =
    djinni ||
    /^https:\/\/www\.work\.ua\/employer\/my\/applicants\/\d+\/\?jobId=\d+$/.test(
      c.source,
    );
  const items = professional(c.answers).filter(
    ([k]) =>
      !workspace ||
      (!work && c.source !== "Manual") ||
      (!Object.values(detailFields).includes(k) && !k.startsWith("field_")),
  );
  const answersText = useHRLocalization(
    { scope: "candidate", candidate_id: c.id },
    [...items.flatMap(([question, answer]) => [question, answer])],
    cardTab === "application",
  );
  const [draft, setDraft] = useState({
    name: c.name,
    email: c.email,
    phone: c.phone,
    notes: c.notes,
    telegram_username: c.telegram_username || "",
  });
  const [origin, setOrigin] = useState(c.channel);
  const [scoreChanges, setScoreChanges] = useState<ScoreChanges>({});
  const changedScore = Object.keys(scoreChanges).length > 0;
  const details = detailsFrom(c.answers);
  function syncProfile(person: Candidate) {
    if (person.id === c.id && person.version > c.version) onSaved(person);
  }
  const dirty =
    changedScore ||
    origin !== c.channel ||
    draft.name !== c.name ||
    draft.phone !== c.phone ||
    draft.email !== c.email ||
    draft.notes !== c.notes ||
    draft.telegram_username !== (c.telegram_username || "");
  const dismiss = useCandidateDismiss(dirty, busy, onClose);
  async function changeStatus(status: string, extra?: string[]) {
    if (busy || (!extra && status === c.status)) return;
    setBusy(true);
    setError("");
    try {
      onSaved(
        await patch<Candidate>(`/hr/candidates/${c.id}/quick`, {
          version: c.version,
          status,
          ...(extra ? { extra_statuses: extra } : {}),
        }),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function star() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      onSaved(
        await patch<Candidate>(`/hr/candidates/${c.id}/quick`, {
          version: c.version,
          priority: !c.priority,
        }),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onSaved(
        await patch<Candidate>(`/hr/candidates/${c.id}`, {
          version: c.version,
          name: draft.name,
          ...(changedScore ? { score_overrides: scoreChanges } : {}),
          channel: origin,
          email: draft.email,
          phone: draft.phone,
          status: c.status,
          priority: c.priority,
          location: c.location,
          location_verified: c.location_verified,
          notes: draft.notes,
          telegram_username: draft.telegram_username || null,
        }),
      );
      if (changedScore)
        reviewCache.removeQueries({ queryKey: ["hr-ai", c.id], exact: true });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const flags = c.contact_flags.length > 0 && (
    <div className="hr-contact-flags">
      <MapPin size={16} />
      <span>
        <strong>
          {language === "ru"
            ? "Уточните местонахождение кандидата"
            : "Confirm the candidate’s location"}
        </strong>
        <span>
          {c.contact_flags
            .map((flag) =>
              flag === "phone_plus7"
                ? language === "ru"
                  ? "телефон +7"
                  : "+7 phone number"
                : language === "ru"
                  ? "почта .ru"
                  : ".ru email",
            )
            .join(", ")}
        </span>
        <small>
          {t(
            "Contact details do not establish citizenship or residence and do not affect priority.",
          )}
        </small>
      </span>
    </div>
  );
  return (
    <Modal
      title={c.name}
      wide
      className={workspace ? "hr-review-modal rc-profile" : "hr-review-modal"}
      closeOnBackdrop={false}
      onClose={dismiss}
      description={
        workspace &&
        (studio ? (
          <span className="rc-profile-role">
            <span>{vacancy}</span>
            <Source id={c.channel || "other"} />
          </span>
        ) : (
          <span className="rc-profile-role">{vacancy}</span>
        ))
      }
    >
      <div className={workspace ? "rc-profile-main" : undefined}>
        <div className="modal-body hr-candidate-body">
          <div className="hr-candidate-contact">
            <Button
              variant="ghost"
              className="hr-card-priority"
              aria-label={t(
                c.priority
                  ? "Remove candidate priority"
                  : "Prioritize candidate",
              )}
              aria-pressed={c.priority}
              disabled={busy}
              onClick={() => void star()}
            >
              <Star size={20} fill={c.priority ? "currentColor" : "none"} />
            </Button>
            {workspace ? (
              <>
                {c.email && (
                  <span className="rc-identity">
                    <span className="contact-symbol mail">
                      <Mail size={16} aria-hidden />
                    </span>
                    <CopyContact value={c.email} kind="email" />
                  </span>
                )}
                {c.phone && (
                  <span className="rc-identity">
                    <span className="contact-symbol phone">
                      <Phone size={15} fill="currentColor" aria-hidden />
                    </span>
                    <CopyContact value={c.phone} kind="phone" />
                  </span>
                )}
              </>
            ) : (
              <>
                <CopyContact value={c.email} kind="email" />
                <CopyContact value={c.phone} kind="phone" />
              </>
            )}
            <StatusPicker
              disabled={busy}
              values={[c.status, ...(c.extra_statuses || [])]}
              change={([primary, ...rest]) => void changeStatus(primary, rest)}
              onManage={onManageStatuses}
            />
            {!workspace && cardTab !== "mail" && (
              <Button
                className="rc-write"
                onClick={() => {
                  compose((v) => v + 1);
                  setCardTab("mail");
                }}
              >
                <Mail size={16} />
                {language === "ru" ? "Написать письмо" : "Write email"}
              </Button>
            )}
            <CandidateLink key={c.id} id={c.id} />
            <HireCandidate candidate={c} vacancy={vacancy} />
          </div>
          {!workspace && flags}
          {studio ? (
            <>
              {" "}
              <div
                className="hr-card-tabs"
                role="tablist"
                aria-label={t("Candidate card")}
                onKeyDown={(event) => {
                  const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
                  if (!keys.includes(event.key)) return;
                  const tabs = Array.from(
                    event.currentTarget.querySelectorAll<HTMLButtonElement>(
                      '[role="tab"]',
                    ),
                  );
                  const index = tabs.indexOf(event.target as HTMLButtonElement);
                  if (index < 0) return;
                  event.preventDefault();
                  const next =
                    event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? tabs.length - 1
                        : (index +
                            (event.key === "ArrowRight" ? 1 : -1) +
                            tabs.length) %
                          tabs.length;
                  tabs[next].focus();
                  tabs[next].click();
                }}
              >
                <Button
                  role="tab"
                  aria-selected={cardTab === "ai"}
                  tabIndex={cardTab === "ai" ? 0 : -1}
                  aria-controls="hr-ai-panel"
                  variant="ghost"
                  onClick={() => setCardTab("ai")}
                >
                  {workspace && <ScanText size={16} />}
                  <span className="tab-full">{t("Application review")}</span>
                  <span className="tab-short">
                    {language === "ru" ? "Разбор" : "Review"}
                  </span>
                </Button>
                <Button
                  role="tab"
                  aria-selected={cardTab === "application"}
                  tabIndex={cardTab === "application" ? 0 : -1}
                  aria-controls="hr-application-panel"
                  variant="ghost"
                  onClick={() => setCardTab("application")}
                >
                  {workspace && <NotebookPen size={16} />}
                  <span className="tab-full">{t("Application & notes")}</span>
                  <span className="tab-short">
                    {language === "ru" ? "Анкета" : "Form"}
                  </span>
                </Button>
                {(["mail", "interview", "history"] as const).map((tab, i) => (
                  <Button
                    key={tab}
                    role="tab"
                    aria-selected={cardTab === tab}
                    tabIndex={cardTab === tab ? 0 : -1}
                    aria-controls={"hr-" + tab + "-panel"}
                    variant="ghost"
                    onClick={() => setCardTab(tab)}
                  >
                    {!workspace ? null : tab === "mail" ? (
                      <Mail size={16} />
                    ) : tab === "history" ? (
                      <History size={16} />
                    ) : (
                      <Video size={16} />
                    )}
                    <span className="tab-full">
                      {
                        (language === "ru"
                          ? ["Почта", "Видеоинтервью", "История"]
                          : ["Email", "Video interview", "History"])[i]
                      }
                    </span>
                    <span className="tab-short">
                      {
                        (language === "ru"
                          ? ["Почта", "Видео", "История"]
                          : ["Email", "Video", "History"])[i]
                      }
                    </span>
                    {tab === "mail" && unread > 0 && (
                      <b className="studio-unread-count">{unread}</b>
                    )}
                  </Button>
                ))}
              </div>
            </>
          ) : (
            <>
              {" "}
              <div
                className="hr-card-tabs"
                role="tablist"
                aria-label={t("Candidate card")}
              >
                <Button
                  role="tab"
                  aria-selected={cardTab === "ai"}
                  aria-controls="hr-ai-panel"
                  variant="ghost"
                  onClick={() => setCardTab("ai")}
                >
                  {workspace && <ScanText size={16} />}
                  {t("Application review")}
                </Button>
                <Button
                  role="tab"
                  aria-selected={cardTab === "application"}
                  aria-controls="hr-application-panel"
                  variant="ghost"
                  onClick={() => setCardTab("application")}
                >
                  {workspace && <NotebookPen size={16} />}
                  {t("Application & notes")}
                </Button>
                {(["mail", "interview", "history"] as const).map((tab, i) => (
                  <Button
                    key={tab}
                    role="tab"
                    aria-selected={cardTab === tab}
                    aria-controls={"hr-" + tab + "-panel"}
                    variant="ghost"
                    onClick={() => setCardTab(tab)}
                  >
                    {!workspace ? null : tab === "mail" ? (
                      <Mail size={16} />
                    ) : tab === "history" ? (
                      <History size={16} />
                    ) : (
                      <Video size={16} />
                    )}
                    {
                      (language === "ru"
                        ? ["Почта", "Видеоинтервью", "История"]
                        : ["Email", "Video interview", "History"])[i]
                    }
                  </Button>
                ))}
              </div>
            </>
          )}
          <div className="rc-profile-scroll" ref={panel}>
            <div id="hr-mail-panel" role="tabpanel" hidden={cardTab !== "mail"}>
              <MailTab
                key={messageVersion}
                legacy={!workspace}
                composeId={composeId}
                offer={offer}
                active={cardTab === "mail"}
                candidate={c}
                vacancy={vacancy}
                invite={invite}
              />
            </div>
            {cardTab === "interview" && (
              <div id="hr-interview-panel" role="tabpanel">
                <CandidateInterview
                  candidateId={c.id}
                  vacancyId={c.vacancy_id}
                  onInvite={(link) => {
                    setInvite(link);
                    setCardTab("mail");
                  }}
                />
              </div>
            )}
            {cardTab === "history" && (
              <div id="hr-history-panel" role="tabpanel">
                <HistoryTab candidate={c} />
              </div>
            )}
            <div id="hr-ai-panel" role="tabpanel" hidden={cardTab !== "ai"}>
              <CandidateFiles
                active={cardTab === "ai"}
                id={c.id}
                indexed={onSaved}
                reviewed={() => setCardTab("ai")}
              />
              {studio && workspace && <ProfileFacts candidate={c} />}
              <CandidateAI
                experience={details.experience}
                onProfile={syncProfile}
                name={c.name}
                vacancy={vacancy}
                onMessageSaved={() => {
                  setOffer("");
                  setInvite("");
                  syncMessage((n) => n + 1);
                }}
                legacyMessage={!workspace}
                onCompose={
                  !workspace
                    ? (text) => {
                        setOffer(text);
                        setCardTab("mail");
                      }
                    : undefined
                }
                key={c.id}
                id={c.id}
                active={cardTab === "ai"}
              />
            </div>
            <div
              id="hr-application-panel"
              role="tabpanel"
              hidden={cardTab !== "application"}
            >
              {workspace && flags}
              <form id="hr-card-edit" onSubmit={save} className="form-grid">
                {workspace && (
                  <h3 className="span-all">
                    {language === "ru"
                      ? "Контактные данные"
                      : "Contact details"}
                  </h3>
                )}
                {workspace && (
                  <SourceButtons value={origin} change={setOrigin} />
                )}
                <Field label={language === "ru" ? "Имя" : "Name"}>
                  <input
                    required
                    value={draft.name}
                    maxLength={240}
                    onChange={(e) =>
                      setDraft({ ...draft, name: e.target.value })
                    }
                  />
                </Field>
                <Field label="Email">
                  <input
                    value={draft.email}
                    maxLength={320}
                    onChange={(e) =>
                      setDraft({ ...draft, email: e.target.value })
                    }
                  />
                </Field>
                <Field label={language === "ru" ? "Телефон" : "Phone"}>
                  <input
                    value={draft.phone}
                    maxLength={100}
                    onChange={(e) =>
                      setDraft({ ...draft, phone: e.target.value })
                    }
                  />
                </Field>
                <Field label="Telegram username" className="hr-telegram-field">
                  <input
                    name="telegram_username"
                    maxLength={200}
                    value={draft.telegram_username}
                    onChange={(e) =>
                      setDraft({ ...draft, telegram_username: e.target.value })
                    }
                    placeholder={t("@username or https://t.me/username")}
                    autoComplete="off"
                  />
                </Field>
                <Field label="HR notes" className="span-all">
                  <textarea
                    name="notes"
                    ref={notesInput}
                    rows={3}
                    maxLength={20000}
                    value={draft.notes}
                    onChange={(e) =>
                      setDraft({ ...draft, notes: e.target.value })
                    }
                  />
                </Field>
              </form>
              {workspace && (c.source === "Manual" || work) && (
                <ApplicationDetails fields={c.intake_fields} values={details} />
              )}
              <div className="cv-additional">
                {answersText.translating && (
                  <p role="status">{t("Translating HR content…")}</p>
                )}
                {language === "en" && answersText.isError && (
                  <ErrorNotice retry={() => void answersText.refetch()}>
                    {t("Could not translate the HR content. Please try again.")}
                  </ErrorNotice>
                )}
                {!answersText.translating &&
                  !(language === "en" && answersText.isError) && (
                    <>
                      {!!items.length && (
                        <section className="cv-info">
                          <h3>{t("Application answers")}</h3>
                          {items.map(([k, v]) => (
                            <ApplicationAnswer
                              question={k}
                              key={k}
                              label={answersText.display(k)}
                              value={
                                k === "Ссылки"
                                  ? v
                                  : answersText.display(v) || "—"
                              }
                            />
                          ))}
                        </section>
                      )}
                    </>
                  )}
                {c.answers["Исходная анкета"] && (
                  <OriginalApplication
                    key={c.id}
                    id={c.id}
                    work={work && !djinni}
                    text={c.answers["Исходная анкета"]}
                  />
                )}
                <ScoreDetail
                  candidate={c}
                  rubric={rubric}
                  changes={scoreChanges}
                  onChange={setScoreChanges}
                  disabled={busy}
                />
                {work && (
                  <a
                    className="cv-source"
                    href={c.source}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {language === "ru"
                      ? "Открыть отклик на " + (djinni ? "Djinni" : "Work.ua")
                      : "View application on " +
                        (djinni ? "Djinni" : "Work.ua")}
                  </a>
                )}
              </div>
            </div>
          </div>
          {error && <ErrorNotice>{t(error)}</ErrorNotice>}
        </div>
        {(!studio || cardTab === "application") && (
          <footer className="modal-footer">
            <Button disabled={busy} onClick={dismiss}>
              {t(cardTab !== "application" ? "Close" : "Cancel")}
            </Button>
            {cardTab === "application" && (
              <Button
                type="submit"
                form="hr-card-edit"
                busy={busy}
                variant="primary"
              >
                {t("Save changes")}
              </Button>
            )}
          </footer>
        )}
      </div>
    </Modal>
  );
}

function CandidateContacts({ c }: { c: Candidate }) {
  return (
    <>
      {c.email && (
        <div className="candidate-contact-line">
          <span className="contact-symbol mail">
            <Mail size={13} aria-hidden />
          </span>
          <CopyContact
            value={c.email}
            kind="email"
            className={
              c.contact_flags.includes("email_ru") ? "hr-contact-review" : ""
            }
          />
        </div>
      )}
      {c.phone && (
        <div className="candidate-contact-line hr-phone-row">
          <span className="contact-symbol phone">
            <Phone size={12} fill="currentColor" aria-hidden />
          </span>
          <CopyContact
            value={c.phone}
            kind="phone"
            className={
              c.contact_flags.includes("phone_plus7") ? "hr-contact-review" : ""
            }
          />
        </div>
      )}
    </>
  );
}
