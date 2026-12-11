import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ChevronDown,
  FileSpreadsheet,
  FolderOpen,
  Search,
} from "lucide-react";
import { request } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  previewDate,
  previewText,
  safePreviewUrl,
  type HRPreviewData,
  type PreviewRow,
} from "../lib/hrPreview";
import {
  type HRSourceOrigin,
  hrSourcePageDescriptions,
} from "../lib/hrSourceOrigins";

function SourceAnchor({
  url,
  children,
}: {
  url?: string;
  children: React.ReactNode;
}) {
  const href = safePreviewUrl(url);
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <ArrowUpRight size={14} />
    </a>
  ) : (
    <span>{children}</span>
  );
}

export function HRSourceCatalog({
  data,
  expanded = false,
}: {
  data: HRPreviewData;
  expanded?: boolean;
}) {
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const coverage = useQuery({
    queryKey: ["hr-design", user?.id, "settings"],
    queryFn: ({ signal }) =>
      request<HRPreviewData>("/hr-design/settings", { signal }),
    enabled: user?.hr_design_enabled === true && data.section !== "settings",
    staleTime: 60_000,
    retry: 1,
  });
  const coverageRows =
    data.section === "settings" ? data.rows : coverage.data?.rows || [];
  const matches = data.sources.filter((source) =>
    `${source.title} ${source.tabs?.map((tab) => tab.title).join(" ")}`
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    if (
      ["employees", "leave", "documents", "recruitment"].includes(data.section)
    )
      data.rows.forEach((row) => {
        const key = `${row.source_id}:${row.source_tab}`;
        result.set(key, (result.get(key) || 0) + 1);
      });
    return result;
  }, [data]);
  const countable = ["employees", "leave", "documents", "recruitment"].includes(
    data.section,
  );
  const rowMap = useMemo(
    () =>
      new Map(
        coverageRows.map((row) => [`${row.source_id}:${row.source_tab}`, row]),
      ),
    [coverageRows],
  );
  return (
    <section
      className={`hr3-catalog${expanded ? " hr3-catalog--full" : ""}`}
      aria-label="Карта источников"
    >
      {expanded && (
        <div className="hr3-catalog-heading">
          <div>
            <h2>Подключённые таблицы</h2>
            <p>
              {data.sources.length} книг ·{" "}
              {data.sources.reduce(
                (total, source) => total + (source.tabs?.length || 0),
                0,
              )}{" "}
              листов
            </p>
          </div>
          <label className="hr3-search">
            <Search size={16} />
            <input
              aria-label="Поиск источника"
              placeholder="Название таблицы или листа"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
      )}
      {!expanded && (
        <p className="hr3-catalog-intro">
          {hrSourcePageDescriptions[data.section]}
        </p>
      )}
      {matches.length === 0 && (
        <p className="hr3-catalog-empty">
          {data.sources.length
            ? "Источники не найдены"
            : "Источник пока не подключён"}
        </p>
      )}
      {matches.map((source) => {
        const origin = (source as typeof source & { origin?: HRSourceOrigin })
          .origin;
        const tabs = source.tabs || [];
        const rows = coverageRows.filter((row) => row.source_id === source.id);
        const mode = previewText(rows[0]?.mode);
        const stale = source.state === "stale" || !!source.error;
        const automatic =
          /public_export_readonly|service_account_readonly/.test(mode);
        const sourceCount = [...counts]
          .filter(([key]) => key.startsWith(source.id + ":"))
          .reduce((sum, [, count]) => sum + count, 0);
        return (
          <details
            className="hr3-catalog-source"
            key={source.id}
            open={!expanded && matches.length <= 2 ? true : undefined}
          >
            <summary>
              <span className="hr3-catalog-icon">
                <FileSpreadsheet size={18} />
              </span>
              <span className="hr3-catalog-name">
                <strong>{source.title.trim()}</strong>
                <span>
                  {countable
                    ? `${sourceCount.toLocaleString("ru-RU")} записей на странице · `
                    : ""}
                  {tabs.length} листов
                </span>
              </span>
              <span className={`hr3-catalog-state${stale ? " is-stale" : ""}`}>
                {stale
                  ? "Сохранённая копия"
                  : automatic
                    ? "Авточтение"
                    : "Срез данных"}
              </span>
              <ChevronDown size={16} />
            </summary>
            <div className="hr3-catalog-content">
              <div className="hr3-catalog-actions">
                <SourceAnchor url={source.url}>
                  Открыть Google Sheets
                </SourceAnchor>
                {origin?.parentUrl && origin.parentUrl !== source.url && (
                  <SourceAnchor url={origin.parentUrl}>
                    <FolderOpen size={14} />
                    {origin.parentTitle}
                  </SourceAnchor>
                )}
              </div>
              <dl className="hr3-catalog-meta">
                <div>
                  <dt>Откуда ссылка</dt>
                  <dd>
                    {origin?.note ||
                      "Происхождение ссылки отдельно не подтверждено"}
                  </dd>
                </div>
                <div>
                  <dt>На этой странице</dt>
                  <dd>
                    {countable
                      ? sourceCount
                        ? `Отображаются ${sourceCount.toLocaleString("ru-RU")} записей из листов, отмеченных ниже.`
                        : "Книга сохранена в источниках, но её строки не включены в этот рабочий список."
                      : data.section === "settings"
                        ? "Реестр листов и состояния чтения. Непустые строки не равны числу кандидатов."
                        : "Сводные показатели. Подробные записи — в соответствующих разделах."}
                  </dd>
                </div>
                <div>
                  <dt>Обновление</dt>
                  <dd>
                    {stale
                      ? "Последняя попытка чтения не удалась. Используется последняя сохранённая копия."
                      : automatic
                        ? "Сервер проверяет Google Sheets каждые 5 минут, только чтение."
                        : "Сохранённый срез. Автоматическое чтение этой книги не подтверждено."}
                  </dd>
                </div>
                <div>
                  <dt>Успешное чтение</dt>
                  <dd>{previewDate(source.last_success_at, true)}</dd>
                </div>
              </dl>
              <div className="hr3-catalog-tabs">
                {tabs.map((tab) => {
                  const key = `${source.id}:${tab.title}`;
                  const count = counts.get(key) || 0;
                  const record: PreviewRow | undefined = rowMap.get(key);
                  const url =
                    source.url && tab.sheet_id !== null
                      ? `${source.url.split("#")[0]}#gid=${tab.sheet_id}`
                      : source.url;
                  return (
                    <div key={key}>
                      <SourceAnchor url={url}>{tab.title}</SourceAnchor>
                      <span>
                        {countable
                          ? count
                            ? `${count.toLocaleString("ru-RU")} записей здесь`
                            : "Не включён в список"
                          : record
                            ? `${Number(record.row_count || 0).toLocaleString("ru-RU")} непустых строк`
                            : "Лист источника"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </details>
        );
      })}
    </section>
  );
}
