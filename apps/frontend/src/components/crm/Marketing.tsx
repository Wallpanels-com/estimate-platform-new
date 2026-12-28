import { useState, useRef, useLayoutEffect, useMemo } from "react";
import { ArrowUpRight, X, RotateCcw } from "lucide-react";
import { useSalesText } from "../sales/shared";
import { ghlLink } from "../sales/GhlLinks";
import MetricIcon from "../MetricIcon";
import CountUp from "../CountUp";
import { Filter } from "./Filter";
import { num, date } from "./model";
import {
  metrics,
  dimensions,
  standard,
  groups,
  totals,
  filterRows,
  checkTitles,
  titles,
  units,
  money,
  display,
  type BreakdownMode,
  type BreakdownRow,
  type Selection,
  type Open,
  budgetLabel,
  lostLabel,
  initialFilters,
  type Filters,
  type MarketingData,
  type Deal,
} from "./marketingModel";
import { MarketingTable } from "./MarketingTable";
import "./marketing.css";
function Deals({
  data,
  selection,
  close,
}: {
  data: MarketingData;
  selection: Selection;
  close: () => void;
}) {
  const s = useSalesText();
  const dialog = useRef<HTMLDialogElement>(null);
  const [limit, more] = useState(40);
  const [q, search] = useState("");
  useLayoutEffect(() => {
    const el = dialog.current!;
    const opener = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);
  const items = selection.items.filter((d) =>
    [d.name, d.stage, d.source, d.campaign, data.people[d.owner]]
      .join(" ")
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  );
  const { metric } = selection;
  const meetings =
    metric === "booked" || metric === "held" || metric === "pending"
      ? items.reduce(
          (n, d) => n + (metric === "pending" ? d.pending.length : d[metric]),
          0,
        )
      : null;
  return (
    <dialog
      className="mk-deals"
      ref={dialog}
      aria-labelledby="mk-detail"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div>
        <div className="cr-heading">
          <h2 id="mk-detail">{selection.title}</h2>
          <button
            className="cr-btn"
            onClick={close}
            aria-label={s("Закрыть", "Close")}
          >
            <X size={17} />
          </button>
        </div>
        <p className="mk-found" role="status">
          {s("Сделок", "Deals")} · {num(items.length)}
          {meetings !== null &&
            " / " + s("Встреч", "Meetings") + " · " + num(meetings)}
        </p>
        <input
          type="search"
          placeholder={s(
            "Сделка, менеджер, кампания",
            "Deal, manager, campaign",
          )}
          aria-label={s("Поиск сделок", "Find deals")}
          value={q}
          onChange={(e) => {
            search(e.target.value);
            more(40);
          }}
        />
        <div className="mk-list">
          {items.slice(0, limit).map((d) => (
            <a
              key={d.id}
              href={ghlLink(data.location, "opportunity", d.id)}
              target="_blank"
              rel="noopener noreferrer"
            >
              <div>
                <b>{d.name || d.id}</b>
                <span>
                  {[display(data, "owner", d.owner, s), d.pipeline, d.stage]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span>
                  {[
                    d.source || s("Без источника", "No source"),
                    d.campaign,
                    d.budget,
                    d.events.includes("lost") && lostLabel(d, s),
                    d.events.includes("design") &&
                      d.design &&
                      s("Дизайн ", "Design ") + money(d.design),
                    d.events.includes("project") &&
                      d.project &&
                      s("Проект ", "Project ") + money(d.project),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {(selection.metric === "booked" ||
                  selection.metric === "held") && (
                  <span>
                    {titles(s)[selection.metric]} · {num(d[selection.metric])}
                  </span>
                )}
                {d.pending.map((at, i) => (
                  <span key={i}>
                    {s("Без статуса", "Missing outcome")} · {date(at, s)}{" "}
                    {s("(местное время)", "(local time)")}
                  </span>
                ))}
              </div>
              <ArrowUpRight size={17} />
            </a>
          ))}
          {!items.length && <p>{s("Сделки не найдены", "No deals found")}</p>}
          {items.length > limit && (
            <button className="cr-btn" onClick={() => more(limit + 40)}>
              {s("Показать ещё", "Show more")}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

function Checks({
  rows,
  open,
  loading,
}: {
  rows: Deal[];
  open: Open;
  loading: boolean;
}) {
  const s = useSalesText();
  return (
    <section className="cr-panel mk-checks">
      <h2>{s("Проверка карточек", "Card checks")}</h2>
      <p>
        {s(
          "Проверяем поля в сделках с активностью за период. Одна сделка может попасть в несколько строк.",
          "Current fields on deals active in the period. Checks may overlap.",
        )}
      </p>
      {Object.entries(checkTitles(s)).map(([key, label]) => {
        const items = rows.filter((d) => d.missing.includes(key));
        return (
          <button
            key={key}
            disabled={!items.length}
            onClick={() =>
              open(label, items, key === "meeting" ? "pending" : undefined)
            }
          >
            <span>{label}</span>
            <b>{loading ? <i className="sk-mark" /> : num(items.length)}</b>
            <ArrowUpRight size={16} />
          </button>
        );
      })}
    </section>
  );
}

function Distribution({
  rows,
  open,
  lost = false,
  loading,
}: {
  rows: Deal[];
  open: Open;
  lost?: boolean;
  loading: boolean;
}) {
  const s = useSalesText();
  const part = rows.filter((d) =>
    d.events.includes(lost ? "lost" : "qualified"),
  );
  const [all, expand] = useState(false);
  const list = groups(part, (d) => (lost ? lostLabel : budgetLabel)(d, s));
  return (
    <section className="cr-panel mk-chart">
      <h2>
        {lost
          ? s("Причины отказа", "Lost reason")
          : s("Бюджет после квалификации", "Qualified budget")}
      </h2>
      <p>
        {lost
          ? s("Проиграно сделок", "Deals lost")
          : s("Квалифицировано сделок", "Deals qualified")}{" "}
        · {loading ? <i className="sk-mark" /> : num(part.length)}
      </p>
      {loading && (
        <div className="mk-bars-loading" aria-hidden="true">
          {[1, 2, 3].map((i) => (
            <div key={i}>
              <i className="sk-mark" />
              <i className="sk-mark" />
            </div>
          ))}
        </div>
      )}
      {list.slice(0, all ? undefined : 6).map(({ label, items }) => {
        const pct = (100 * items.length) / part.length;
        return (
          <button key={label} onClick={() => open(label, items)}>
            <span>{label}</span>
            <b>{num(items.length)}</b>
            <small>{+pct.toFixed(1)}%</small>
            <i>
              <i style={{ transform: "scaleX(" + pct / 100 + ")" }} />
            </i>
          </button>
        );
      })}
      {!loading && !list.length && (
        <p className="cr-empty">
          {lost
            ? s("Нет проигранных сделок", "No lost deals")
            : s("Нет квалифицированных сделок", "No qualified deals")}
        </p>
      )}
      {list.length > 6 && (
        <button className="cr-btn" onClick={() => expand(!all)}>
          {all
            ? s("Свернуть", "Collapse")
            : s("Показать все", "Show all") + " · " + list.length}
        </button>
      )}
    </section>
  );
}

const empty: MarketingData = {
  rows: [],
  pipelines: [],
  people: {},
  location: "",
  complete: true,
  fields: true,
  calendars: true,
  ambiguous: 0,
};

export function Marketing({
  data: report,
  filters,
  change,
  period,
}: {
  data?: MarketingData;
  filters: Filters;
  change?: (v: Filters) => void;
  period: string;
}) {
  const s = useSalesText(),
    labels = titles(s);
  const loading = !report;
  const data = report ?? empty;
  const [selection, set] = useState<Selection | null>(null);
  const [busy, saving] = useState(false),
    [error, failed] = useState(false);
  const rows = useMemo(() => filterRows(data.rows, filters), [data, filters]);
  const summary = useMemo(() => totals(rows), [rows]);
  const { counts, amounts, gaps } = summary;
  const pending = rows.reduce((n, d) => n + d.pending.length, 0);
  const open: Open = (title, items, metric) => set({ title, items, metric });
  useLayoutEffect(() => {
    set(null);
  }, [period]);
  const loadingAttributes = loading
    ? {
        role: "status",
        "aria-busy": true,
        "aria-label": s(
          "Загрузка маркетингового отчёта",
          "Loading marketing report",
        ),
      }
    : {};
  const dialog = selection && (
    <Deals data={data} selection={selection} close={() => set(null)} />
  );
  if (!change)
    return (
      <div className={loading ? "mk mk-loading" : "mk"} {...loadingAttributes}>
        <Checks rows={rows} open={open} loading={loading} />
        {dialog}
      </div>
    );
  const isDefault = dimensions.every(
    (k) =>
      filters[k].length === initialFilters[k].length &&
      filters[k].every((value) => initialFilters[k].includes(value)),
  );
  const picked = dimensions.flatMap((k) =>
    filters[k].map((value) => ({
      k,
      value,
      label: display(data, k, value, s),
    })),
  );
  async function save(list: BreakdownRow[], mode: BreakdownMode) {
    saving(true);
    failed(false);
    try {
      const { saveMarketing } = await import("./marketingBook");
      await saveMarketing(
        rows,
        data,
        [period, ...picked.map((p) => labels[p.k] + " · " + p.label)].join(
          " / ",
        ),
        s,
        list,
        mode,
      );
    } catch {
      failed(true);
    } finally {
      saving(false);
    }
  }
  return (
    <div className={loading ? "mk mk-loading" : "mk"} {...loadingAttributes}>
      <div className="mk-filters">
        {dimensions.map((k) => {
          const pool =
            k === "pipeline"
              ? data.pipelines
              : data.rows
                  .filter(
                    (d) =>
                      !filters.pipeline.length ||
                      filters.pipeline.includes(d.pipeline),
                  )
                  .map((d) => d[k] || "—");
          const options = [...new Set([...pool, ...filters[k]])]
            .map((value) => ({ value, label: display(data, k, value, s) }))
            .sort((a, b) => a.label.localeCompare(b.label));
          return (
            <div key={k}>
              <span>{labels[k]}</span>
              {loading ? (
                <div className="mk-pending-field">
                  <i className="sk-mark" />
                </div>
              ) : (
                <Filter
                  label={labels[k]}
                  all={s("Все", "All")}
                  values={filters[k]}
                  reset={k === "pipeline" ? standard : []}
                  change={(v) => change({ ...filters, [k]: v })}
                  options={options}
                  multipleTitle={s("Выбрано", "Selected")}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="cr-applied">
        {picked.map(({ k, value, label }) => (
          <button
            key={k + ":" + value}
            title={labels[k]}
            aria-label={
              s("Убрать", "Remove") + " · " + labels[k] + " · " + label
            }
            onClick={() =>
              change({ ...filters, [k]: filters[k].filter((v) => v !== value) })
            }
          >
            {k === "owner" || k === "pipeline" ? "" : labels[k] + " · "}
            {loading && k === "owner" ? <i className="sk-mark" /> : label}
            <X size={13} />
          </button>
        ))}
        {!isDefault && (
          <button className="mk-reset" onClick={() => change(initialFilters)}>
            <RotateCcw size={13} />
            {s("Сбросить", "Reset")}
          </button>
        )}
      </div>
      {error && (
        <p role="alert">
          {s("Не удалось сохранить Excel", "Excel export failed")}
        </p>
      )}
      {(!data.fields || !data.calendars || !data.complete) && (
        <p role="status">
          {s("Возможны пропуски в данных", "Coverage may be incomplete")} ·{" "}
          {[
            !data.fields ? s("поля CRM", "CRM fields") : "",
            !data.calendars ? s("календарь", "calendar") : "",
            !data.complete ? s("история", "history") : "",
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
      )}
      <div className="cr-strip">
        {metrics.map((k) => (
          <button
            key={k}
            disabled={loading || !counts[k]}
            onClick={() =>
              open(
                labels[k],
                rows.filter((d) => units(d, k)),
                k,
              )
            }
          >
            <MetricIcon metric={k === "held" ? "checked" : k} />
            <span>{labels[k]}</span>
            <strong>
              {loading ? (
                <i className="sk-mark" />
              ) : (
                <CountUp value={counts[k]} format={num} />
              )}
            </strong>
            <small>
              {loading ? (
                <i className="sk-mark" />
              ) : k === "design" || k === "project" ? (
                !counts[k] ? (
                  "—"
                ) : counts[k] === gaps[k] ? (
                  s("Нет суммы", "No amount")
                ) : (
                  money(amounts[k]) + (gaps[k] ? " *" : "")
                )
              ) : k === "held" && pending ? (
                s("Без статуса", "No outcome") + " · " + num(pending)
              ) : k === "booked" || k === "held" ? (
                s("Сделок", "Deals") +
                " · " +
                num(rows.filter((d) => units(d, k)).length)
              ) : k === "leads" ? (
                s("С источником", "With source") +
                " · " +
                num(rows.filter((d) => d.source && units(d, k)).length)
              ) : (
                s("С бюджетом", "With budget") +
                " · " +
                num(rows.filter((d) => d.budget && units(d, k)).length)
              )}
            </small>
          </button>
        ))}
      </div>
      <MarketingTable
        loading={loading}
        summary={summary}
        filters={filters}
        rows={rows}
        open={open}
        save={save}
        busy={busy}
      />
      <div className="mk-grid">
        <Distribution loading={loading} rows={rows} open={open} />
        <Distribution loading={loading} rows={rows} open={open} lost />
        <Checks rows={rows} open={open} loading={loading} />
      </div>
      {data.ambiguous > 0 && (
        <p>
          {s(
            "Встречи за период, которые нельзя связать с одной сделкой (до фильтров)",
            "Meetings excluded across all filters because the deal is ambiguous",
          )}{" "}
          · {num(data.ambiguous)}
        </p>
      )}
      {dialog}
    </div>
  );
}
