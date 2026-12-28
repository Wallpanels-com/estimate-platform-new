import { useState, useRef, useLayoutEffect, useMemo } from "react";
import { ArrowUpRight, Download, X, RotateCcw } from "lucide-react";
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
  hasEvent,
  budgetLabel,
  lostLabel,
  initialFilters,
  type Filters,
  type MarketingData,
  type Deal,
} from "./marketingModel";
import "./marketing.css";

type Selection = { title: string; items: Deal[] };
type Open = (title: string, items: Deal[]) => void;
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
          <h2 id="mk-detail">
            {selection.title} · {num(items.length)}
          </h2>
          <button
            className="cr-btn"
            onClick={close}
            aria-label={s("Закрыть", "Close")}
          >
            <X size={17} />
          </button>
        </div>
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
                    d.source || "—",
                    d.campaign,
                    d.budget,
                    d.events.includes("lost") && lostLabel(d, s),
                    d.events.includes("design") &&
                      d.design &&
                      "Design " + money(d.design),
                    d.events.includes("project") &&
                      d.project &&
                      "Project " + money(d.project),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {d.pending.map((at, i) => (
                  <span key={i}>
                    {s("Без статуса", "Missing outcome")} · {date(at, s)}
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

function Checks({ rows, open }: { rows: Deal[]; open: Open }) {
  const s = useSalesText();
  return (
    <section className="cr-panel mk-checks">
      <h2>{s("Проверка карточек", "Card checks")}</h2>
      <p>
        {s(
          "Текущие поля сделок с активностью за период. Одна сделка может попасть в несколько строк.",
          "Current fields on deals active in the period. Checks may overlap.",
        )}
      </p>
      {Object.entries(checkTitles(s)).map(([key, label]) => {
        const items = rows.filter((d) => d.missing.includes(key));
        return (
          <button
            key={key}
            disabled={!items.length}
            onClick={() => open(label, items)}
          >
            <span>{label}</span>
            <b>{num(items.length)}</b>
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
}: {
  rows: Deal[];
  open: Open;
  lost?: boolean;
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
        · {num(part.length)}
      </p>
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
      {!list.length && (
        <p className="cr-empty">
          {s("За период нет сделок", "No deals in this period")}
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

function Breakdown({
  rows,
  open,
  save,
  busy,
}: {
  rows: Deal[];
  open: Open;
  save: () => void;
  busy: boolean;
}) {
  const s = useSalesText(),
    labels = titles(s);
  const [by, group] = useState<"source" | "campaign" | "both">("both");
  const [limit, more] = useState(12);
  const list = groups(rows.filter(hasEvent), (d) =>
    JSON.stringify([
      by === "campaign" ? null : d.source,
      by === "source" ? null : d.campaign,
    ]),
  );
  const total = totals(rows);
  const unknown = s("Не указано", "Not set");
  function cells(items: Deal[], name: string) {
    const { counts, amounts, gaps } = totals(items);
    return (
      <>
        {metrics.map((k) => (
          <td key={k} data-label={labels[k]}>
            {counts[k] ? (
              <button
                onClick={() =>
                  open(
                    name + " · " + labels[k],
                    items.filter((d) => units(d, k)),
                  )
                }
              >
                {num(counts[k])}
              </button>
            ) : (
              0
            )}
          </td>
        ))}
        {(["design", "project"] as const).map((k) => (
          <td
            key={k}
            data-label={
              k === "design" ? "Design Budget" : "Project Total Amount"
            }
          >
            {counts[k] > gaps[k] ? money(amounts[k]) : "—"}
            {gaps[k] > 0 && <sup>*</sup>}
          </td>
        ))}
      </>
    );
  }
  return (
    <section className="cr-panel mk-table">
      <div className="cr-heading">
        <h2>{s("Источники и кампании", "Sources and campaigns")}</h2>
        <div className="mk-switch">
          {(["both", "source", "campaign"] as const).map((k) => (
            <button
              key={k}
              aria-pressed={by === k}
              onClick={() => {
                group(k);
                more(12);
              }}
            >
              {k === "both"
                ? s("Вместе", "Both")
                : k === "source"
                  ? s("Источники", "Sources")
                  : s("Кампании", "Campaigns")}
            </button>
          ))}
        </div>
        <button
          className="cr-btn"
          disabled={busy || !rows.length}
          onClick={save}
        >
          <Download size={15} />
          Excel
        </button>
      </div>
      <p>
        {s(
          "Период по Нью-Йорку. Назначенные встречи считаются по дате записи, состоявшиеся — по дате встречи со статусом посещения.",
          "Each event uses its own New York date. Bookings use the creation date, attendance uses the meeting date.",
        )}
      </p>
      {!list.length ? (
        <div className="cr-empty">
          {s(
            "Нет событий по выбранным фильтрам",
            "No events match your filters",
          )}
        </div>
      ) : (
        <>
          <div className="mk-scroll" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>
                    {by === "both" ? "Lead Source / UTM Campaign" : labels[by]}
                  </th>
                  {metrics.map((k) => (
                    <th key={k}>{labels[k]}</th>
                  ))}
                  <th>Design Budget</th>
                  <th>Project Total Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th>{s("Всего", "Total")}</th>
                  {cells(rows, s("Все", "All"))}
                </tr>
                {list.slice(0, limit).map(({ label, items }) => {
                  const [source, campaign] = JSON.parse(label);
                  const title = [
                    by !== "campaign" && (source || unknown),
                    by !== "source" && (campaign || unknown),
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <tr key={label}>
                      <th>
                        <button onClick={() => open(title, items)}>
                          {by === "campaign"
                            ? campaign || unknown
                            : source || unknown}
                          {by === "both" && (
                            <small>{campaign || unknown}</small>
                          )}
                        </button>
                      </th>
                      {cells(items, title)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {list.length > limit && (
            <button className="cr-btn" onClick={() => more(limit + 25)}>
              {s("Показать ещё", "Show more") + " · " + (list.length - limit)}
            </button>
          )}
          {(total.gaps.design > 0 || total.gaps.project > 0) && (
            <p>
              *{" "}
              {s(
                "Учтены только известные суммы. Без суммы",
                "Only recorded amounts are included. Missing amounts",
              )}{" "}
              · {s("дизайны", "designs")} {total.gaps.design} ·{" "}
              {s("проекты", "projects")} {total.gaps.project}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function Marketing({
  data,
  filters,
  change,
  period,
}: {
  data: MarketingData;
  filters: Filters;
  change?: (v: Filters) => void;
  period: string;
}) {
  const s = useSalesText(),
    labels = titles(s);
  const [selection, set] = useState<Selection | null>(null);
  const [busy, saving] = useState(false),
    [error, failed] = useState(false);
  const rows = useMemo(() => filterRows(data.rows, filters), [data, filters]);
  const { counts, amounts, gaps } = totals(rows);
  const open: Open = (title, items) => set({ title, items });
  const dialog = selection && (
    <Deals data={data} selection={selection} close={() => set(null)} />
  );
  if (!change)
    return (
      <div className="mk">
        <Checks rows={rows} open={open} />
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
  async function save() {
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
      );
    } catch {
      failed(true);
    } finally {
      saving(false);
    }
  }
  return (
    <div className="mk">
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
              <Filter
                label={labels[k]}
                all={s("Все", "All")}
                values={filters[k]}
                reset={k === "pipeline" ? standard : []}
                change={(v) => change({ ...filters, [k]: v })}
                options={options}
              />
            </div>
          );
        })}
      </div>
      <div className="cr-applied">
        {picked.map(({ k, value, label }) => (
          <button
            key={k + ":" + value}
            title={labels[k]}
            onClick={() =>
              change({ ...filters, [k]: filters[k].filter((v) => v !== value) })
            }
          >
            {k === "owner" || k === "pipeline" ? "" : labels[k] + " · "}
            {label}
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
            onClick={() =>
              open(
                labels[k],
                rows.filter((d) => units(d, k)),
              )
            }
          >
            <MetricIcon metric={k === "held" ? "checked" : k} />
            <span>{labels[k]}</span>
            <strong>
              <CountUp value={counts[k]} format={num} />
            </strong>
            {(k === "design" || k === "project") && (
              <small>
                {counts[k] > gaps[k] ? money(amounts[k]) : "—"}
                {gaps[k] > 0 ? " *" : ""}
              </small>
            )}
          </button>
        ))}
      </div>
      <Breakdown rows={rows} open={open} save={save} busy={busy} />
      <div className="mk-grid">
        <Distribution rows={rows} open={open} />
        <Distribution rows={rows} open={open} lost />
        <Checks rows={rows} open={open} />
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
