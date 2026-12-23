import { Loading } from "../components/PulseLoading";
import { ModalPresence, useDialogMotion } from "../components/ui";
import CountUp from "../components/CountUp";
import { RosterSync } from "../components/RosterSync";
import {DocumentLink} from "../components/DocumentLink";
import { useStudio } from "../components/studioContext";
import {
  UsersThreeIcon,
  PauseCircleIcon,
  TreeStructureIcon,
  CalendarMinusIcon,
  AirplaneTiltIcon,
  ArrowUpRightIcon,
} from "@phosphor-icons/react";
import { useI18n as useLocale } from "../lib/i18n";
import { HR_PREVIEW_PAGES as sectionsList } from "../lib/access";
import { WorkspaceTabs } from "../components/WorkspaceTabs";
import {
  DriveDocuments,
  FolderLink,
  StaffDocuments,
} from "../components/DriveDocuments";
import { StaffEditor } from "../components/StaffEditor";
import RequestCalendar from "../components/RequestCalendar";
import PilotAvatar from "../components/PilotAvatar";
import { PopupDetails } from "../components/Popup";
import { useHRSync } from "../lib/useHRSync";
import AssignOnboarding from "../components/AssignOnboarding";
import { HRProgress } from "../components/HRProgress";
import {
  HRSourcePanel,
  SourceStatus,
  HRSourceCatalog,
} from "../components/HRSourceCatalog";
import {TeamLeave} from "../components/LeavePolicy";
import HRRequests from "../components/HRRequests";
import EmployeeAvatar, {
  EmployeeContact,
  telegramLabel,
} from "../components/EmployeeAvatar";
import { useHRTeam } from "../lib/useHRTeam";
import { employeeToday, countLabel } from "../lib/employeePilot";
import { projectPilot } from "../lib/hrPilot";
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  History,
  Archive,
  Pencil,
  UserPlus,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Columns3,
  ContactRound,
  BriefcaseBusiness,
  NotebookText,
  Download,
  FileText,
  Info,
  List,
  Network,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { hrQuery } from "../lib/hrQuery";
import { errorMessage, download, request } from "../lib/api";
import {
  filterPreviewRows,
  isHRPreviewSection,
  leavePeriod,
  leaveIntersects,
  monthDays,
  previewDate,
  previewDay,
  previewInitials,
  previewText,
  safePreviewUrl,
  type HRPreviewData,
  type HRPreviewSection,
  type PreviewColumn,
  type PreviewRow,
  type PreviewSource,
} from "../lib/hrPreview";
import { useAuth } from "../lib/auth";
import Select from "../components/Select";
import "./hr-preview.css";
import "./staff-sheet.css";

const loadMap = () => import("../components/DepartmentMap");
const DepartmentMap = lazy(loadMap);

const meta: Record<HRPreviewSection, { title: string }> = {
  overview: { title: "Обзор" },
  recruitment: { title: "Рекрутинг" },
  employees: { title: "Сотрудники" },
  leave: { title: "Отпуска и отсутствия" },
  documents: { title: "Документы" },
  onboarding: { title: "Адаптация" },
  compensation: { title: "Начисления" },
  analytics: { title: "Аналитика" },
  settings: { title: "Настройки" },
};

function Pill({
  children,
  tone = "neutral",
  state,
}: {
  children: ReactNode;
  tone?: "neutral" | "green" | "amber";
  state?: string;
}) {
  return (
    <span
      className={`hrp-pill hrp-pill--${tone}`}
      data-state={state?.trim().toLowerCase()}
    >
      {children}
    </span>
  );
}
function SourceLink({ url, children }: { url?: unknown; children: ReactNode }) {
  const href = safePreviewUrl(url);
  return href ? (
    <a
      className="hrp-source-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <ArrowUpRight size={13} />
    </a>
  ) : (
    <span>{children}</span>
  );
}
function Empty({
  title,
  text,
  clear,
}: {
  title: string;
  text: string;
  clear?: () => void;
}) {
  return (
    <div className="hrp-empty">
      <h3>{title}</h3>
      <p>{text}</p>
      {clear && (
        <button className="hrp-button" onClick={clear}>
          Сбросить фильтры
        </button>
      )}
    </div>
  );
}
function Cell({
  row,
  column,
  employee,
}: {
  row: PreviewRow;
  column: PreviewColumn;
  employee?: boolean;
}) {
  const value = row[column.key],
    text = previewText(value);
  if (column.key === "url" && !text) {
    if (Array.isArray(row.drive_files) && row.drive_files.length)
      return <span>Google Диск</span>;
    if (Array.isArray(row.local_files) && row.local_files.length)
      return <span>Estimate</span>;
  }
  if (!text) return <span className="hrp-missing">—</span>;
  if (
    column.type === "link" ||
    column.type === "url" ||
    /(^url$|_url$)/.test(column.key)
  )
    return <SourceLink url={value}>Открыть</SourceLink>;
  if (column.type === "date" || /(_date$|_at$)/.test(column.key))
    return <span className="hrp-nowrap">{previewDate(value)}</span>;
  if (["status", "stage", "approval_status", "raw_status"].includes(column.key))
    return (
      <Pill state={text}>
        {employee && (
          <i
            aria-hidden="true"
            className="roster-dot"
            data-status={text.toLowerCase()}
          />
        )}
        {(
          {
            ready: "Подключён",
            partial: "Частично",
            unavailable: "Не подключён",
            error: "Ошибка чтения",
            active: "Работает",
            inactive: "Не работает",
            paused: "На паузе",
          } as Record<string, string>
        )[text.toLowerCase()] || text}
      </Pill>
    );
  if (row.pilot_id && column.key === "employee_name")
    return (
      <span className="hrp-person">
        <PilotAvatar
          person={row.pilot_person as import("../lib/useHRTeam").TeamPerson}
          size={28}
        />
        {text}
      </span>
    );
  if (employee && column.key === "phone")
    return <EmployeeContact value={value} />;
  if (employee && column.key === "name")
    return (
      <span className="hrp-person">
        <EmployeeAvatar row={row} className="hrp-avatar" />
        <span>{text}</span>
      </span>
    );
  if (["name", "employee_name", "candidate_name"].includes(column.key))
    return <span className="hrp-person">{text}</span>;
  return (
    <span className="hrp-cell-text" title={text}>
      {text}
    </span>
  );
}

const CorporateDocuments = lazy(() => import("../components/CorporateDocuments"));

export default function HRPreview({
  section: suppliedSection,
}: {
  section?: HRPreviewSection;
}) {
  const { user } = useAuth();
  const params = useParams();
  const [searchParams] = useSearchParams();
  const section =
    suppliedSection ||
    (isHRPreviewSection(params.section) ? params.section : "overview");
  const miami =
    (section === "employees" || section === "documents") &&
    searchParams.get("office") === "miami";
  return (
    <PreviewWorkspace
      miami={miami}
      key={`${user?.id || "anonymous"}-${section}-${miami}-${user?.hr_preview_sections?.join(",")}`}
      section={section}
    />
  );
}

