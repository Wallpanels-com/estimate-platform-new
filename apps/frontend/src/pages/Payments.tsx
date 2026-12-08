import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  Download,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { firstPage } from "../lib/access";
import { useI18n } from "../lib/i18n";
import { request, download, errorMessage } from "../lib/api";
import {
  paymentColumns,
  multipleKeys,
  emptyPaymentFilters,
  filterPayments,
  sortPayments,
  invalidPaymentFilters,
  type PaymentKey,
  type PaymentsData,
} from "../lib/payments";
import MultiChoice from "../components/MultiChoice";
import "./payments.css";

export default function Payments() {
  const { user } = useAuth();
  return user?.sales_control_enabled ? (
    <PaymentsView />
  ) : (
    <Navigate to={firstPage(user)} replace />
  );
}
function PaymentsView() {
  const { language } = useI18n();
  const s = (ru: string, en: string) => (language === "ru" ? ru : en);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [applied, setApplied] = useState(emptyPaymentFilters),
    [draft, setDraft] = useState(emptyPaymentFilters);
  const [sort, setSort] = useState<{
    key: PaymentKey;
    direction: "asc" | "desc";
  }>({ key: "date", direction: "desc" });
  const query = useQuery({
    queryKey: ["payments-live"],
    queryFn: ({ signal }) => request<PaymentsData>("/payments", { signal }),
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    staleTime: 0,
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
          <p>
            {s(
              "Лист Google Sheets · только просмотр · обновление каждые 20 секунд",
              "Google Sheets · read-only · refreshes every 20 seconds",
            )}
          </p>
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
              {s("Открыть источник", "Open source")}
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
          if (!invalid) setApplied(structuredClone(draft));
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
              <input
                type={type}
                step={type === "number" ? "0.01" : undefined}
                value={draft[key]}
                onChange={(e) => change(key, e.target.value)}
              />
            </label>
          ))}
          {multipleKeys.map((key) => (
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
        <strong>
          {s(
            `Показано ${filtered.length} из ${rows.length}`,
            `${filtered.length} of ${rows.length} payments`,
          )}{" "}
          · {money(total)}
        </strong>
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
        className="payments-table-wrap"
        tabIndex={0}
        aria-label={s("Таблица платежей", "Payments table")}
      >
        <table className="payments-table">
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
                    onClick={() =>
                      setSort((old) => ({
                        key,
                        direction:
                          old.key === key && old.direction === "asc"
                            ? "desc"
                            : "asc",
                      }))
                    }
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
              <tr>
                <td colSpan={10}>
                  {s("Загрузка Payments…", "Loading Payments…")}
                </td>
              </tr>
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
              filtered.map((row) => (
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
    </section>
  );
}
