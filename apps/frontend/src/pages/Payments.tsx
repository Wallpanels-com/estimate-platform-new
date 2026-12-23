import { useStudio } from "../components/studioContext";
import AmountInput from "../components/AmountInput";
import { StudioInput } from "../components/StudioDate";
import { Pair } from "../components/StableLabel";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  ArrowDown,
  ArrowUp,
  Download,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import { paymentsQuery } from "../lib/paymentQuery";
import { useAuth } from "../lib/auth";
import { canAccess, firstPage } from "../lib/access";
import { useI18n } from "../lib/i18n";
import { request, download, errorMessage } from "../lib/api";
import {
  paymentColumns,
  paginatePayments,
  paymentPageSizes,
  paymentPageLinks,
  multipleKeys,
  emptyPaymentFilters,
  filterPayments,
  sortPayments,
  invalidPaymentFilters,
  type PaymentKey,
  type PaymentsData,
} from "../lib/payments";
import { readPaymentView, savePaymentView } from "../lib/paymentView";
import Select from "../components/Select";
import MultiChoice from "../components/MultiChoice";
import "./payments.css";

export default function Payments() {
  const { user } = useAuth();
  return canAccess(user, "payments") ? (
    <PaymentsView key={user!.id} userId={user!.id} />
  ) : (
    <Navigate to={firstPage(user)} replace />
  );
}
function PaymentsView({ userId }: { userId: string }) {
  const { language } = useI18n();
  const studio = useStudio();
  const { user } = useAuth();
  const s = (ru: string, en: string) => (language === "ru" ? ru : en);
  const tableRef = useRef<HTMLDivElement>(null);
  const [saved] = useState(() => readPaymentView(userId));
  const [page, setPage] = useState(saved.page);
  const [pageSize, setPageSize] = useState(saved.pageSize);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [applied, setApplied] = useState(saved.applied),
    [draft, setDraft] = useState(saved.draft);
  const [sort, setSort] = useState<{
    key: PaymentKey;
    direction: "asc" | "desc";
  }>(saved.sort);
  useEffect(() => {
    savePaymentView(userId, {
      version: 1,
      applied,
      draft,
      sort,
      page,
      pageSize,
    });
  }, [userId, applied, draft, sort, page, pageSize]);
  const query = useQuery({
    queryKey: ["payments-live"],
    queryFn: ({ signal }) => request<PaymentsData>("/payments", { signal }),
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    staleTime: 0,
    ...(user?.workspace_preview_enabled ? paymentsQuery(userId) : {}),
  });
  const data = query.data,
    rows = data?.rows || [];
  const filtered = useMemo(
    () =>
      sortPayments(
        filterPayments(data?.rows || [], applied),
        sort.key,
        sort.direction,
      ),
    [data?.rows, applied, sort],
  );
  const pagination = useMemo(
    () => paginatePayments(filtered, page, pageSize),
    [filtered, page, pageSize],
  );
  useEffect(() => {
    // An empty loading/error state is not an empty source: preserve the saved page until data arrives.
    if (data && page !== pagination.current) setPage(pagination.current);
  }, [data, page, pagination.current]);
  const scrollToTable = () =>
    requestAnimationFrame(() =>
      tableRef.current?.scrollIntoView({ block: "start", behavior: "instant" }),
    );
  const goToPage = (next: number) => {
    setPage(next);
    scrollToTable();
  };
  const options = useMemo(
    () =>
      Object.fromEntries(
        multipleKeys.map((k) => [
          k,
          [...new Set(rows.map((r) => r[k]))].sort((a, b) =>
            a.localeCompare(b, undefined, { numeric: true }),
          ),
        ]),
      ) as Record<(typeof multipleKeys)[number], string[]>,
    [data?.rows],
  );
  const dirty = JSON.stringify(draft) !== JSON.stringify(applied),
    invalid = invalidPaymentFilters(draft);
  const hasFilters = !!(
    applied.from ||
    applied.to ||
    applied.min ||
    applied.max ||
    multipleKeys.some((k) => applied.values[k].length)
  );
  const change = (key: "from" | "to" | "min" | "max", value: string) =>
    setDraft((old) => ({ ...old, [key]: value }));
  const reset = () => {
    const next = emptyPaymentFilters();
    setDraft(next);
    setApplied(next);
    setPage(1);
  };
  const money = (v: number) =>
    v.toLocaleString(language === "ru" ? "ru-RU" : "en-US", {
      style: "currency",
      currency: "USD",
    });
  const total =
    filtered.reduce((n, r) => n + Math.round((r.amount_value || 0) * 100), 0) /
    100;
  const missingAmounts = filtered.filter((r) => r.amount_value == null).length;
  async function exportVisible() {
    if (!data || exporting) return;
    setExporting(true);
    setExportError("");
    try {
      await download("/payments/export", "Payments.xlsx", {
        method: "POST",
        signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({
          checked_at: data.checked_at,
          rows: filtered.map((row) => ({
            source_row: row.source_row,
            cells: paymentColumns.map(([key]) => row[key]),
          })),
        }),
      });
    } catch (error) {
      setExportError(errorMessage(error));
    } finally {
      setExporting(false);
    }
  }
  const labels = Object.fromEntries(paymentColumns);
  return (
    <section className="payments-page">
      <header className="payments-heading">
        <div>
          <h1>Payments</h1>
        </div>
        <div className="payments-heading-actions">
          <button
            type="button"
            className="button"
            disabled={!data || exporting}
            onClick={exportVisible}
          >
            <Download size={16} />
            {exporting
              ? s("Подготовка Excel…", "Preparing Excel…")
              : s("Скачать Excel", "Download Excel")}
          </button>
          {data && (
            <a
              className="button secondary"
              href={data.source_url}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={16} />
              {studio ? (
                <>
                  {" "}
                  <Pair ru="Открыть источник" en="Open source" />
                </>
              ) : (
                <> {s("Открыть источник", "Open source")}</>
              )}
            </a>
          )}
          <button
            type="button"
            className="button secondary"
            disabled={query.isFetching}
            onClick={() => query.refetch()}
            aria-label={s("Обновить платежи", "Refresh payments")}
            title={s("Обновить платежи", "Refresh payments")}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </header>
      <form
        className="payments-filter-panel"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) {
            setApplied(structuredClone(draft));
            setPage(1);
          }
        }}
      >
        <div className="payments-filters">
          {(
            [
              ["from", s("Дата от", "Date from"), "date"],
              ["to", s("Дата до", "Date to"), "date"],
              ["min", s("Сумма от, $", "Amount from, $"), "number"],
              ["max", s("Сумма до, $", "Amount to, $"), "number"],
            ] as const
          ).map(([key, label, type]) => (
            <label key={key}>
              <span className="payment-filter-label">{label}</span>
              {studio ? (
                <>
                  {" "}
                  {type === "number" ? (
                    <AmountInput
                      value={draft[key]}
                      onChange={(v) => change(key, v)}
                    />
                  ) : (
                    <StudioInput
                      type="date"
                      value={draft[key]}
                      onChange={(e) => change(key, e.target.value)}
                    />
                  )}
                </>
              ) : (
                <>
                  {" "}
                  <input
                    type={type}
                    step={type === "number" ? "0.01" : undefined}
                    value={draft[key]}
                    onChange={(e) => change(key, e.target.value)}
                  />
                </>
              )}
            </label>
          ))}
          {multipleKeys.map((key) => query.isPending ? (
            <div className="payment-multi" key={key} aria-hidden="true">
              <span className="payment-filter-label">{labels[key]}</span>
              <span className="sk-mark sk-payment-choice" />
            </div>
          ) : (
            <MultiChoice
              key={key}
              label={labels[key]}
              options={options[key]}
              value={draft.values[key]}
              onChange={(value) =>
                setDraft((old) => ({
                  ...old,
                  values: { ...old.values, [key]: value },
                }))
              }
            />
          ))}
        </div>
        <div className="payments-filter-actions">
          <button
            className="button"
            type="submit"
            disabled={!dirty || !!invalid}
          >
            {s("Применить фильтры", "Apply filters")}
          </button>
          <button
            className="button secondary"
            type="button"
            disabled={!dirty}
            onClick={() => setDraft(structuredClone(applied))}
          >
            {s("Отменить изменения", "Cancel changes")}
          </button>
          <button
            className="button ghost"
            type="button"
            disabled={!hasFilters && !dirty}
            onClick={reset}
          >
            {s("Сбросить все", "Reset all")}
          </button>
          {invalid ? (
            <span role="alert" className="payments-warning">
              {invalid === "dates"
                ? s(
                    "Дата «от» должна быть не позже даты «до».",
                    "Start date must not be after end date.",
                  )
                : s("Проверьте диапазон сумм.", "Check the amount range.")}
            </span>
          ) : (
            <span className="payments-filter-hint">
              {dirty
                ? s(
                    "Изменения фильтров ещё не применены",
                    "Filter changes not applied yet",
                  )
                : s(
                    "В каждом списке можно выбрать несколько значений",
                    "Select one or multiple values in each list",
                  )}
            </span>
          )}
        </div>
      </form>
      {exportError && (
        <div className="payments-warning" role="alert">
          {exportError}
        </div>
      )}
      {(query.isError || data?.stale) && (
        <div className="payments-warning" role="alert">
          {data
            ? s(
                "Не удалось обновить Google Sheets. Показаны последние загруженные данные; повторим автоматически.",
                "Google Sheets could not be refreshed. Showing the last loaded data; retrying automatically.",
              )
            : s(
                "Не удалось загрузить Payments. Проверьте доступ к источнику и повторите обновление.",
                "Could not load Payments. Check source access and retry.",
              )}
        </div>
      )}
      <div className="payments-result-bar" aria-live="polite">
        {query.isPending ? <span role="status" className="sk-mark" aria-label={s("Загрузка платежей", "Loading payments")} /> : <strong>
          {s(
            `Найдено ${filtered.length} из ${rows.length}`,
            `${filtered.length} of ${rows.length} payments`,
          )}{" "}
          · {money(total)}
        </strong>}
        <span>
          {missingAmounts > 0 &&
            s(
              `${missingAmounts} без суммы · `,
              `${missingAmounts} without an amount · `,
            )}
          {data && s("Проверено: ", "Checked: ")}
          {data &&
            new Date(data.checked_at).toLocaleTimeString(
              language === "ru" ? "ru-RU" : "en-US",
            )}
        </span>
      </div>
      <div
        ref={tableRef}
        className="payments-table-wrap"
        tabIndex={0}
        aria-label={s("Таблица платежей", "Payments table")}
      >
        <table className="payments-table" aria-busy={query.isPending}>
          <thead>
            <tr>
              {paymentColumns.map(([key, label]) => (
                <th
                  key={key}
                  aria-sort={
                    sort.key === key
                      ? sort.direction === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    onClick={() => {
                      setPage(1);
                      setSort((old) => ({
                        key,
                        direction:
                          old.key === key && old.direction === "asc"
                            ? "desc"
                            : "asc",
                      }));
                    }}
                  >
                    {label}
                    {sort.key === key &&
                      (sort.direction === "asc" ? (
                        <ArrowUp size={13} />
                      ) : (
                        <ArrowDown size={13} />
                      ))}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {query.isPending ? (
              Array.from({length: 8}, (_, i) => (
                <tr key={i} aria-hidden="true">
                  {paymentColumns.map(([key]) => (
                    <td key={key}><span className="sk-mark sk-payment" /></td>
                  ))}
                </tr>
              ))
            ) : !filtered.length ? (
              <tr>
                <td colSpan={10}>
                  {rows.length
                    ? s(
                        "Нет платежей по выбранным фильтрам.",
                        "No payments match these filters.",
                      )
                    : s("Платежей пока нет.", "No payments available.")}
                </td>
              </tr>
            ) : (
              pagination.items.map((row) => (
                <tr key={row.source_row}>
                  {paymentColumns.map(([key]) => (
                    <td
                      key={key}
                      className={
                        key === "amount" ? "payments-amount" : undefined
                      }
                    >
                      {key === "client" ? (
                        <a
                          href={row.source_url}
                          target="_blank"
                          rel="noreferrer"
                          title={s(
                            `Открыть строку ${row.source_row} в Payments`,
                            `Open row ${row.source_row} in Payments`,
                          )}
                        >
                          {row.client ||
                            s("Клиент не указан", "Client not specified")}
                        </a>
                      ) : key === "date" && row.date_iso ? (
                        row.date_iso.split("-").reverse().join(".")
                      ) : (
                        row[key] || "—"
                      )}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <nav
        className="payments-pagination"
        aria-label={s("Страницы платежей", "Payment pages")}
      >
        <span>
          {s(
            `Строки ${pagination.start}–${pagination.end} из ${filtered.length}`,
            `Rows ${pagination.start}–${pagination.end} of ${filtered.length}`,
          )}
        </span>
        <div className="payments-page-size">
          <span>{s("Строк на странице", "Rows per page")}</span>
          <Select
            aria-label={s("Строк на странице", "Rows per page")}
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
              scrollToTable();
            }}
          >
            {paymentPageSizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </Select>
        </div>
        <div className="payments-page-navigation">
          <button
            type="button"
            className="button secondary"
            disabled={pagination.current === 1}
            onClick={() => goToPage(pagination.current - 1)}
            aria-label={s("Предыдущая страница", "Previous page")}
          >
            <ChevronLeft size={16} />
          </button>
          {paymentPageLinks(pagination.current, pagination.pages).map(
            (number, index) =>
              number === null ? (
                <span key={`gap-${index}`} aria-hidden="true">
                  …
                </span>
              ) : (
                <button
                  key={number}
                  type="button"
                  className={`button payment-page-number ${number === pagination.current ? "" : "secondary"}`}
                  aria-label={s(`Страница ${number}`, `Page ${number}`)}
                  aria-current={
                    number === pagination.current ? "page" : undefined
                  }
                  onClick={() => goToPage(number)}
                >
                  {number}
                </button>
              ),
          )}
          <button
            type="button"
            className="button secondary"
            disabled={pagination.current === pagination.pages}
            onClick={() => goToPage(pagination.current + 1)}
            aria-label={s("Следующая страница", "Next page")}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </nav>
    </section>
  );
}