function PreviewWorkspace({
  section,
  miami,
}: {
  section: HRPreviewSection;
  miami: boolean;
}) {
  const details = meta[section];
  const studio = useStudio();
  const { language: locale } = useLocale();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const hasLibrary = section === "documents" && !!(user?.owner_preview || user?.hr_preview_pilot);
  const library = hasLibrary && params.get("view") === "corporate";
  // In Studio, WorkspaceTabs owns the refresh timer for this same query.
  const { data: documentBadge } = useQuery({
    queryKey: ["corporate-badge", user?.id, true],
    queryFn: () => request<{ count: number }>("/corporate/hr/badge"),
    enabled: hasLibrary && !studio,
    refetchInterval: 20000,
    retry: false,
  });
  const [editor, setEditor] = useState<PreviewRow | null>(null);
  const query = useQuery<HRPreviewData>({
    ...(miami && section === "employees"
      ? {
          queryKey: ["hr-preview", user?.id, "miami"] as const,
          queryFn: ({ signal }: { signal: AbortSignal }) =>
            request<HRPreviewData>("/staff-office/miami", { signal }),
          retry: 1,
        }
      : hrQuery(user?.id, section, user?.hr_preview_sections, miami)),
    refetchInterval: section === "employees" ? 30000 : 300_000,
    refetchOnReconnect: true,
    refetchOnWindowFocus: section === "employees",
    enabled: !library && !!user?.hr_preview_sections?.includes(section),
  });
  const sync = useHRSync("hr-preview", section, library ? undefined : query.data);
  const { state: pilot, query: teamQuery } = useHRTeam(section === "onboarding");
  const [selection, setSelection] = useState<{ id: string } | null>(null);
  const data = useMemo(
    () => projectPilot(query.data, pilot, user),
    [query.data, pilot, user],
  );
  const asOf = pilot ? employeeToday() : data?.as_of || data?.captured_at;

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>(() =>
    !studio
      ? {}
      : Object.fromEntries(
          [...new URLSearchParams(location.search)].filter(
            ([key]) => key === "department" || key === "status",
          ),
        ),
  );
  const [view, setView] = useState<"table" | "board" | "calendar" | "history">(
    section === "leave" ? "calendar" : "table",
  );
  const miamiFiles = section === "documents" && miami;
  const [unassigned, setUnassigned] = useState(false);
  const isMap = section === "employees" && params.get("view") === "map";
  const isArchive = section === "employees" && params.get("view") === "archive";
  const switchOffice = (showMiami: boolean) =>
    setParams(showMiami ? { office: "miami" } : {}, { replace: true });
  const showMap = (map: boolean | "archive") => {
    const next = new URLSearchParams(params);
    if (isArchive || map === "archive") clear();
    if (map) next.set("view", map === "archive" ? "archive" : "map");
    else next.delete("view");
    setParams(next, { replace: true });
  };
  const [mapStatus, setMapStatus] = useState<string>();
  const status = isMap
    ? (mapStatus ?? (filters.status || "current"))
    : filters.status;
  const [selected, setSelected] = useState<PreviewRow | null>(null);
  const openRow = (row: PreviewRow) => {
    if (row.pilot_id) setSelection({ id: String(row.pilot_id) });
    else setSelected(row);
  };
  const [sourceOpen, setSourceOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportRows = async () => {
    setExporting(true);
    setExportError("");
    try {
      await download(
        miami ? "/staff-office/miami/export" : `/hr-preview/export/${section}`,
        miami ? "Сотрудники Майами.xlsx" : `HR ${details.title}.xlsx`,
      );
    } catch (error) {
      setExportError(errorMessage(error));
    } finally {
      setExporting(false);
    }
  };
  const [page, setPage] = useState(1);
  const [columnKeys, setColumnKeys] = useState<string[] | null>(null);
  const [sort, setSort] = useState<{ key: string; direction: 1 | -1 } | null>(
    null,
  );
  const searchRef = useRef<HTMLInputElement>(null);
  const rows = useMemo(
      () =>
        section === "employees"
          ? (data?.rows || []).filter((r) => !!r.archived === isArchive)
          : section === "documents"
            ? ((unassigned ? data?.unassigned : data?.rows) || []).map(
                (r): PreviewRow => ({
                  ...r,
                  file_count:
                    (Array.isArray(r.drive_files) ? r.drive_files.length : 0) +
                      (Array.isArray(r.local_files)
                        ? r.local_files.length
                        : 0) ||
                    (miamiFiles || (r.staff_key && !r.url) ? 0 : undefined),
                }),
              )
            : data?.rows || [],
      [
        data?.rows,
        data?.unassigned,
        section,
        isArchive,
        unassigned,
        miamiFiles,
      ],
    ),
    columns = useMemo(
      () =>
        section === "documents"
          ? [
              {
                key: "employee_name",
                label: unassigned ? "Папка или группа файлов" : "Сотрудник",
              },
              ...(data?.rows.some(
                (r) =>
                  Array.isArray(r.drive_files) || Array.isArray(r.local_files),
              )
                ? [{ key: "file_count", label: "Файлов" }]
                : []),
              { key: "url", label: "Хранилище", type: "url" },
            ]
          : (data?.columns || []).map((c) =>
              section === "employees" && c.key === "phone"
                ? { ...c, label: "Контакт" }
                : c,
            ),
      [data?.columns, data?.rows, section, unassigned],
    );
  const preferred: Partial<Record<HRPreviewSection, string[]>> = {
    recruitment: [
      "name",
      "vacancy",
      "raw_status",
      "stage",
      "source_created_at",
      "phone",
    ],
    employees: miami
      ? ["name", "phone", "location", "department", "employment", "status"]
      : ["name", "title", "department", "status", "location", "start_date"],
    leave: [
      "employee_name",
      "start_date",
      "end_date",
      "type",
      "approval_status",
    ],
    analytics: ["name", "value"],
    settings: [
      "name",
      "title",
      "status",
      "row_count",
      "last_success_at",
      "detail",
    ],
  };
  const visibleColumns = columns.filter((column) =>
    columnKeys
      ? columnKeys.includes(column.key)
      : (!preferred[section] || preferred[section]!.includes(column.key)) &&
        !(
          section === "recruitment" &&
          column.key === "stage" &&
          columns.some((item) => item.key === "raw_status")
        ),
  );
  const filterKeys = (
    section === "recruitment"
      ? ["vacancy", "stage"]
      : section === "employees"
        ? ["department", "status"]
        : section === "leave"
          ? ["type", "approval_status"]
          : ["type", "status"]
  ).filter(
    (key) =>
      columns.some((column) => column.key === key) &&
      new Set(rows.map((row) => previewText(row[key])).filter(Boolean)).size >
        1,
  );
  const filtered = useMemo(() => {
    const currentTeam = isMap && status === "current";
    const result = filterPreviewRows(
      currentTeam
        ? rows.filter((row) =>
            /^(active|paused)$/i.test(previewText(row.status)),
          )
        : rows,
      columns,
      search,
      isMap ? { ...filters, status: currentTeam ? "" : status || "" } : filters,
    );
    if (sort)
      result.sort(
        (a, b) =>
          previewText(a[sort.key]).localeCompare(
            previewText(b[sort.key]),
            "ru",
            { numeric: true },
          ) * sort.direction,
      );
    return result;
  }, [rows, columns, search, filters, sort, isMap, status]);
  const lastPage = Math.max(1, Math.ceil(filtered.length / 25)),
    currentPage = Math.min(page, lastPage);
  const stages = [
    ...new Set(rows.map((row) => previewText(row.stage)).filter(Boolean)),
  ];
  const hasBoard =
    section === "recruitment" &&
    stages.length > 0 &&
    stages.length <= 12 &&
    stages.some(
      (stage) =>
        !/^(created|complete|test|тест|не указан|этап hr не нормализован)$/i.test(
          stage,
        ),
    ) &&
    !stages.some((stage) => /^(created|complete)$/i.test(stage));
  const hasCalendar =
    section === "leave" && rows.some((row) => previewDay(row.start_date));
  // Preserve the chosen calendar while the date rows are still on the way.
  const showCalendar = hasCalendar || (section === "leave" && query.isLoading);
  const activeView = view === "calendar" && !showCalendar ? "table" : view;
  const clear = () => {
    setSearch("");
    setFilters({});
    setMapStatus(isMap ? "" : undefined);
    setPage(1);
  };
  const hasFilters =
    !!search ||
    Object.values(isMap ? { ...filters, status } : filters).some(Boolean);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement) &&
        !(event.target instanceof HTMLSelectElement) &&
        !(
          event.target instanceof HTMLElement && event.target.isContentEditable
        ) &&
        !selected &&
        !sourceOpen &&
        !document.querySelector("dialog[open]")
      ) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [selected, sourceOpen]);

  return (
    <section
      className={!studio ? "hrp-workspace" : "hrp-workspace area-" + section}
      aria-labelledby="hrp-page-title"
    >
      <header className="hrp-header">
        {studio ? (
          <>
            {" "}
            <h1 id="hrp-page-title">
              {locale === "en"
                ? section === "overview"
                  ? "HR department"
                  : sectionsList.find((item) => item.section === section)?.label
                : section === "overview"
                  ? "HR отдел"
                  : details.title}
            </h1>
          </>
        ) : (
          <>
            {" "}
            <h1 id="hrp-page-title">{details.title}</h1>
          </>
        )}
        {section !== "overview" && !library && (
          <>
            {section === "employees" ? (
              !miami && query.data?.roster_sync && (
                <RosterSync sync={query.data.roster_sync} failed={query.isError || query.isPaused} />
              )
            ) : (
              <span className="hrp-asof">
                {miamiFiles ? null : miami && data?.as_of ? (
                  <span className={data.stale ? "hs-warning" : undefined}>
                    {data.stale ? "Последние данные" : "Проверено"}{" "}
                    {previewDate(data.as_of, true)}
                  </span>
                ) : sync.failed ? (
                  <span className="hs-warning">Нет связи с обновлением</span>
                ) : (
                  <SourceStatus
                    data={data}
                    checkedAt={sync.progress?.checked_at}
                  />
                )}
              </span>
            )}
            <div className="hrp-header-actions">
              {section === "employees" && (
                <button
                  className="roster-action roster-primary"
                  onClick={() => setEditor({})}
                >
                  <UserPlus size={16} />
                  Добавить сотрудника
                </button>
              )}
              {section !== "settings" &&
                (!!data?.sources.length || !!data?.employee_folder_url) && (
                  <button
                    className="hrp-text-button"
                    onClick={() => setSourceOpen((v) => !v)}
                    aria-expanded={sourceOpen}
                    aria-controls="hrp-source-panel"
                  >
                    Источники
                  </button>
                )}
              {data &&
                !miamiFiles &&
                data.state !== "unavailable" &&
                data.state !== "error" &&
                (data.rows.length > 0 || data.metrics.length > 0) && (
                  <button
                    className="hrp-button"
                    disabled={exporting}
                    onClick={() => void exportRows()}
                    title={
                      section === "employees"
                        ? "Скачать реестр без архива"
                        : "Скачать все записи Google Sheets без фильтров"
                    }
                  >
                    <Download size={16} />
                    {exporting
                      ? "Экспорт…"
                      : pilot && ["leave", "analytics"].includes(section)
                        ? "Excel из таблиц"
                        : "Скачать Excel"}
                  </button>
                )}
            </div>
          </>
        )}
      </header>
      <WorkspaceTabs />
      {(section === "employees" ||
        (section === "documents" && (hasLibrary || miami || data?.can_view_staff_files))) && (
        <div className="roster-nav">
          <div
            className="roster-office"
            role="group"
            aria-label="Реестр сотрудников"
          >
            <button aria-pressed={!library && !miami} onClick={() => switchOffice(false)}>
              {studio ? (
                <> {locale === "ru" ? "Общий реестр" : "All employees"}</>
              ) : (
                <> Общий реестр</>
              )}
            </button>
            <button aria-pressed={!library && miami} onClick={() => switchOffice(true)}>
              {studio ? (
                <>
                  {" "}
                  {locale === "ru" ? "Сотрудники Майами" : "Miami employees"}
                </>
              ) : (
                <> Сотрудники Майами</>
              )}
            </button>
            {hasLibrary && (
              <button aria-pressed={library} onClick={() => setParams({ view: "corporate" }, { replace: true })}>
                {locale === "ru" ? "Корпоративные документы" : "Corporate documents"}
                {!!documentBadge?.count && (
                  <b className="studio-count" style={{ marginInlineStart: 8, verticalAlign: "middle" }}>
                    {documentBadge.count}
                  </b>
                )}
              </button>
            )}
          </div>
          {!library && miamiFiles && !!data?.unassigned?.length && (
            <div
              className="hrp-view-switch hrp-employee-views"
              role="group"
              aria-label="Документы Майами"
            >
              {[false, true].map((other) => (
                <button
                  key={String(other)}
                  aria-pressed={unassigned === other}
                  onClick={() => {
                    if (other === unassigned) return;
                    clear();
                    setSort(null);
                    setUnassigned(other);
                  }}
                >
                  {other ? "Без привязки" : "По сотрудникам"}
                </button>
              ))}
            </div>
          )}
          {section === "employees" && (
            <div
              className="hrp-view-switch hrp-employee-views"
              role="group"
              aria-label="Представление сотрудников"
            >
              <button
                aria-pressed={!isMap && !isArchive}
                onClick={() => showMap(false)}
              >
                <List size={16} />
                Список
              </button>
              <button
                aria-pressed={isMap}
                onPointerEnter={() => void loadMap().catch(() => {})}
                onClick={() => showMap(true)}
              >
                <Network size={16} />
                Карта отделов
              </button>
              <button
                aria-pressed={isArchive}
                onClick={() => showMap("archive")}
              >
                <Archive size={16} />
                Архив
              </button>
            </div>
          )}
        </div>
      )}
      {library ? (
        <Suspense fallback={<Loading layout="library" />}>
          <CorporateDocuments />
        </Suspense>
      ) : (<>
      <ModalPresence>
        {sourceOpen && (
          <HRSourcePanel
            readings={sync.progress?.readings}
            variant="hrp"
            data={query.data}
            loading={query.isFetching || !!sync.progress?.running}
            close={() => setSourceOpen(false)}
            reload={() => {
              sync.refresh();
              void query.refetch();
            }}
          />
        )}
      </ModalPresence>
      {section==="leave"&&studio&&(user?.owner_preview||user?.hr_preview_pilot)&&user.hr_preview_sections?.includes("leave")&&<TeamLeave/>}
      {section === "leave" && (
        <div className="hrp-data-heading">
          <div
            className="hrp-view-switch"
            role="group"
            aria-label="Представление"
          >
            {(["calendar", "table", "history"] as const).map((option) =>
              option === "calendar" && !showCalendar ? null : (
                <button
                  key={option}
                  type="button"
                  aria-pressed={activeView === option}
                  onClick={() => setView(option)}
                >
                  {option === "calendar" ? (
                    "Календарь"
                  ) : option === "table" ? (
                    "Список"
                  ) : (
                    <>
                      <History size={15} /> История заявок
                    </>
                  )}
                </button>
              ),
            )}
          </div>
        </div>
      )}
      {user?.hr_preview_sections?.includes("leave") &&
        (section === "overview" || section === "leave") && (
          <HRRequests
            basePath="/hr-preview"
            section={section}
            selection={selection}
            historyView={
              section === "leave" ? activeView === "history" : undefined
            }
          />
        )}
      {exportError && (
        <p className="hrp-error-inline" role="alert">
          {exportError}
        </p>
      )}
      {activeView === "history" ? null : studio && section === "overview" && query.isLoading ? (
        <Overview allowed={user?.hr_preview_sections || []} open={openRow} />
      ) : query.isLoading || (section === "onboarding" && teamQuery.isLoading) ? (
        <Loading layout={
          section === "overview" ? "hrOverview" :
          section === "onboarding" ? "progress" :
          section === "leave" && activeView === "calendar" ? "calendar" :
          isMap ? "map" : section === "documents" ? "files" : "employees"
        } />
      ) : query.isError && !data ? (
        <div className="hrp-empty" role="alert">
          <p>Не удалось загрузить данные</p>
          <button
            className="hrp-text-button"
            onClick={() => void query.refetch()}
          >
            Повторить
          </button>
        </div>
      ) : data ? (
        <>
          {query.isError && (
            <p className="hrp-error-inline" role="alert">
              Не удалось получить данные Estimate
            </p>
          )}
          {section === "onboarding" && pilot ? (
            <><AssignOnboarding people={pilot.people}/><HRProgress team={pilot} /></>
          ) : section === "overview" ? (
            <Overview
              data={data}
              allowed={user?.hr_preview_sections || []}
              open={openRow}
            />
          ) : section === "settings" && data.sources.length > 0 ? (
            <HRSourceCatalog
              readings={sync.progress?.readings}
              data={data}
              variant="hrp"
              expanded
            />
          ) : (
            <>
              {rows.length > 0 || section === "employees" ? (
                <section className="hrp-data-panel" aria-label={details.title}>
                  <div className="hrp-data-heading">
                    {hasBoard && (
                      <div
                        className="hrp-view-switch"
                        aria-label="Представление"
                      >
                        {(["table", "board"] as const).map((option) => (
                          <button
                            key={option}
                            aria-pressed={activeView === option}
                            onClick={() => setView(option)}
                          >
                            {option === "table" ? "Список" : "По этапам"}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="hrp-toolbar">
                    <label className="hrp-search">
                      <Search size={16} />
                      <input
                        ref={searchRef}
                        value={search}
                        onChange={(event) => {
                          setSearch(event.target.value);
                          setPage(1);
                        }}
                        placeholder={
                          section === "employees"
                            ? "Имя, должность, отдел…"
                            : section === "recruitment"
                              ? "Кандидат, вакансия…"
                              : "Поиск в разделе…"
                        }
                        aria-label="Поиск в разделе"
                      />
                      <kbd>/</kbd>
                    </label>
                    {section === "recruitment" && (
                      <>
                        <div className="hrp-filter">
                          <FileText size={13} />
                          <Select
                            aria-label="Источник кандидатов"
                            value={filters.source_id || ""}
                            onChange={(event) => {
                              setFilters({
                                ...filters,
                                source_id: event.target.value,
                                source_tab: "",
                              });
                              setPage(1);
                            }}
                          >
                            <option value="">Все источники</option>
                            {data.sources
                              .filter((source) =>
                                rows.some((row) => row.source_id === source.id),
                              )
                              .map((source) => (
                                <option value={source.id} key={source.id}>
                                  {source.title}
                                </option>
                              ))}
                          </Select>
                        </div>
                        <div className="hrp-filter">
                          <List size={13} />
                          <Select
                            aria-label="Вкладка источника"
                            value={filters.source_tab || ""}
                            onChange={(event) => {
                              setFilters({
                                ...filters,
                                source_tab: event.target.value,
                              });
                              setPage(1);
                            }}
                          >
                            <option value="">Все вкладки</option>
                            {[
                              ...new Set(
                                rows
                                  .filter(
                                    (row) =>
                                      !filters.source_id ||
                                      row.source_id === filters.source_id,
                                  )
                                  .map((row) => previewText(row.source_tab))
                                  .filter(Boolean),
                              ),
                            ]
                              .sort((a, b) => a.localeCompare(b, "ru"))
                              .map((title) => (
                                <option key={title} value={title}>
                                  {title}
                                </option>
                              ))}
                          </Select>
                        </div>
                      </>
                    )}
                    {filterKeys.map((key) => (
                      <div key={key} className="hrp-filter">
                        <SlidersHorizontal size={13} />
                        <Select
                          aria-label={
                            columns.find((column) => column.key === key)
                              ?.label || key
                          }
                          value={
                            isMap && key === "status"
                              ? status
                              : filters[key] || ""
                          }
                          onChange={(event) => {
                            if (key === "status" && isMap)
                              setMapStatus(event.target.value);
                            else {
                              if (key === "status") setMapStatus(undefined);
                              setFilters({
                                ...filters,
                                [key]: event.target.value,
                              });
                            }
                            setPage(1);
                          }}
                        >
                          <option value="">
                            {columns.find((column) => column.key === key)
                              ?.label || key}
                            : все
                          </option>
                          {isMap && key === "status" && (
                            <option value="current">
                              В команде и на паузе
                            </option>
                          )}
                          {[
                            ...new Set(
                              rows
                                .map((row) => previewText(row[key]))
                                .filter(Boolean),
                            ),
                          ]
                            .sort((a, b) => a.localeCompare(b, "ru"))
                            .map((value) => (
                              <option key={value} value={value}>
                                {section === "employees" && key === "status"
                                  ? (
                                      {
                                        Active: "Активные",
                                        Paused: "На паузе",
                                        Inactive: "Неактивные",
                                      } as Record<string, string>
                                    )[value] || value
                                  : value}
                              </option>
                            ))}
                        </Select>
                      </div>
                    ))}
                    {!isMap && columns.length > 5 && (
                      <PopupDetails className="hrp-columns">
                        <summary>
                          <Columns3 size={14} />
                          Поля
                        </summary>
                        <div>
                          {columns.map((column) => (
                            <label key={column.key}>
                              <input
                                type="checkbox"
                                checked={visibleColumns.some(
                                  (item) => item.key === column.key,
                                )}
                                disabled={
                                  visibleColumns.length === 1 &&
                                  visibleColumns[0].key === column.key
                                }
                                onChange={(event) =>
                                  setColumnKeys(
                                    event.target.checked
                                      ? [
                                          ...visibleColumns.map(
                                            (item) => item.key,
                                          ),
                                          column.key,
                                        ]
                                      : visibleColumns
                                          .filter(
                                            (item) => item.key !== column.key,
                                          )
                                          .map((item) => item.key),
                                  )
                                }
                              />
                              {column.label}
                            </label>
                          ))}
                          <button
                            className="hrp-text-button"
                            onClick={() => setColumnKeys(null)}
                          >
                            По умолчанию
                          </button>
                        </div>
                      </PopupDetails>
                    )}
                    <span className="hrp-result-count">
                      {countLabel(
                        filtered.length,
                        "запись",
                        "записи",
                        "записей",
                      )}
                    </span>
                    {hasFilters && (
                      <button
                        className="hrp-icon-button"
                        title="Сбросить фильтры"
                        aria-label="Сбросить фильтры"
                        onClick={clear}
                      >
                        <X size={16} />
                      </button>
                    )}
                  </div>

                  {filtered.length === 0 ? (
                    <Empty
                      title={
                        !rows.length && isArchive
                          ? "Архив пуст"
                          : !rows.length
                            ? "Записей нет"
                            : "Ничего не найдено"
                      }
                      text=""
                      clear={hasFilters ? clear : undefined}
                    />
                  ) : isMap ? (
                    <Suspense fallback={<Loading layout="map" />}>
                      <DepartmentMap
                        key={JSON.stringify([
                          search,
                          filters.department,
                          status,
                        ])}
                        rows={filtered}
                        onSelect={openRow}
                      />
                    </Suspense>
                  ) : activeView === "calendar" && hasCalendar ? (
                    <LeaveCalendar
                      rows={filtered}
                      open={openRow}
                      capturedAt={asOf}
                    />
                  ) : activeView === "board" && hasBoard ? (
                    <Board rows={filtered} open={openRow} />
                  ) : (
                    <>
                      <DataTable
                        employee={section === "employees"}
                        rows={filtered.slice(
                          (currentPage - 1) * 25,
                          currentPage * 25,
                        )}
                        columns={visibleColumns}
                        open={openRow}
                        sort={sort}
                        setSort={setSort}
                      />
                      <div className="hrp-pagination">
                        <span>
                          {(currentPage - 1) * 25 + 1}–
                          {Math.min(currentPage * 25, filtered.length)} из{" "}
                          {filtered.length.toLocaleString("ru-RU")}
                        </span>
                        <div>
                          <button
                            className="hrp-icon-button"
                            disabled={currentPage <= 1}
                            onClick={() => setPage(currentPage - 1)}
                            aria-label="Предыдущая страница"
                          >
                            <ChevronLeft size={16} />
                          </button>
                          <span>
                            {currentPage} / {lastPage}
                          </span>
                          <button
                            className="hrp-icon-button"
                            disabled={currentPage >= lastPage}
                            onClick={() => setPage(currentPage + 1)}
                            aria-label="Следующая страница"
                          >
                            <ChevronRight size={16} />
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </section>
              ) : (
                <div className="hrp-empty">
                  <p>
                    {data.state === "error"
                      ? "Не удалось прочитать данные раздела"
                      : ["onboarding", "compensation"].includes(section)
                        ? "Данные пока не подключены"
                        : "Записей нет"}
                  </p>
                  {!!data.sources.length && (
                    <button
                      className="hrp-text-button"
                      onClick={() => setSourceOpen(true)}
                    >
                      Посмотреть источники
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </>
      ) : null}
      <ModalPresence>
        {selected && data && (
          <DetailDrawer
            miami={miami}
            row={selected}
            columns={
              section === "overview"
                ? [
                    { key: "type", label: "Тип" },
                    { key: "approval_status", label: "Решение" },
                  ]
                : columns
            }
            sources={data.sources}
            section={section === "overview" ? "leave" : section}
            edit={
              section === "employees" && selected.staff_key
                ? () => {
                    setEditor(selected);
                    setSelected(null);
                  }
                : undefined
            }
            close={() => setSelected(null)}
          />
        )}
      </ModalPresence>
      <ModalPresence>
        {editor && (
          <StaffEditor
            seed={editor}
            office={miami ? "miami" : "main"}
            onCreated={() => {
              clear();
              setSort(null);
              setColumnKeys(null);
              showMap(false);
            }}
            close={() => setEditor(null)}
          />
        )}
      </ModalPresence>
      </>)}
    </section>
  );
}

function DataTable({
  employee,
  rows,
  columns,
  open,
  sort,
  setSort,
}: {
  employee: boolean;
  rows: PreviewRow[];
  columns: PreviewColumn[];
  open: (row: PreviewRow) => void;
  sort: { key: string; direction: 1 | -1 } | null;
  setSort: (sort: { key: string; direction: 1 | -1 }) => void;
}) {
  return (
    <div className="hrp-table-scroll">
      <table className="hrp-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                aria-sort={
                  sort?.key === column.key
                    ? sort.direction === 1
                      ? "ascending"
                      : "descending"
                    : "none"
                }
              >
                <button
                  onClick={() =>
                    setSort({
                      key: column.key,
                      direction:
                        sort?.key === column.key && sort.direction === 1
                          ? -1
                          : 1,
                    })
                  }
                >
                  {column.label}
                  {sort?.key === column.key ? (
                    sort.direction === 1 ? (
                      <ArrowUp size={12} />
                    ) : (
                      <ArrowDown size={12} />
                    )
                  ) : null}
                </button>
              </th>
            ))}
            <th>
              <span className="hrp-sr-only">Карточка</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={previewText(row.id) || index} onClick={() => open(row)}>
              {columns.map((column, index) => (
                <td key={column.key}>
                  {index === 0 &&
                  column.type !== "url" &&
                  column.type !== "link" &&
                  !(employee && column.key === "phone") ? (
                    <button
                      className="hrp-row-button"
                      onClick={(event) => {
                        event.stopPropagation();
                        open(row);
                      }}
                    >
                      <Cell row={row} column={column} employee={employee} />
                    </button>
                  ) : (
                    <span
                      onClick={(event) => {
                        if ((event.target as HTMLElement).closest("a"))
                          event.stopPropagation();
                      }}
                    >
                      <Cell row={row} column={column} employee={employee} />
                    </span>
                  )}
                </td>
              ))}
              <td>
                <button
                  className="hrp-icon-button"
                  aria-label={`Открыть карточку ${previewText(row.employee_name || row.name || row[columns[0]?.key])}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    open(row);
                  }}
                >
                  <ChevronRight size={16} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Overview({
  data,
  allowed,
  open,
}: {
  open: (row: PreviewRow) => void;
  data?: HRPreviewData;
  allowed: readonly string[];
}) {
  const studio = useStudio();
  const ru = useLocale().language === "ru";
  const departments = (data?.rows ?? []).filter((row) => row.kind === "department");
  const today = employeeToday();
  const absences = allowed.includes("leave")
    ? (data?.rows ?? []).filter((row) => {
        const first = previewDay(row.start_date);
        const last = previewDay(row.end_date);
        return (
          row.kind === "absence" &&
          first &&
          last &&
          first <= last &&
          last >= today
        );
      })
    : [];
  const employeeLabels = ["Активные сотрудники", "На паузе"];
  const pendingTeam = !data && allowed.includes("employees");
  const metrics = data
    ? data.metrics.filter((m) => employeeLabels.includes(m.label))
    : pendingTeam ? employeeLabels.map(label => ({ label, value: 0 })) : [];
  if (departments.length || pendingTeam)
    metrics.push({
      label: "Отделов в команде",
      value: departments.length,
    });
  const current = absences.filter((r) => leaveIntersects(r, today));
  if (studio && allowed.includes("leave")) {
    metrics.push({ label: "Отсутствуют сегодня", value: current.length });
    metrics.push({
      label: "Скоро в отпуске",
      value: absences.filter(
        (r) => !leaveIntersects(r, today) && r.type === "Отпуск",
      ).length,
    });
  }
  const groups = [
    ...new Set(current.map((r) => previewText(r.type) || "Другое")),
  ].map((type) => ({
    type,
    count: current.filter((r) => (previewText(r.type) || "Другое") === type)
      .length,
  }));
  const tones = ["#475e5b", "#df8855", "#afbdcf", "#9389c6"];
  let offset = 0;
  const arcs = groups
    .map(({ count }, i) => {
      let start = offset;
      offset += (count * 100) / current.length;
      return tones[i % 4] + " " + start + "% " + offset + "%";
    })
    .join(",");
  const maxDepartment = Math.max(
    1,
    ...departments.map((row) => Number(row.count) || 0),
  );
  return (
    <div className="hrp-overview">
      {metrics.length > 0 &&
        (studio ? (
          <>
            {" "}
            <div className="studio-kpis">
              {metrics.map((metric) => {
                const i = [
                  "Активные сотрудники",
                  "На паузе",
                  "Отделов в команде",
                  "Отсутствуют сегодня",
                  "Скоро в отпуске",
                ].indexOf(metric.label);
                const Icon = [
                  UsersThreeIcon,
                  PauseCircleIcon,
                  TreeStructureIcon,
                  CalendarMinusIcon,
                  AirplaneTiltIcon,
                ][i];
                const to = [
                  "employees?status=Работает",
                  "employees?status=На паузе",
                  "employees?view=map",
                  "leave",
                  "leave",
                ][i];
                return (
                  <Link key={metric.label} to={"/hr-preview/" + to}>
                    <Icon size={34} weight="duotone" aria-hidden />
                    <strong>{data ? <CountUp value={metric.value} /> : <i className="sk-mark sk-total" />}</strong>
                    <span>
                      {ru
                        ? metric.label
                        : [
                            "Active employees",
                            "On hold",
                            "Departments",
                            "Away today",
                            "Upcoming leave",
                          ][i]}
                    </span>
                    <ArrowUpRightIcon className="studio-jump" size={17} />
                  </Link>
                );
              })}
            </div>
          </>
        ) : (
          <>
            {" "}
            <div className="hrp-overview-stats">
              {metrics.map((metric, index) => (
                <div key={index}>
                  <strong>
                    {typeof metric.value === "number"
                      ? metric.value.toLocaleString("ru-RU")
                      : metric.value}
                  </strong>
                  <span>{metric.label}</span>
                </div>
              ))}
            </div>
          </>
        ))}
      <div className="hrp-overview-grid">
        {(pendingTeam || departments.length > 0) && (
          <section className="hrp-departments">
            <header>
              {studio ? (
                <>
                  {" "}
                  <h2>{ru ? "Команда по отделам" : "Team by department"}</h2>
                </>
              ) : (
                <>
                  {" "}
                  <h2>Активные сотрудники по отделам</h2>
                </>
              )}
              {studio ? (
                <>
                  {" "}
                  {allowed.includes("employees") && (
                    <Link to="/hr-preview/employees?view=map">
                      {ru ? "Карта отделов" : "Department map"}
                      <ArrowUpRightIcon size={15} />
                    </Link>
                  )}
                </>
              ) : (
                <>
                  {" "}
                  {allowed.includes("employees") && (
                    <Link to="/hr-preview/employees?view=map">
                      Карта отделов
                    </Link>
                  )}
                </>
              )}
            </header>
            {!data ? (
              <div className="studio-plot">
                <Loading layout="plot" />
              </div>
            ) : studio ? (
              <>
                {" "}
                <div className="studio-plot">
                  {departments.map((row, index) => {
                    const count = Number(row.count) || 0;
                    const name = previewText(row.name);
                    return (
                      <Link
                        key={name}
                        to={
                          "/hr-preview/employees?status=Работает&department=" +
                          encodeURIComponent(name)
                        }
                        style={
                          {
                            "--volume": (count / maxDepartment) * 83 + "%",
                          } as React.CSSProperties
                        }
                      >
                        <strong>
                          {count}
                          <small>
                            {Math.round(
                              (100 * count) /
                                Number(
                                  metrics.find(
                                    (m) => m.label === "Активные сотрудники",
                                  )?.value || 1,
                                ),
                            )}
                            %
                          </small>
                        </strong>
                        <i />
                        <span>{name}</span>
                      </Link>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                {" "}
                <div className="hrp-department-bars">
                  {departments.map((row, index) => (
                    <div key={index}>
                      <span>{previewText(row.name) || "Без отдела"}</span>
                      <div>
                        <i
                          style={{
                            width: `${((Number(row.count) || 0) / maxDepartment) * 100}%`,
                          }}
                        />
                      </div>
                      <strong>{previewText(row.count)}</strong>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        )}
        {(absences.length > 0 || allowed.includes("leave")) && (
          <section className="hrp-overview-absences">
            <header>
              {studio ? (
                <>
                  {" "}
                  <h2>{ru ? "Отсутствия" : "Time off"}</h2>
                </>
              ) : (
                <>
                  {" "}
                  <h2>Текущие и ближайшие отсутствия</h2>
                </>
              )}
              {allowed.includes("leave") &&
                (studio ? (
                  <>
                    {" "}
                    <Link to="/hr-preview/leave">
                      {ru ? "Календарь" : "Calendar"}
                      <ArrowUpRightIcon size={15} />
                    </Link>
                  </>
                ) : (
                  <>
                    {" "}
                    <Link to="/hr-preview/leave">Календарь</Link>
                  </>
                ))}
            </header>
            {studio ? (
              <>
                {" "}
                {current.length > 0 && (
                  <div className="absence-summary">
                    <div
                      className="absence-ring"
                      style={{ background: "conic-gradient(" + arcs + ")" }}
                    >
                      <b>{current.length}</b>
                    </div>
                    <div>
                      <strong>{ru ? "Сегодня" : "Today"}</strong>
                      {groups.map(({ type, count }, i) => (
                        <div key={type}>
                          <i style={{ background: tones[i % 4] }} />
                          {type}
                          <b>{count}</b>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <></>
            )}
            {!data ? <Loading layout="history" count={1} /> : !absences.length && (
              <p className="hrp-no-upcoming">
                {["error", "unavailable"].includes(data.state)
                  ? "Данные недоступны"
                  : "В календаре нет ближайших отсутствий"}
              </p>
            )}
            {absences.map((row, index) => (
              <button
                key={String(row.pilot_id || row.id || index)}
                type="button"
                className="hrp-upcoming"
                onClick={() => open(row)}
              >
                {row.pilot_id ? (
                  <PilotAvatar
                    person={
                      row.pilot_person as import("../lib/useHRTeam").TeamPerson
                    }
                    size={36}
                  />
                ) : (
                  <span className="employee-avatar" aria-hidden>
                    {previewInitials(row.name)}
                  </span>
                )}
                <span>
                  <strong>{previewText(row.name)}</strong>
                  <small>
                    {studio ? (
                      <> {previewText(row.type)}</>
                    ) : (
                      <>
                        {" "}
                        {[
                          previewText(row.type),
                          leaveIntersects(row, today) ? "Сейчас" : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </>
                    )}
                  </small>
                </span>
                <time>{leavePeriod(row)}</time>
                <ChevronRight size={16} />
              </button>
            ))}
          </section>
        )}
      </div>
      {data && !departments.length &&
        !absences.length &&
        !allowed.includes("leave") && (
          <p className="hrp-empty">Данные обзора не подключены</p>
        )}
    </div>
  );
}

function DetailDrawer({
  miami,
  edit,
  row,
  columns,
  sources,
  section,
  close,
}: {
  row: PreviewRow;
  columns: PreviewColumn[];
  sources: PreviewSource[];
  miami: boolean;
  edit?: () => void;
  section: HRPreviewSection;
  close: () => void;
}) {
  const person = useStudio() && section === "employees";
  const { language } = useLocale();
  const ru = language === "ru";
  const extraLabels: Record<string, string> = {
    raw_status: "Статус источника",
    location: "Местоположение",
    test_task: "Тестовое задание",
    manager: "Руководитель",
    recruiter: "Рекрутер",
    hiring_manager: "Нанимающий руководитель",
    requirements: "Требования",
    notes: "Комментарий",
    telegram: "Telegram",
    working_hours: "Рабочее время",
  };
  const detailColumns = [
    ...columns,
    ...Object.entries(extraLabels)
      .filter(
        ([key]) =>
          !columns.some((column) => column.key === key) &&
          previewText(row[key]),
      )
      .map(([key, label]) => ({ key, label })),
  ];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const source = sources.find((item) => item.id === row.source_id);
  const sourceFields = Array.isArray(row.source_fields)
    ? row.source_fields.filter(
        (field): field is { label: string; value: string } =>
          !!field &&
          typeof field === "object" &&
          typeof field.label === "string" &&
          typeof field.value === "string" &&
          !!field.value.trim(),
      )
    : [];
  const name =
    previewText(
      (section === "documents" && row.employee_name) ||
        row.name ||
        row.employee_name ||
        row.candidate_name ||
        row.title ||
        row[columns[0]?.key],
    ) || "Карточка записи";
  const motion = useDialogMotion(dialogRef, closeRef);
  return (
    <dialog
      {...motion}
      ref={dialogRef}
      className={person ? "hrp-drawer staff-sheet" : "hrp-drawer"}
      aria-labelledby="hrp-detail-title"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          const rect = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
          )
            close();
        }
      }}
    >
      <header>
        <h2 className="hr-person-title" id="hrp-detail-title">
          {section === "employees" && (
            <EmployeeAvatar
              row={row}
              size={person ? 58 : undefined}
              className="hrp-avatar"
            />
          )}
          {person ? (
            <span className="staff-identity">
              <span>{name}</span>
              {previewText(row.title) && (
                <small>{previewText(row.title)}</small>
              )}
            </span>
          ) : (
            name
          )}
        </h2>
        {person && previewText(row.status) && (
          <div className="staff-badge">
            <Cell
              row={row}
              column={{ key: "status", label: "Статус" }}
              employee
            />
          </div>
        )}
        {section === "documents" && <FolderLink row={row} />}
        {edit && (
          <button
            className="hrp-button"
            style={{ marginLeft: "auto" }}
            onClick={edit}
          >
            <Pencil size={15} />
            {!person || ru ? "Изменить" : "Edit"}
          </button>
        )}
        <button
          ref={closeRef}
          className="hrp-icon-button"
          onClick={close}
          aria-label="Закрыть карточку"
        >
          <X size={20} />
        </button>
      </header>
      <div className="hrp-drawer-content">
        {section === "documents" ? (
          <DriveDocuments row={row} />
        ) : (
          <>
            {section === "leave" && (
              <RequestCalendar start={row.start_date} end={row.end_date} />
            )}
            {person ? (
              <div className="staff-sections">
                {[
                  {
                    title: ru ? "Работа" : "Work",
                    Icon: BriefcaseBusiness,
                    keys: [
                      "department",
                      "team",
                      "position",
                      "employment",
                      "manager",
                      "start_date",
                      "end_date",
                      "working_hours",
                      "hire_date",
                      "schedule",
                    ],
                  },
                  {
                    title: ru ? "Контакты" : "Contact details",
                    Icon: ContactRound,
                    keys: [
                      "phone",
                      "email",
                      "work_email",
                      "personal_email",
                      "telegram",
                      "location",
                      "city",
                      "country",
                      "address",
                    ],
                  },
                  {
                    title: ru ? "Дополнительно" : "More details",
                    Icon: NotebookText,
                    keys: [],
                  },
                ].map(({ title, Icon, keys }, index, groups) => {
                  const fields = detailColumns.filter(
                    (col) =>
                      previewText(row[col.key]) &&
                      ![
                        "name",
                        "employee_name",
                        "candidate_name",
                        "title",
                        "status",
                      ].includes(col.key) &&
                      (keys.length
                        ? keys.includes(col.key)
                        : !groups.some((g) => g.keys.includes(col.key))),
                  );
                  if (!fields.length) return null;
                  return (
                    <section className="staff-block" key={index}>
                      <h3>
                        <Icon size={18} aria-hidden />
                        {title}
                      </h3>
                      <dl>
                        {fields.map((col) => (
                          <div
                            key={col.key}
                            className={
                              previewText(row[col.key]).length > 68
                                ? "wide"
                                : undefined
                            }
                          >
                            <dt>
                              {col.key === "phone"
                                ? telegramLabel(row.phone)
                                : col.label}
                            </dt>
                            <dd>
                              <Cell row={row} column={col} employee />
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  );
                })}
              </div>
            ) : (
              <dl className="hrp-detail-fields">
                {detailColumns
                  .filter(
                    (c) =>
                      !(
                        ["name", "candidate_name", "employee_name"].includes(
                          c.key,
                        ) && previewText(row[c.key]) === name
                      ) && !!previewText(row[c.key]),
                  )
                  .map((column) => (
                    <div key={column.key}>
                      <dt>
                        {section === "employees" && column.key === "phone"
                          ? telegramLabel(row.phone)
                          : column.label}
                      </dt>
                      <dd>
                        <Cell
                          row={row}
                          column={column}
                          employee={section === "employees"}
                        />
                      </dd>
                    </div>
                  ))}
              </dl>
            )}
            {sourceFields.length > 0 && (
              <section className="hrp-questionnaire">
                <h3>Ответы и заметки из источника</h3>
                <dl>
                  {sourceFields.map((field, index) => (
                    <div key={`${field.label}-${index}`}>
                      <dt>{field.label.replaceAll("_", " ")}</dt>
                      <dd>{field.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
            {section === "employees" && (
              <><DocumentLink email={String(row.email||"")}/><StaffDocuments employee={row} miami={miami} /></>
            )}
            {section !== "employees" && !!(row.source_url || source?.url) && (
              <section className="hrp-detail-source">
                <h3>
                  <FileText size={15} />
                  Исходная запись
                </h3>
                <SourceLink url={row.source_url || source?.url}>
                  {source?.title || previewText(row.source_title) || "Источник"}
                </SourceLink>
                {!!row.source_tab && (
                  <p>
                    {previewText(row.source_tab)}
                    {row.source_row
                      ? ` · строка ${previewText(row.source_row)}`
                      : ""}
                  </p>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}

function LeaveCalendar({
  rows,
  open,
  capturedAt,
}: {
  rows: PreviewRow[];
  open: (row: PreviewRow) => void;
  capturedAt?: string;
}) {
  const [month, setMonth] = useState(() => {
    const date = new Date(capturedAt || Date.now());
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1, 12));
  });
  const [day, setDay] = useState<string | null>(null);
  const days = monthDays(month),
    prefix = month.toISOString().slice(0, 7);
  const dated = rows.filter((row) => previewDay(row.start_date));
  const active = day
    ? dated.filter((row) => leaveIntersects(row, day))
    : dated.filter((row) =>
        days.some(
          (value) => value.startsWith(prefix) && leaveIntersects(row, value),
        ),
      );
  const shift = (amount: number) => {
    setMonth(
      new Date(
        Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + amount, 1, 12),
      ),
    );
    setDay(null);
  };
  const today = employeeToday();
  return (
    <div className="hrp-calendar-wrap">
      <div className="hrp-calendar-heading">
        <div>
          <h3>
            {new Intl.DateTimeFormat("ru-RU", {
              month: "long",
              year: "numeric",
              timeZone: "UTC",
            }).format(month)}
          </h3>
          <span>
            {active.length} записей
            {day ? ` · ${previewDate(day)}` : " в этом месяце"}
          </span>
        </div>
        <div>
          <button
            className="hrp-text-button"
            onClick={() => {
              const now = new Date();
              setMonth(
                new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1, 12)),
              );
              setDay(null);
            }}
          >
            Сегодня
          </button>
          <button
            className="hrp-icon-button"
            aria-label="Предыдущий месяц"
            onClick={() => shift(-1)}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            className="hrp-icon-button"
            aria-label="Следующий месяц"
            onClick={() => shift(1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      <div className="hrp-calendar">
        <div className="hrp-calendar-week">
          {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        <div className="hrp-calendar-days">
          {days.map((value) => {
            const events = dated.filter((row) => leaveIntersects(row, value));
            return (
              <button
                className={`hrp-day ${!value.startsWith(prefix) ? "hrp-day--outside" : ""} ${value === today ? "hrp-day--today" : ""} ${value === day ? "hrp-day--selected" : ""}`}
                key={value}
                data-events={events.length || undefined}
                aria-label={`${previewDate(value)}, ${events.length} записей`}
                aria-pressed={day === value}
                onClick={() => setDay(day === value ? null : value)}
              >
                <span>{Number(value.slice(-2))}</span>
                {events.slice(0, 2).map((row, index) => (
                  <small
                    data-pilot={previewText(row.pilot_status) || undefined}
                    title={
                      row.pilot_status
                        ? previewText(row.approval_status)
                        : undefined
                    }
                    key={index}
                  >
                    {previewText(row.employee_name || row.name) || "Отсутствие"}
                  </small>
                ))}
                {events.length > 2 && <em>+{events.length - 2} ещё</em>}
              </button>
            );
          })}
        </div>
      </div>
      <div className="hrp-calendar-agenda">
        <div className="hrp-section-heading">
          <h3>
            {day ? `Записи на ${previewDate(day)}` : "Отсутствия в этом месяце"}
          </h3>
          {day && (
            <button className="hrp-text-button" onClick={() => setDay(null)}>
              Весь месяц
              <X size={12} />
            </button>
          )}
        </div>
        {active.length ? (
          active.map((row, index) => (
            <button
              className="hrp-agenda-row"
              data-decision={previewText(row.approval_status)}
              key={previewText(row.id) || index}
              onClick={() => open(row)}
            >
              <span className="hrp-person">
                {row.pilot_id ? (
                  <PilotAvatar
                    person={
                      row.pilot_person as import("../lib/useHRTeam").TeamPerson
                    }
                    size={32}
                  />
                ) : (
                  <span className="hrp-avatar">
                    {previewInitials(row.employee_name || row.name)}
                  </span>
                )}
                <span>
                  {previewText(row.employee_name || row.name) ||
                    "Сотрудник не указан"}
                  <small>{previewText(row.type) || "Тип не указан"}</small>
                </span>
              </span>
              <span>{leavePeriod(row)}</span>
              <Pill state={previewText(row.approval_status)}>
                {previewText(row.approval_status) || "Согласование не указано"}
              </Pill>
              <ChevronRight size={16} />
            </button>
          ))
        ) : (
          <p className="hrp-agenda-empty">Нет записей за этот период</p>
        )}
        {rows.length > dated.length && (
          <p className="hrp-calendar-note">
            <Info size={14} />
            {rows.length - dated.length} записей без распознанной даты начала
            доступны в списке.
          </p>
        )}
      </div>
    </div>
  );
}

function Board({
  rows,
  open,
}: {
  rows: PreviewRow[];
  open: (row: PreviewRow) => void;
}) {
  const groups = [
    ...new Set(rows.map((row) => previewText(row.stage) || "Этап не указан")),
  ];
  return (
    <div className="hrp-board">
      {groups.map((group) => {
        const items = rows.filter(
          (row) => (previewText(row.stage) || "Этап не указан") === group,
        );
        return (
          <section className="hrp-board-column" key={group}>
            <header>
              <span className="hrp-dot" />
              <h3>{group}</h3>
              <span className="hrp-count">{items.length}</span>
            </header>
            {items.map((row, index) => (
              <button
                className="hrp-board-card"
                onClick={() => open(row)}
                key={previewText(row.id) || index}
              >
                <span className="hrp-person">
                  <span className="hrp-avatar">
                    {previewInitials(row.name)}
                  </span>
                  <strong>{previewText(row.name) || "Имя не указано"}</strong>
                </span>
                <span>{previewText(row.vacancy) || "Вакансия не указана"}</span>
                <small>{previewText(row.source_tab)}</small>
              </button>
            ))}
          </section>
        );
      })}
    </div>
  );
}
