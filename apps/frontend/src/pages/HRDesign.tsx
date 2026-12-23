import { Loading } from "../components/PulseLoading";
import { ModalPresence, useDialogMotion } from "../components/ui";
import { useHRSync } from "../lib/useHRSync";
import { HRProgress } from "../components/HRProgress";
import {
  HRSourcePanel,
  SourceStatus,
  HRSourceCatalog,
} from "../components/HRSourceCatalog";
import HRRequests from "../components/HRRequests";
import EmployeeAvatar, {
  EmployeeContact,
  telegramLabel,
} from "../components/EmployeeAvatar";
import { useEmployeePilot } from "../lib/useEmployeePilot";
import { employeeToday, countLabel } from "../lib/employeePilot";
import { projectPilot } from "../lib/hrPilot";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  FileText,
  Info,
  List,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { request, errorMessage, download } from "../lib/api";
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
import "./hr-design.css";

const meta: Record<HRPreviewSection, { title: string }> = {
  overview: { title: "Обзор" },
  recruitment: { title: "Подбор персонала" },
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
}: {
  children: ReactNode;
  tone?: "neutral" | "green" | "amber";
}) {
  return <span className={`hr3-pill hr3-pill--${tone}`}>{children}</span>;
}
function SourceLink({ url, children }: { url?: unknown; children: ReactNode }) {
  const href = safePreviewUrl(url);
  return href ? (
    <a
      className="hr3-source-link"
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
    <div className="hr3-empty">
      <h3>{title}</h3>
      <p>{text}</p>
      {clear && (
        <button className="hr3-button" onClick={clear}>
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
  if (!text) return <span className="hr3-missing">—</span>;
  if (
    column.type === "link" ||
    column.type === "url" ||
    /(^url$|_url$)/.test(column.key)
  )
    return <SourceLink url={value}>Открыть</SourceLink>;
  if (column.type === "date" || /(_date$|_at$)/.test(column.key))
    return <span className="hr3-nowrap">{previewDate(value)}</span>;
  if (["status", "stage", "approval_status", "raw_status"].includes(column.key))
    return (
      <Pill
        tone={
          /^(active|ready|работает)$/i.test(text)
            ? "green"
            : /^(paused|partial|stale)$/i.test(text)
              ? "amber"
              : "neutral"
        }
      >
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
  if (employee && column.key === "phone")
    return <EmployeeContact value={value} />;
  if (employee && column.key === "name")
    return (
      <span className="hr3-person">
        <EmployeeAvatar row={row} className="hr3-avatar" />
        <span>{text}</span>
      </span>
    );
  if (["name", "employee_name", "candidate_name"].includes(column.key))
    return (
      <span className="hr3-person">
        <span className="hr3-avatar">{previewInitials(text)}</span>
        <span>{text}</span>
      </span>
    );
  return (
    <span className="hr3-cell-text" title={text}>
      {text}
    </span>
  );
}

export default function HRDesign({
  section: suppliedSection,
}: {
  section?: HRPreviewSection;
}) {
  const { user } = useAuth();
  const params = useParams();
  const section =
    suppliedSection ||
    (isHRPreviewSection(params.section) ? params.section : "overview");
  return (
    <PreviewWorkspace
      key={`${user?.id || "anonymous"}-${section}`}
      section={section}
    />
  );
}

function PreviewWorkspace({ section }: { section: HRPreviewSection }) {
  const details = meta[section];
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ["hr-design", user?.id, section],
    queryFn: ({ signal }) =>
      request<HRPreviewData>(`/hr-design/${section}`, { signal }),
    staleTime: 60_000,
    refetchInterval: 300_000,
    refetchOnReconnect: true,
    retry: 1,
    enabled: user?.hr_design_enabled === true,
  });
  const sync = useHRSync("hr-design", section, query.data);
  const { state: pilot } = useEmployeePilot();
  const [selection, setSelection] = useState<{ id: string } | null>(null);
  const data = useMemo(
    () => projectPilot(query.data, pilot, user),
    [query.data, pilot, user],
  );
  const asOf = pilot ? employeeToday() : data?.as_of || data?.captured_at;
  const pilotName = user?.name?.trim() || user?.email || "Сотрудник";
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [view, setView] = useState<"table" | "board" | "calendar">(
    section === "leave" ? "calendar" : "table",
  );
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
        `/hr-design/export/${section}`,
        `HR ${details.title}.xlsx`,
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
  const rows = data?.rows || [],
    columns = useMemo(
      () =>
        (data?.columns || []).map((c) =>
          section === "employees" && c.key === "phone"
            ? { ...c, label: "Контакт" }
            : c,
        ),
      [data?.columns, section],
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
    employees: ["name", "title", "department", "status", "location"],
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
    const result = filterPreviewRows(rows, columns, search, filters);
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
  }, [rows, columns, search, filters, sort]);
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
  const activeView = view === "calendar" && !hasCalendar ? "table" : view;
  const clear = () => {
    setSearch("");
    setFilters({});
    setPage(1);
  };
  const hasFilters = !!search || Object.values(filters).some(Boolean);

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
      className={`hr3-workspace hr3-section-${section}`}
      aria-labelledby="hr3-page-title"
    >
      <header className="hr3-header">
        <h1 id="hr3-page-title">{details.title}</h1>
        <span className="hr3-asof">
          {sync.failed ? (
            <span className="hs-warning">Нет связи с обновлением</span>
          ) : (
            <SourceStatus data={data} checkedAt={sync.progress?.checked_at} />
          )}
        </span>
        <div className="hr3-header-actions">
          {section !== "settings" && !!data?.sources.length && (
            <button
              className="hr3-text-button"
              onClick={() => setSourceOpen((v) => !v)}
              aria-expanded={sourceOpen}
              aria-controls="hr3-source-panel"
            >
              Источники
            </button>
          )}
          {data &&
            data.state !== "unavailable" &&
            data.state !== "error" &&
            (data.rows.length > 0 || data.metrics.length > 0) && (
              <button
                className="hr3-button"
                disabled={exporting}
                onClick={() => void exportRows()}
                title="Скачать все записи Google Sheets без фильтров"
              >
                <Download size={16} />
                {exporting
                  ? "Экспорт…"
                  : pilot &&
                      ["leave", "overview", "analytics"].includes(section)
                    ? "Excel из таблиц"
                    : "Скачать Excel"}
              </button>
            )}
        </div>
      </header>
      <ModalPresence>
        {sourceOpen && (
          <HRSourcePanel
            readings={sync.progress?.readings}
            variant="hr3"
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
      {(section === "overview" || section === "leave") && (
        <HRRequests
          basePath="/hr-design"
          section={section}
          selection={selection}
        />
      )}
      {section === "documents" && pilot && (
        <HRProgress pilot={pilot} name={pilotName} documents />
      )}
      {exportError && (
        <p className="hr3-error-inline" role="alert">
          {exportError}
        </p>
      )}
      {query.isLoading ? (
        <Loading layout={section === "overview" ? "hrOverview" : view === "calendar" ? "calendar" : view === "board" ? "board" : "employees"} />
      ) : query.isError && !data ? (
        <div className="hr3-empty" role="alert">
          <p>Не удалось загрузить данные</p>
          <button
            className="hr3-text-button"
            onClick={() => void query.refetch()}
          >
            Повторить
          </button>
        </div>
      ) : data ? (
        <>
          {query.isError && (
            <p className="hr3-error-inline" role="alert">
              Не удалось получить данные Estimate
            </p>
          )}
          {section === "onboarding" && pilot && !rows.length ? (
            <HRProgress pilot={pilot} name={pilotName} />
          ) : section === "overview" ? (
            <Overview
              data={data}
              allowed={user?.hr_design_enabled ? Object.keys(meta) : []}
            />
          ) : section === "settings" && data.sources.length > 0 ? (
            <HRSourceCatalog
              readings={sync.progress?.readings}
              data={data}
              expanded
            />
          ) : (
            <>
              <SectionSummary section={section} rows={rows} />
              <div
                className={
                  section === "employees" ? "hr3-roster-layout" : undefined
                }
              >
                {rows.length > 0 ? (
                  <section
                    className="hr3-data-panel"
                    aria-label={details.title}
                  >
                    <div className="hr3-data-heading">
                      {section === "leave" && hasCalendar && (
                        <div
                          className="hr3-view-switch"
                          aria-label="Представление"
                        >
                          {(["calendar", "table"] as const).map((option) => (
                            <button
                              key={option}
                              aria-pressed={activeView === option}
                              onClick={() => setView(option)}
                            >
                              {option === "calendar" ? "Календарь" : "Список"}
                            </button>
                          ))}
                        </div>
                      )}
                      {hasBoard && (
                        <div
                          className="hr3-view-switch"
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
                    <div className="hr3-toolbar">
                      <label className="hr3-search">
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
                          <div className="hr3-filter">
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
                                  rows.some(
                                    (row) => row.source_id === source.id,
                                  ),
                                )
                                .map((source) => (
                                  <option value={source.id} key={source.id}>
                                    {source.title}
                                  </option>
                                ))}
                            </Select>
                          </div>
                          <div className="hr3-filter">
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
                        <div key={key} className="hr3-filter">
                          <SlidersHorizontal size={13} />
                          <Select
                            aria-label={
                              columns.find((column) => column.key === key)
                                ?.label || key
                            }
                            value={filters[key] || ""}
                            onChange={(event) => {
                              setFilters({
                                ...filters,
                                [key]: event.target.value,
                              });
                              setPage(1);
                            }}
                          >
                            <option value="">
                              {columns.find((column) => column.key === key)
                                ?.label || key}
                              : все
                            </option>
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
                                  {value}
                                </option>
                              ))}
                          </Select>
                        </div>
                      ))}
                      {columns.length > 5 && (
                        <details className="hr3-columns">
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
                              className="hr3-text-button"
                              onClick={() => setColumnKeys(null)}
                            >
                              По умолчанию
                            </button>
                          </div>
                        </details>
                      )}
                      <span className="hr3-result-count">
                        {countLabel(
                          filtered.length,
                          "запись",
                          "записи",
                          "записей",
                        )}
                      </span>
                      {hasFilters && (
                        <button
                          className="hr3-icon-button"
                          title="Сбросить фильтры"
                          aria-label="Сбросить фильтры"
                          onClick={clear}
                        >
                          <X size={16} />
                        </button>
                      )}
                    </div>

                    {filtered.length === 0 ? (
                      <Empty title="Ничего не найдено" text="" clear={clear} />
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
                        <div className="hr3-pagination">
                          <span>
                            {(currentPage - 1) * 25 + 1}–
                            {Math.min(currentPage * 25, filtered.length)} из{" "}
                            {filtered.length.toLocaleString("ru-RU")}
                          </span>
                          <div>
                            <button
                              className="hr3-icon-button"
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
                              className="hr3-icon-button"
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
                  <div className="hr3-empty">
                    <p>
                      {data.state === "error"
                        ? "Не удалось прочитать данные раздела"
                        : ["onboarding", "compensation"].includes(section)
                          ? "Данные пока не подключены"
                          : "Записей нет"}
                    </p>
                    {!!data.sources.length && (
                      <button
                        className="hr3-text-button"
                        onClick={() => setSourceOpen(true)}
                      >
                        Посмотреть источники
                      </button>
                    )}
                  </div>
                )}
                {section === "employees" && rows.length > 0 && (
                  <TeamComposition rows={rows} />
                )}
              </div>
            </>
          )}
        </>
      ) : null}
      <ModalPresence>
        {selected && data && (
          <DetailDrawer
            row={selected}
            columns={columns}
            sources={data.sources}
            section={section}
            close={() => setSelected(null)}
          />
        )}
      </ModalPresence>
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
    <div className="hr3-table-scroll">
      <table className="hr3-table">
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
              <span className="hr3-sr-only">Карточка</span>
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
                      className="hr3-row-button"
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
                  className="hr3-icon-button"
                  aria-label={`Открыть карточку ${previewText(row.name || row.employee_name || row[columns[0]?.key])}`}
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
}: {
  data: HRPreviewData;
  allowed: readonly string[];
}) {
  const departments = data.rows.filter((row) => row.kind === "department");
  const vacancies = data.rows.filter((row) => row.kind === "vacancy");
  const absences = data.rows.filter((row) => row.kind === "absence");
  const maxDepartment = Math.max(
    1,
    ...departments.map((row) => Number(row.count) || 0),
  );
  return (
    <div className="hr3-overview">
      {data.metrics.length > 0 && (
        <div className="hr3-overview-stats">
          {data.metrics.map((metric, index) => (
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
      )}
      <div className="hr3-overview-grid">
        {departments.length > 0 && (
          <section className="hr3-departments">
            <header>
              <h2>Состав команды</h2>
              {allowed.includes("employees") && (
                <Link to="/hr-design/employees">Сотрудники</Link>
              )}
            </header>
            <div className="hr3-department-bars">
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
          </section>
        )}
        {absences.length > 0 && (
          <section className="hr3-overview-absences">
            <header>
              <h2>
                {absences.some(
                  (row) => previewText(row.status) === "Ближайшая запись",
                )
                  ? "Ближайшие отсутствия"
                  : "Последние заявки на отсутствие"}
              </h2>
              {allowed.includes("leave") && (
                <Link to="/hr-design/leave">Календарь</Link>
              )}
            </header>
            <table>
              <tbody>
                {absences.map((row, index) => (
                  <tr key={index}>
                    <td>
                      {previewText(row.name)}
                      <small>{previewText(row.type)}</small>
                    </td>
                    <td>
                      {previewDate(row.start_date)}
                      <small>по {previewDate(row.end_date)}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        {vacancies.length > 0 && (
          <section className="hr3-overview-vacancies">
            <header>
              <h2>Отклики по вакансиям</h2>
              {allowed.includes("recruitment") && (
                <Link to="/hr-design/recruitment">Подбор</Link>
              )}
            </header>
            <table>
              <thead>
                <tr>
                  <th>Вакансия / источник</th>
                  <th>Записей</th>
                </tr>
              </thead>
              <tbody>
                {vacancies.map((row, index) => (
                  <tr key={index}>
                    <td>{previewText(row.name)}</td>
                    <td>{Number(row.count).toLocaleString("ru-RU")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
      {!departments.length && !vacancies.length && !absences.length && (
        <p className="hr3-empty">Данные обзора не подключены</p>
      )}
    </div>
  );
}

function DetailDrawer({
  row,
  columns,
  sources,
  section,
  close,
}: {
  row: PreviewRow;
  columns: PreviewColumn[];
  sources: PreviewSource[];
  section: HRPreviewSection;
  close: () => void;
}) {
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
      className="hr3-drawer"
      aria-labelledby="hr3-detail-title"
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
        <h2 className="hr-person-title" id="hr3-detail-title">
          {section === "employees" && (
            <EmployeeAvatar row={row} className="hr3-avatar" />
          )}
          {name}
        </h2>
        <button
          ref={closeRef}
          className="hr3-icon-button"
          onClick={close}
          aria-label="Закрыть карточку"
        >
          <X size={20} />
        </button>
      </header>
      <div className="hr3-drawer-content">
        <dl className="hr3-detail-fields">
          {detailColumns
            .filter(
              (c) =>
                !(
                  ["name", "candidate_name", "employee_name"].includes(c.key) &&
                  previewText(row[c.key]) === name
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
        {sourceFields.length > 0 && (
          <section className="hr3-questionnaire">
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
        <section className="hr3-detail-source">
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
              {row.source_row ? ` · строка ${previewText(row.source_row)}` : ""}
            </p>
          )}
        </section>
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
    <div className="hr3-calendar-wrap">
      <div className="hr3-calendar-heading">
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
            className="hr3-text-button"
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
            className="hr3-icon-button"
            aria-label="Предыдущий месяц"
            onClick={() => shift(-1)}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            className="hr3-icon-button"
            aria-label="Следующий месяц"
            onClick={() => shift(1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      <div className="hr3-calendar-body">
        <div className="hr3-calendar">
          <div className="hr3-calendar-week">
            {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
          <div className="hr3-calendar-days">
            {days.map((value) => {
              const events = dated.filter((row) => leaveIntersects(row, value));
              return (
                <button
                  className={`hr3-day ${!value.startsWith(prefix) ? "hr3-day--outside" : ""} ${value === today ? "hr3-day--today" : ""} ${value === day ? "hr3-day--selected" : ""}`}
                  key={value}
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
                      data-kind={leaveKind(row.type)}
                    >
                      {previewText(row.employee_name || row.name) ||
                        "Отсутствие"}
                    </small>
                  ))}
                  {events.length > 2 && <em>+{events.length - 2} ещё</em>}
                </button>
              );
            })}
          </div>
        </div>
        <div className="hr3-calendar-agenda">
          <div className="hr3-section-heading">
            <h3>
              {day
                ? `Записи на ${previewDate(day)}`
                : "Отсутствия в этом месяце"}
            </h3>
            {day && (
              <button className="hr3-text-button" onClick={() => setDay(null)}>
                Весь месяц
                <X size={12} />
              </button>
            )}
          </div>
          {active.length ? (
            active.map((row, index) => (
              <button
                className="hr3-agenda-row"
                data-kind={leaveKind(row.type)}
                key={previewText(row.id) || index}
                onClick={() => open(row)}
              >
                <span className="hr3-person">
                  <span className="hr3-avatar">
                    {previewInitials(row.employee_name || row.name)}
                  </span>
                  <span>
                    {previewText(row.employee_name || row.name) ||
                      "Сотрудник не указан"}
                    <small>{previewText(row.type) || "Тип не указан"}</small>
                  </span>
                </span>
                <span>{leavePeriod(row)}</span>
                <Pill>
                  {previewText(row.approval_status) ||
                    "Согласование не указано"}
                </Pill>
                <ChevronRight size={16} />
              </button>
            ))
          ) : (
            <div className="hr3-agenda-empty">
              <p>Нет записей за этот период</p>
              {dated.length > 0 && (
                <button
                  className="hr3-text-button"
                  onClick={() => {
                    const latest = dated
                      .map((row) => previewDay(row.start_date)!)
                      .sort()
                      .at(-1)!;
                    const date = new Date(latest + "T12:00:00Z");
                    setMonth(
                      new Date(
                        Date.UTC(
                          date.getUTCFullYear(),
                          date.getUTCMonth(),
                          1,
                          12,
                        ),
                      ),
                    );
                    setDay(latest);
                  }}
                >
                  К последней записи <ArrowUpRight size={14} />
                </button>
              )}
            </div>
          )}
          {rows.length > dated.length && (
            <p className="hr3-calendar-note">
              <Info size={14} />
              {rows.length - dated.length} записей без распознанной даты начала
              доступны в списке.
            </p>
          )}
        </div>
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
    <div className="hr3-board">
      {groups.map((group) => {
        const items = rows.filter(
          (row) => (previewText(row.stage) || "Этап не указан") === group,
        );
        return (
          <section className="hr3-board-column" key={group}>
            <header>
              <span className="hr3-dot" />
              <h3>{group}</h3>
              <span className="hr3-count">{items.length}</span>
            </header>
            {items.map((row, index) => (
              <button
                className="hr3-board-card"
                onClick={() => open(row)}
                key={previewText(row.id) || index}
              >
                <span className="hr3-person">
                  <span className="hr3-avatar">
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


function leaveKind(value: unknown) {
  const type = previewText(value).toLowerCase();
  if (/sick|больнич|лікарня/.test(type)) return "sick";
  if (/vacation|(?:annual|paid|unpaid)\s+leave|отпуск|відпуст/.test(type))
    return "vacation";
  return "other";
}

function SectionSummary({
  section,
  rows,
}: {
  section: HRPreviewSection;
  rows: PreviewRow[];
}) {
  if (!rows.length || !["employees", "recruitment", "leave"].includes(section))
    return null;
  const metrics =
    section === "employees"
      ? [
          ["В реестре", rows.length],
          [
            "Работают",
            rows.filter(
              (row) => previewText(row.status).toLowerCase() === "active",
            ).length,
          ],
          [
            "На паузе",
            rows.filter(
              (row) => previewText(row.status).toLowerCase() === "paused",
            ).length,
          ],
          [
            "Не работают",
            rows.filter(
              (row) => previewText(row.status).toLowerCase() === "inactive",
            ).length,
          ],
        ]
      : section === "recruitment"
        ? [
            ["Записей подбора", rows.length],
            [
              "Таблиц с откликами",
              new Set(rows.map((row) => row.source_id)).size,
            ],
            [
              "Листов с откликами",
              new Set(rows.map((row) => `${row.source_id}:${row.source_tab}`))
                .size,
            ],
          ]
        : [
            ["Записей в реестре", rows.length],
            [
              "Отпуска",
              rows.filter((row) => leaveKind(row.type) === "vacation").length,
            ],
            [
              "Больничные",
              rows.filter((row) => leaveKind(row.type) === "sick").length,
            ],
            [
              "Другие отсутствия",
              rows.filter((row) => leaveKind(row.type) === "other").length,
            ],
          ];
  return (
    <div className="hr3-summary-strip">
      {metrics.map(([label, count]) => (
        <div key={label}>
          <span>{label}</span>
          <strong>{Number(count).toLocaleString("ru-RU")}</strong>
        </div>
      ))}
    </div>
  );
}

function TeamComposition({ rows }: { rows: PreviewRow[] }) {
  const active = rows.filter(
    (row) => previewText(row.status).toLowerCase() === "active",
  );
  const departments = new Map<string, number>();
  active.forEach((row) => {
    const title = previewText(row.department) || "Не указан";
    departments.set(title, (departments.get(title) || 0) + 1);
  });
  return (
    <aside className="hr3-team-panel">
      <h2>По отделам</h2>
      <p>{active.length} работающих сотрудников</p>
      <div className="hr3-team-total">
        <strong>{active.length}</strong>
        <span>в команде</span>
      </div>
      <div className="hr3-team-distribution">
        {[...departments]
          .sort((a, b) => b[1] - a[1])
          .map(([name, count]) => (
            <div key={name}>
              <span>{name}</span>
              <strong>{count}</strong>
              <div>
                <i
                  style={{
                    width: `${(count / Math.max(1, active.length)) * 100}%`,
                  }}
                />
              </div>
            </div>
          ))}
      </div>
    </aside>
  );
}
