import { useMemo, useRef, useState, useLayoutEffect } from "react";
import {
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  ArrowUp,
  ArrowUpRight,
  Download,
  Info,
  X,
} from "lucide-react";
import Select from "../Select";
import { useSalesText } from "../sales/shared";
import { num, type Text } from "./model";
import {
  breakdown,
  groupKey,
  hasEvent,
  defaultMode,
  defaultSort,
  metrics,
  money,
  titles,
  units,
  type Deal,
  type Filters,
  type BreakdownMode,
  type BreakdownRow,
  type Open,
  type Sort,
  type SortField,
  type Summary,
} from "./marketingModel";
const modes = ["both", "source", "campaign"] as const;
const amounts = ["design", "project"] as const;
const columns = [...metrics, "designAmount", "projectAmount"] as const;
const captions = (s: Text) => ({
  leads: s("Новые", "New"),
  qualified: s("Квалификация", "Qualified"),
  booked: s("Назначено", "Booked"),
  held: s("Состоялось", "Held"),
  design: s("Дизайны", "Designs"),
  project: s("Проекты", "Projects"),
  designAmount: s("Дизайны", "Designs"),
  projectAmount: s("Проекты", "Projects"),
});

function Guide() {
  const s = useSalesText();
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        className="mk-info"
        aria-label={s("Как считаются показатели", "How metrics are calculated")}
        aria-haspopup="dialog"
        onClick={() => ref.current?.showModal()}
      >
        <Info size={17} />
      </button>
      <dialog
        className="mk-deals mk-guide"
        ref={ref}
        aria-labelledby="mk-guide-title"
        onClick={(e) => {
          if (e.target === ref.current) ref.current.close();
        }}
      >
        <div>
          <div className="cr-heading">
            <h2 id="mk-guide-title">
              {s("Как считаются показатели", "How metrics are calculated")}
            </h2>
            <button
              className="cr-btn"
              data-tooltip="off"
              aria-label={s("Закрыть", "Close")}
              onClick={() => ref.current?.close()}
            >
              <X size={16} />
            </button>
          </div>
          <dl>
            {[
              [
                s("Период", "Period"),
                s(
                  "Даты указаны по Нью-Йорку. Каждое событие попадает в свой период. Продажа сегодня может относиться к сделке прошлого месяца.",
                  "Dates follow New York time. Each event uses its own date. A sale today may belong to a deal created last month.",
                ),
              ],
              [
                s("Источник и кампания", "Source and campaign"),
                s(
                  "Источник берём из Lead Source в сделке, кампанию — из UTM Campaign. Пустые поля показываем отдельно.",
                  "Source comes from the deal’s Lead Source. Campaign comes from UTM Campaign. Missing values are listed separately.",
                ),
              ],
              [
                s("Встречи", "Meetings"),
                s(
                  "Назначенные считаем по дате записи. Состоявшиеся — по дате встречи, если отмечено посещение. Подтверждение записи не означает посещение. У сделки может быть несколько встреч.",
                  "Bookings use the date the booking was made. Held meetings use the meeting date and require attendance. Confirmation alone does not count. A deal can have several meetings.",
                ),
              ],
              [
                s("Продажи и суммы", "Sales and amounts"),
                s(
                  "Продажу учитываем по первому зафиксированному переходу на этап продажи. Суммы берём из Design Budget и Project Total Amount. Депозиты не прибавляем. Прочерк означает, что продаж не было.",
                  "Sales count on first recorded entry to the sold stage. Amounts use Design Budget and Project Total Amount, without adding deposits. A dash means no sales.",
                ),
              ],
              [
                s("Проверка карточек", "Card checks"),
                s(
                  "Проверяем текущие поля всех сделок с активностью за период. Проверки могут пересекаться.",
                  "Checks use the current fields of deals active in the period. A deal may appear in multiple checks.",
                ),
              ],
            ].map(([head, body]) => (
              <div key={head}>
                <dt>{head}</dt>
                <dd>{body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </dialog>
    </>
  );
}

export function MarketingTable({
  rows,
  summary,
  filters,
  open,
  save,
  busy,
  loading,
}: {
  rows: Deal[];
  summary: Summary;
  filters: Filters;
  open: Open;
  save: (list: BreakdownRow[], mode: BreakdownMode) => void;
  busy: boolean;
  loading: boolean;
}) {
  const s = useSalesText();
  const labels = {
    ...titles(s),
    designAmount: s("Сумма за дизайн", "Design revenue"),
    projectAmount: s("Сумма проектов", "Project revenue"),
  };
  const heads = captions(s);
  const [mode, group] = useState<BreakdownMode>(defaultMode);
  const [sort, order] = useState<Sort>(defaultSort);
  const [page, setPage] = useState(0);
  const [compact, setCompact] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = panel.current!;
    const syncLayout = () =>
      setCompact(
        getComputedStyle(node).getPropertyValue("--mk-compact").trim() === "1",
      );
    syncLayout();
    const observer = new ResizeObserver(syncLayout);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const ru = s("ru", "en") === "ru";
  const list = useMemo(
    () => breakdown(rows, mode, sort, (r, e) => (ru ? r : e)),
    [rows, mode, sort, ru],
  );
  const size = compact ? 3 : 6;
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(list.length / size) - 1),
  );
  const offset = current * size;
  const scroll = useRef<HTMLDivElement>(null);
  function turn(next: number) {
    setPage(next);
    if (compact)
      panel.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
    setPage(0);
    setShowAll(false);
  }, [mode, sort, loading, compact, filters]);
  const nameLabel =
    mode === "both"
      ? s("Источник и кампания", "Source and campaign")
      : labels[mode];
  function header(key: SortField) {
    const selected = sort.field === key;
    const name = key === "name";
    const desc = selected ? !sort.descending : !name;
    const Icon = selected && !sort.descending ? ArrowUp : ArrowDown;
    return (
      <th
        key={key}
        scope="col"
        rowSpan={name ? 2 : 1}
        aria-sort={
          selected ? (sort.descending ? "descending" : "ascending") : undefined
        }
      >
        <button
          disabled={loading}
          className="mk-order"
          aria-label={
            (name ? nameLabel : labels[key]) +
            ", " +
            (desc
              ? s("по убыванию", "sort descending")
              : s("по возрастанию", "sort ascending"))
          }
          onClick={() => order({ field: key, descending: desc })}
        >
          {name ? nameLabel : heads[key]}
          <Icon size={13} aria-hidden />
        </button>
      </th>
    );
  }
  function cells(values: Summary, scope: string[], key?: string) {
    const { counts, amounts: revenue, gaps } = values;
    return (
      <>
        {metrics.map((k) => (
          <td key={k} data-label={labels[k]} data-empty={!counts[k]}>
            {counts[k] ? (
              <button
                aria-label={[...scope, labels[k], num(counts[k])].join(", ")}
                onClick={(e) =>
                  open({
                    opener: e.currentTarget,
                    title: labels[k],
                    scope: key ? scope : undefined,
                    metric: k,
                    matches: (d) =>
                      !!units(d, k) && (!key || groupKey(d, mode) === key),
                  })
                }
              >
                {num(counts[k])}
              </button>
            ) : (
              0
            )}
          </td>
        ))}
        {amounts.map((k) => (
          <td
            key={k + "Amount"}
            data-label={
              labels[(k + "Amount") as "designAmount" | "projectAmount"]
            }
            data-empty={!counts[k]}
          >
            {!counts[k] ? (
              "—"
            ) : counts[k] === gaps[k] ? (
              <span className="mk-unspecified">
                {s("Нет суммы", "Missing")}
              </span>
            ) : (
              <>
                {money(revenue[k])}
                {gaps[k] > 0 && <sup>*</sup>}
              </>
            )}
          </td>
        ))}
      </>
    );
  }
  const total = s("Всего", "Total");
  const show = list.length > 0 || loading;
  return (
    <section className="cr-panel mk-table" ref={panel}>
      <div className="cr-heading">
        <div className="mk-name">
          <h2 id="mk-title">
            {s("Источники и кампании", "Sources and campaigns")}
          </h2>
          <Guide />
        </div>
        <div
          role="group"
          aria-label={s("Группировка", "Group by")}
          className="mk-switch"
          data-by={mode}
        >
          {modes.map((k) => (
            <button key={k} aria-pressed={mode === k} onClick={() => group(k)}>
              {k === "both"
                ? s("Вместе", "Both")
                : k === "source"
                  ? s("Источники", "Sources")
                  : s("Кампании", "Campaigns")}
            </button>
          ))}
        </div>
        <button
          className="cr-btn mk-download"
          disabled={loading || busy || !rows.length}
          onClick={() => save(list, mode)}
          aria-busy={busy}
        >
          <Download size={15} />
          Excel
        </button>
      </div>
      {show && (
        <div className="mk-mobile-sort">
          <Select
            aria-label={s("Сортировка", "Sort by")}
            disabled={loading}
            value={sort.field}
            onChange={(e) =>
              order({
                field: e.target.value as SortField,
                descending: e.target.value !== "name",
              })
            }
          >
            <option value="name">{nameLabel}</option>
            {columns.map((c) => (
              <option value={c} key={c}>
                {labels[c]}
              </option>
            ))}
          </Select>
          <button
            className="cr-btn"
            disabled={loading}
            aria-label={
              sort.descending
                ? s("По возрастанию", "Sort ascending")
                : s("По убыванию", "Sort descending")
            }
            onClick={() => order({ ...sort, descending: !sort.descending })}
          >
            {sort.descending ? <ArrowDown size={17} /> : <ArrowUp size={17} />}
          </button>
        </div>
      )}
      {show ? (
        <div
          className="mk-scroll"
          ref={scroll}
          role="region"
          aria-labelledby="mk-title"
          tabIndex={loading ? -1 : 0}
        >
          <table aria-labelledby="mk-title">
            <thead>
              <tr>
                {header("name")}
                {[
                  s("Сделки", "Deals"),
                  s("Встречи", "Meetings"),
                  s("Продажи", "Sales"),
                  s("Суммы продаж, $", "Sales amounts, $"),
                ].map((title) => (
                  <th scope="colgroup" key={title} colSpan={2}>
                    {title}
                  </th>
                ))}
              </tr>
              <tr>{columns.map(header)}</tr>
            </thead>
            {loading ? (
              <tbody className="mk-placeholder" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <tr key={i}>
                    <th>
                      <i className="sk-mark" />
                      {i > 0 && mode === "both" && <i className="sk-mark" />}
                    </th>
                    {columns.map((k) => (
                      <td key={k} data-label={labels[k]}>
                        <i className="sk-mark" />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ) : (
              <tbody key={mode + current} className="mk-results">
                <tr className="mk-total">
                  <th scope="row">{total}</th>
                  {cells(summary, [total])}
                </tr>
                {list
                  .slice(
                    showAll ? 0 : offset,
                    showAll ? undefined : offset + size,
                  )
                  .map(({ key, name, sub, summary }) => {
                    const scope = sub ? [name, sub] : [name];
                    return (
                      <tr key={key}>
                        <th scope="row">
                          <button
                            className="mk-source"
                            onClick={(e) =>
                              open({
                                opener: e.currentTarget,
                                title: s("Сделки", "Deals"),
                                scope,
                                matches: (d) =>
                                  hasEvent(d) && groupKey(d, mode) === key,
                              })
                            }
                          >
                            <span>
                              {name}
                              {sub && <small>{sub}</small>}
                            </span>
                            <ArrowUpRight size={15} aria-hidden />
                          </button>
                        </th>
                        {cells(summary, scope, key)}
                      </tr>
                    );
                  })}
              </tbody>
            )}
          </table>
        </div>
      ) : (
        <div className="cr-empty">
          {s(
            "За этот период нет событий по выбранным фильтрам",
            "No matching events for these dates and filters",
          )}
        </div>
      )}
      {list.length > size && (
        <div className="mk-pager">
          <button
            className="mk-expand"
            aria-expanded={showAll}
            onClick={() => {
              if (showAll) turn(0);
              setShowAll(!showAll);
            }}
          >
            {showAll
              ? s("Свернуть", "Collapse")
              : s("Показать все", "Show all")}
          </button>
          {!showAll && (
            <>
              <span aria-live="polite">
                {offset + 1}–{Math.min(offset + size, list.length)}{" "}
                {s("из", "of")} {list.length}
              </span>
              <button
                className="cr-btn"
                disabled={!current}
                aria-label={s("Предыдущая страница", "Previous page")}
                onClick={() => turn(current - 1)}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                className="cr-btn"
                disabled={offset + size >= list.length}
                aria-label={s("Следующая страница", "Next page")}
                onClick={() => turn(current + 1)}
              >
                <ChevronRight size={16} />
              </button>
            </>
          )}
        </div>
      )}
      {!loading && (summary.gaps.design > 0 || summary.gaps.project > 0) && (
        <p className="mk-note">
          {(summary.counts.design > summary.gaps.design &&
            summary.gaps.design > 0) ||
          (summary.counts.project > summary.gaps.project &&
            summary.gaps.project > 0)
            ? "* "
            : ""}
          {s("Без указанной суммы", "Missing amounts")}
          {" — "}
          {s("дизайны", "designs")} {summary.gaps.design},{" "}
          {s("проекты", "projects")} {summary.gaps.project}
        </p>
      )}
    </section>
  );
}
