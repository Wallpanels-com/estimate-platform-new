import { Loading } from "./PulseLoading";
import { useDialogMotion } from "./ui";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { errorMessage, request } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  previewDate,
  safePreviewUrl,
  type HRPreviewData,
  type PreviewSource,
} from "../lib/hrPreview";
import type { HRSourceOrigin } from "../lib/hrSourceOrigins";
import { countLabel } from "../lib/employeePilot";
import { DocumentImport } from "./DriveDocuments";
import "./hr-sources.css";

function SourceAnchor({
  url,
  children,
  title,
}: {
  url?: string;
  children: ReactNode;
  title?: string;
}) {
  const href = safePreviewUrl(url);
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" title={title}>
      {children}
    </a>
  ) : (
    <span>{children}</span>
  );
}
function needsAttention(source: PreviewSource) {
  return (
    !!source.error ||
    ["stale", "error", "unavailable"].includes(source.state || "")
  );
}
function sourceStatus(source: PreviewSource, mode: unknown) {
  if (needsAttention(source)) {
    return source.error_code && source.error ? source.error : "Не обновлено";
  }
  if (source.sync_mode === "manual") return "Загружено вручную";
  if (
    source.sync_mode === "automatic" ||
    /public_export_readonly|service_account_readonly/.test(String(mode))
  )
    return "Автоматически";
  return source.last_success_at ? "Загружено" : "Нет данных";
}
export function SourceStatus({
  data,
  checkedAt,
}: {
  data?: HRPreviewData;
  checkedAt?: string | null;
}) {
  if (!data?.sources.length) return null;
  const failures = data.sources.filter(needsAttention);
  if (failures.length === 1) {
    const source = failures[0];
    const reason =
      source.error_code === "access"
        ? "Нет доступа к таблице Google"
        : sourceStatus(source, null);
    const stamp = source.last_success_at;
    return (
      <span className="hs-warning hs-reason" title={source.title}>
        <span>{reason}</span>
        <span>
          {stamp
            ? "Данные от " + previewDate(stamp, true)
            : "Нет подтверждённой даты загрузки"}
        </span>
      </span>
    );
  }
  if (failures.length)
    return (
      <span className="hs-warning">
        Не удалось обновить источники ({failures.length} из{" "}
        {data.sources.length})
      </span>
    );
  const manual = data.sources.filter((s) => s.sync_mode === "manual").length;
  if (manual)
    return (
      <span>
        {data.sources.length - manual} авто · {manual} вручную
      </span>
    );
  const stamp =
    checkedAt ||
    (data.sources.length === 1
      ? data.sources[0].last_success_at
      : data.checked_at);
  return stamp ? (
    <span title="Последняя проверка по Киеву">
      Проверено {previewDate(stamp, true)}
    </span>
  ) : null;
}
export function HRSourcePanel({
  data,
  variant,
  close,
  loading,
  reload,
  readings,
}: {
  data?: HRPreviewData;
  variant: "hr3" | "hrp";
  close: () => void;
  loading: boolean;
  reload: () => void;
  readings?: Record<string, string>;
}) {
  const { user } = useAuth();
  const panel = useRef<HTMLDialogElement>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  const id = variant + "-source-panel";
  const motion = useDialogMotion(panel, panel);
  useEffect(() => {
    const trigger = document.querySelector<HTMLButtonElement>(
      'button[aria-controls="' + id + '"]',
    );
    const dialog = panel.current;
    const outside = (e: Event) => {
      if (dialog?.dataset.closing) return;
      if (dialog && e.target === dialog && e instanceof MouseEvent) {
        const r = dialog.getBoundingClientRect();
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
          dismiss.current();
        return;
      }
      if (
        panel.current?.contains(e.target as Node) ||
        trigger?.contains(e.target as Node)
      )
        return;
      dismiss.current();
    };
    const escape = (e: KeyboardEvent) => {
      if (dialog?.dataset.closing) return;
      if (
        e.key !== "Escape" ||
        (e.target instanceof window.Element &&
          e.target.closest("dialog") !== dialog)
      )
        return;
      e.preventDefault();
      dismiss.current();
      trigger?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("click", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("click", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [id]);
  return (
    <dialog
      {...motion}
      ref={panel}
      id={id}
      className="hs-panel"
      aria-label="Источники данных"
      tabIndex={-1}
    >
      <header>
        <h2>Источники</h2>
        {(data?.section !== "employees" || data.roster_sync) && (
          <button
            type="button"
            className={variant + "-icon-button"}
            aria-label="Проверить обновления"
            title={loading ? "Идёт проверка" : "Проверить обновления"}
            disabled={loading}
            onClick={reload}
          >
            <RefreshCw size={16} />
          </button>
        )}
        <button
          type="button"
          className={variant + "-icon-button"}
          onClick={() => {
            close();
            document
              .querySelector<HTMLButtonElement>(
                'button[aria-controls="' + id + '"]',
              )
              ?.focus();
          }}
          aria-label="Закрыть источники"
        >
          <X size={18} />
        </button>
      </header>
      {data?.section === "documents" ? (
        <div className="docs-sources">
          {data.sources.map((source) => (
            <SourceAnchor key={source.id} url={source.url}>
              <FileSpreadsheet size={20} />
              <span>
                {source.title}
                <small>Реестр сотрудников</small>
              </span>
              <ExternalLink size={16} />
            </SourceAnchor>
          ))}
          {data.employee_folder_url && (
            <SourceAnchor url={data.employee_folder_url}>
              <FolderOpen size={20} />
              <span>
                {data.office === "miami" ? "Сотрудники Майами" : "Employees"} ·
                Google Диск
                <small>Общая папка с документами сотрудников</small>
              </span>
              <ExternalLink size={16} />
            </SourceAnchor>
          )}
          {data.can_upload_files && (
            <p>
              Файлы, добавленные в Estimate, хранятся в карточках сотрудников.
            </p>
          )}
          {variant === "hrp" &&
            data.office !== "miami" &&
            user?.can_manage_access && <DocumentImport reload={reload} />}
        </div>
      ) : data ? (
        <HRSourceCatalog data={data} variant={variant} readings={readings} />
      ) : loading ? (
        <Loading layout="history" />
      ) : (
        <p role="status">Нет данных</p>
      )}
    </dialog>
  );
}

function PrivateImport({ sources }: { sources: PreviewSource[] }) {
  const input = useRef<HTMLInputElement>(null);
  const cache = useQueryClient();
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  async function upload() {
    if (!file || busy) return;
    setBusy(true);
    try {
      if (file.size > 4194304)
        throw new Error("Максимальный размер файла — 4 МБ");
      const body = await file.text();
      const allowed = new Set(
        sources.filter((s) => s.sync_mode === "manual").map((s) => s.id),
      );
      const batch = JSON.parse(body);
      if (
        !Array.isArray(batch?.sources) ||
        !batch.sources.length ||
        batch.sources.some((s: { id: string }) => !allowed.has(s?.id))
      )
        throw new SyntaxError();
      const result = await request<{ sources: number }>(
        "/operations/hr-preview-connector",
        { method: "POST", body },
        60000,
      );
      setStatus("Обновлено таблиц — " + result.sources);
      setFile(undefined);
      await cache.invalidateQueries({ queryKey: ["hr-preview"] });
    } catch (e) {
      setStatus(
        e instanceof SyntaxError
          ? "Нужен файл импорта Google Drive в формате JSON"
          : errorMessage(e),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <input
        ref={input}
        type="file"
        aria-label="Файл импорта Google Drive"
        hidden
        accept=".json,application/json"
        onChange={(e) => {
          setFile(e.target.files?.[0]);
          setStatus("");
          e.target.value = "";
        }}
      />
      <button
        type="button"
        disabled={busy}
        className="hs-filter"
        onClick={() => input.current?.click()}
      >
        Выбрать файл
      </button>
      {file && (
        <button
          className="hs-filter"
          type="button"
          disabled={busy}
          onClick={() => void upload()}
        >
          {busy ? "Загрузка…" : "Импортировать " + file.name}
        </button>
      )}
      {status && <span role="status">{status}</span>}
    </>
  );
}

export function HRSourceCatalog({
  data,
  expanded = false,
  readings,
  variant = "hr3",
}: {
  data: HRPreviewData;
  expanded?: boolean;
  readings?: Record<string, string>;
  variant?: "hrp" | "hr3";
}) {
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const [attention, setAttention] = useState(false);
  const [manualOnly, setManualOnly] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const [fallback, setFallback] = useState("");
  useEffect(() => {
    if (!copyMessage) return;
    const timer = window.setTimeout(() => setCopyMessage(""), 2500);
    return () => window.clearTimeout(timer);
  }, [copyMessage]);
  const manualCount = data.sources.filter(
    (s) => s.sync_mode === "manual",
  ).length;
  const manual = expanded && manualCount > 0 && manualOnly;
  const coverage = useQuery({
    queryKey: ["hr-design", user?.id, "settings"],
    queryFn: ({ signal }) =>
      request<HRPreviewData>("/hr-design/settings", { signal }),
    enabled:
      variant === "hr3" &&
      user?.hr_design_enabled === true &&
      data.section !== "settings" &&
      data.sources.length > 0,
    staleTime: 60_000,
    retry: 1,
  });
  const coverageRows =
    data.section === "settings"
      ? data.rows
      : variant === "hr3" && user?.hr_design_enabled
        ? coverage.data?.rows
        : undefined;
  const rows = useMemo(
    () =>
      new Map(
        coverageRows?.map((row) => [row.source_id + ":" + row.source_tab, row]),
      ),
    [coverageRows],
  );
  const countable = ["employees", "leave", "documents", "recruitment"].includes(
    data.section,
  );
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    if (countable)
      for (const row of data.rows) {
        const key = row.source_id + ":" + row.source_tab;
        map.set(key, (map.get(key) || 0) + 1);
      }
    return map;
  }, [data.rows, countable]);
  const showSync =
    variant === "hr3" || data.section !== "employees" || !!data.roster_sync;
  const errors = showSync ? data.sources.filter(needsAttention).length : 0;
  const query = search.trim().toLocaleLowerCase();
  const matches = data.sources.filter(
    (source) =>
      (!manual || source.sync_mode === "manual") &&
      (!attention || !errors || needsAttention(source)) &&
      [source.title, ...(source.tabs || []).map((tab) => tab.title)].some(
        (name) => name.toLocaleLowerCase().includes(query),
      ),
  );
  const searchable = data.sources.length > 3 || expanded;
  async function copySources() {
    const links = matches.flatMap((s) => {
      const url = safePreviewUrl(s.url);
      return url ? [s.title.trim() + " — " + url] : [];
    });
    if (!links.length) return;
    try {
      await navigator.clipboard.writeText(links.join("\n"));
      setCopyMessage("Скопировано · " + links.length);
      setFallback("");
    } catch {
      setFallback(links.join("\n"));
    }
  }
  return (
    <section
      className={
        "hs-list " +
        (variant === "hrp" ? "hrp-sources" : "hr3-catalog") +
        (expanded ? " hs-expanded" : "")
      }
      aria-label="Карта источников"
    >
      {searchable && (
        <div className="hs-tools hr3-catalog-heading">
          {expanded && (
            <h2>
              {countLabel(data.sources.length, "таблица", "таблицы", "таблиц")}{" "}
              ·{" "}
              {countLabel(
                data.sources.reduce((sum, s) => sum + (s.tabs?.length || 0), 0),
                "лист",
                "листа",
                "листов",
              )}
            </h2>
          )}
          <label>
            <Search size={16} />
            <input
              aria-label="Поиск источника"
              placeholder="Таблица или лист"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setFallback("");
                setCopyMessage("");
              }}
            />
          </label>
          {expanded && manualCount > 0 && (
            <button
              type="button"
              className="hs-filter"
              aria-pressed={manual}
              onClick={() => {
                setManualOnly(!manual);
                setAttention(false);
                setSearch("");
                setFallback("");
                setCopyMessage("");
              }}
            >
              Ручная загрузка · {manualCount}
            </button>
          )}
          {manual && matches.length > 0 && (
            <button
              type="button"
              className="hs-copy"
              onClick={() => void copySources()}
            >
              <Copy size={15} />
              <span aria-live="polite">
                {copyMessage || "Скопировать ссылки · " + matches.length}
              </span>
            </button>
          )}
          {manual &&
            user?.can_manage_access &&
            !user.hr_preview_team_enabled && (
              <PrivateImport sources={data.sources} />
            )}
          {!!errors && (
            <button
              className="hs-filter"
              aria-pressed={attention}
              onClick={() => {
                setAttention((v) => !v);
                setManualOnly(false);
                setFallback("");
                setCopyMessage("");
              }}
            >
              Не обновлено · {errors}
            </button>
          )}
        </div>
      )}
      {manual && fallback && (
        <textarea
          readOnly
          aria-label="Ссылки для копирования"
          className="hs-copy-links"
          rows={4}
          value={fallback}
          onFocus={(e) => e.currentTarget.select()}
          autoFocus
        />
      )}
      <div className="hs-scroll">
        {!matches.length && (
          <p>
            {data.sources.length
              ? "Ничего не найдено"
              : "Таблицы не подключены"}
          </p>
        )}
        {matches.map((source) => {
          const origin = (source as PreviewSource & { origin?: HRSourceOrigin })
            .origin;
          const tabs = source.tabs || [];
          const count = tabs.reduce(
            (sum, tab) => sum + (counts.get(source.id + ":" + tab.title) || 0),
            0,
          );
          const mode = rows.get(source.id + ":" + tabs[0]?.title)?.mode;
          const time =
            readings?.[source.id] ||
            source.last_success_at ||
            source.captured_at;
          const direct = source.url?.split("#")[0];
          const status = sourceStatus(source, mode);
          return (
            <details
              className="hs-book hr3-catalog-source"
              key={source.id}
              open={matches.length === 1 || undefined}
            >
              <summary>
                <FileSpreadsheet size={18} aria-hidden />
                <span className="hs-name">
                  <SourceAnchor title="Открыть Google Sheets" url={source.url}>
                    {source.title.trim()} <ExternalLink size={13} />
                  </SourceAnchor>
                  <small>
                    {countable
                      ? countLabel(count, "запись", "записи", "записей") + " · "
                      : ""}
                    {countLabel(tabs.length, "лист", "листа", "листов")}
                  </small>
                </span>
                <span
                  className={
                    "hs-fresh" +
                    (showSync && needsAttention(source) ? " hs-warning" : "")
                  }
                >
                  {showSync && <span>{status}</span>}
                  {showSync && time && (
                    <time
                      title="Последнее успешное обновление по Киеву"
                      dateTime={time}
                    >
                      {previewDate(time, true)}
                    </time>
                  )}
                </span>
                <ChevronDown size={16} aria-hidden />
              </summary>
              <div className="hs-details">
                {origin && (
                  <div className="hs-origin">
                    {origin.parentUrl && origin.parentUrl !== source.url && (
                      <SourceAnchor url={origin.parentUrl}>
                        <FolderOpen size={14} /> {origin.parentTitle}
                      </SourceAnchor>
                    )}{" "}
                    {origin.note && <span>{origin.note}</span>}
                  </div>
                )}
                {tabs.map((tab) => {
                  const key = source.id + ":" + tab.title;
                  const count = counts.get(key) || 0;
                  const record = rows.get(key);
                  const url =
                    direct && Number.isInteger(tab.sheet_id)
                      ? direct + "#gid=" + tab.sheet_id
                      : source.url;
                  return (
                    <div key={key} className="hs-tab">
                      <SourceAnchor url={url}>{tab.title}</SourceAnchor>
                      <span>
                        {countable
                          ? count
                            ? countLabel(count, "запись", "записи", "записей")
                            : "Не включён в список"
                          : record
                            ? countLabel(
                                Number(record.row_count || 0),
                                "непустая строка",
                                "непустые строки",
                                "непустых строк",
                              )
                            : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}
