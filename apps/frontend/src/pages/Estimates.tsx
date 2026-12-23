import { managersQuery, registerQuery } from "../lib/estimateQueries";
import CountUp from "../components/CountUp";
import { useStudio } from "../components/studioContext";
import StableLabel from "../components/StableLabel";
import {
  FilesIcon,
  NotePencilIcon,
  SealCheckIcon,
} from "@phosphor-icons/react";
import { BookOpen } from "lucide-react";
import { UsersRound } from "../components/StudioIcons";
import { PopupDetails } from "../components/Popup";
import { estimateHeading, estimateSubtitle } from "../lib/estimateHeading";
import { zoneTotalLabel } from "../components/ZonePrices";
import { useAuth } from "../lib/auth";
import { canAccess } from "../lib/access";
import Select from "../components/Select";
import { useI18n } from "../lib/i18n";
import { useEffect, useDeferredValue, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Search,
  Copy,
  Trash2,
  RotateCcw,
  ArrowUpRight,
  WandSparkles,
  SlidersHorizontal,
} from "lucide-react";
import {
  request,
  post,
  remove,
  money,
  dateLabel,
  errorMessage,
} from "../lib/api";
import type { Estimate, EstimateSummary } from "../lib/types";
import {
  ModalPresence,
  Button,
  Field,
  Confirm,
  EmptyState,
  ErrorNotice,
  PageHeader,
  useNotice,
} from "../components/ui";
import EstimateForm from "../components/EstimateForm";
import NewEstimateButton, {
  type NewEstimateType,
} from "../components/NewEstimateButton";
const displayTotal = (e: EstimateSummary) =>
  e.zone_price_presentation?.complete
    ? e.zone_price_presentation.lower
    : e.final_total;
export default function Estimates({ trash = false }: { trash?: boolean }) {
  const { t, n, language } = useI18n();

  const { user } = useAuth();
  const preview = !!user?.workspace_preview_enabled;
  const navigate = useNavigate();
  const client = useQueryClient();
  const notify = useNotice();
  const [params, setParams] = useSearchParams();
  const search = params.get("q") || "";
  const studio = useStudio();
  const type = !studio
    ? params.get("type") || "all"
    : !trash && ["pre", "final"].includes(params.get("type") || "")
      ? params.get("type")!
      : "all";
  const viewer = user?.estimate_mode === "view";
  const showManagers = studio && !trash;
  const managers = useQuery({
    ...managersQuery(user?.id),
    enabled: showManagers,
  });
  const photos = useQuery({
    queryKey: [
      "estimate-managers",
      user?.id,
      "photos",
      managers.data?.map((m) => m.id),
    ],
    queryFn: ({ signal }) =>
      request<Record<string, string>>("/estimates/managers/photos", { signal }),
    enabled: showManagers && !!managers.data?.length,
    staleTime: 600000,
    retry: false,
  });
  const selected = params.get("author") || "";
  const authorKey =
    studio &&
    (!showManagers ||
      (managers.data && !managers.data.some((m) => m.name === selected)))
      ? ""
      : selected;
  useEffect(() => {
    if (selected && !authorKey) {
      const next = new URLSearchParams(params);
      next.delete("author");
      next.delete("page");
      setParams(next, { replace: true });
    }
  }, [selected, authorKey, params, setParams]);
  const allManagers = language === "ru" ? "Все менеджеры" : "All managers";
  const searchTerm = useDeferredValue(search.trim().toLowerCase());
  const [create, setCreate] = useState<NewEstimateType | null>(null);
  const [deleting, setDeleting] = useState<EstimateSummary | null>(null);
  const data = useQuery(registerQuery(trash));
  const matches = useMemo(() => {
    const from = params.get("from") || "";
    const to = params.get("to") || "";
    const minimum = params.get("min");
    const maximum = params.get("max");
    const sort = params.get("sort") || "updated_desc";
    const result = (data.data || []).filter(
      (e) =>
        [e.title, e.client_name, e.created_by].some((v) =>
          v?.toLowerCase().includes(searchTerm),
        ) &&
        (!from || e.updated_at.slice(0, 10) >= from) &&
        (!to || e.updated_at.slice(0, 10) <= to) &&
        (!minimum || Number(displayTotal(e)) >= Number(minimum)) &&
        (!maximum || Number(displayTotal(e)) <= Number(maximum)),
    );
    return result.sort((a, b) =>
      sort === "total_asc"
        ? Number(displayTotal(a)) - Number(displayTotal(b))
        : sort === "total_desc"
          ? Number(displayTotal(b)) - Number(displayTotal(a))
          : sort === "title"
            ? (a.title || "").localeCompare(b.title || "")
            : sort === "updated_asc"
              ? a.updated_at.localeCompare(b.updated_at)
              : b.updated_at.localeCompare(a.updated_at),
    );
  }, [data.data, searchTerm, params]);
  // In Studio the avatar, count and Author column all refer to the creator.
  // The original interface retains its existing participant filter.
  const scoped = authorKey
    ? matches.filter(
        (e) =>
          e.created_by === authorKey || (!studio && e.updated_by === authorKey),
      )
    : matches;
  const rows = type === "all" ? scoped : scoped.filter((e) => e.type === type);
  const pageSize = 50;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.max(
    1,
    Math.min(pageCount, Math.floor(Number(params.get("page")) || 1)),
  );
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
  const filtered =
    type !== "all" ||
    ["q", "author", "from", "to", "min", "max"].some(
      (key) => !!params.get(key),
    );
  const authors = useMemo(() => {
    const names = new Set<string>();
    for (const e of data.data ?? []) {
      if (e.created_by) names.add(e.created_by);
      if (!studio && e.updated_by) names.add(e.updated_by);
    }
    return [...names];
  }, [data.data, studio]);
  const authorCounts = new Map<string, number>();
  if (studio && !trash) {
    for (const e of matches) {
      if (e.created_by && (type === "all" || type === e.type)) {
        authorCounts.set(
          e.created_by,
          (authorCounts.get(e.created_by) ?? 0) + 1,
        );
      }
    }
  }
  function filter(key: string, value: string) {
    setParams(
      (p) => {
        value ? p.set(key, value) : p.delete(key);
        if (key !== "page") p.delete("page");
        return p;
      },
      { replace: true },
    );
  }
  const action = useMutation({
    mutationFn: async ({
      id,
      operation,
    }: {
      id: string;
      operation: "delete" | "duplicate" | "restore" | "permanent";
    }) => {
      if (operation === "delete") return remove(`/estimates/${id}`);
      if (operation === "permanent")
        return remove(`/estimates/${id}/permanent`);
      const copy = await post<Estimate>(`/estimates/${id}/${operation}`);
      if (operation === "duplicate") navigate(`/estimates/${copy.id}`);
    },
    onSuccess: (_, v) => {
      client.invalidateQueries({ queryKey: ["estimates"] });
      setDeleting(null);
      notify(
        v.operation === "delete"
          ? "Estimate moved to Trash"
          : v.operation === "restore"
            ? "Estimate restored"
            : v.operation === "permanent"
              ? "Estimate permanently deleted"
              : "Estimate duplicated",
      );
    },
    onError: (e) => notify(errorMessage(e), true),
  });
  return (
    <>
      <PageHeader
        title={trash ? t("Trash") : t("Estimates")}
        description={
          trash
            ? t("Deleted estimates remain available for restoration.")
            : undefined
        }
        actions={
          !trash ? (
            <>
              {studio ? (
                <>
                  {" "}
                  {canAccess(user, "trash") && (
                    <Link
                      className="button secondary studio-bin"
                      to="/trash"
                      aria-label={t("Trash")}
                      data-tooltip={t("Trash")}
                    >
                      <Trash2 size={18} aria-hidden />
                    </Link>
                  )}
                  {canAccess(user, "price_book") && (
                    <Link
                      className="button secondary studio-prices"
                      to="/price-book"
                    >
                      <BookOpen size={17} aria-hidden />
                      <StableLabel text="Price book" />
                    </Link>
                  )}
                </>
              ) : (
                <>
                  {" "}
                  {canAccess(user, "quick_estimate") ? (
                    <Link className="button secondary" to="/quick-estimate">
                      <WandSparkles size={16} />
                      {t("Quick estimate")}
                    </Link>
                  ) : null}
                </>
              )}
              {!viewer && <NewEstimateButton onSelect={setCreate} />}
            </>
          ) : studio ? (
            <Link className="button secondary" to="/">
              {t("All estimates")}
            </Link>
          ) : undefined
        }
      />
      {studio ? (
        <>
          {" "}
          {!trash && (data.data || data.isLoading) && (
            <div className="estimate-pulse">
              {["all", "pre", "final"].map((v, i) => (
                <button
                  type="button"
                  key={v}
                  aria-pressed={type === v}
                  onClick={() => filter("type", v === "all" ? "" : v)}
                >
                  {[FilesIcon, NotePencilIcon, SealCheckIcon].map((Icon, j) =>
                    i === j ? (
                      <Icon key={j} size={32} weight="duotone" />
                    ) : null,
                  )}
                  <span>
                    {t(["All estimates", "Pre-estimate", "Final"][i])}
                  </span>
                  <strong>
                    {data.isLoading ? (
                      <i className="sk-mark sk-counter" aria-hidden="true" />
                    ) : (
                      <CountUp
                        value={scoped.filter((e) => !i || e.type === v).length}
                      />
                    )}
                  </strong>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <></>
      )}
      <section
        className={`estimate-register ${trash ? "trash-register" : ""}`}
        aria-label={trash ? t("Deleted estimates") : t("Estimate register")}
      >
        <div className="register-toolbar">
          {studio ? (
            <>
              {" "}
              {showManagers && managers.isLoading && (
                <div className="register-people sk-people" aria-hidden="true">
                  <button disabled className="people-reset" type="button">
                    <UsersRound size={16} />
                    <span>
                      {language === "ru" ? "Все" : "All"}
                      <span className="people-long">
                        {language === "ru" ? " менеджеры" : " managers"}
                      </span>
                    </span>
                  </button>
                  {Array.from({ length: 6 }, (_, i) => (
                    <button
                      key={i}
                      type="button"
                      disabled
                      className="person-filter"
                    >
                      <span className="sk-mark sk-avatar" />
                    </button>
                  ))}
                </div>
              )}
              {showManagers && !!managers.data?.length && (
                <div
                  className={
                    managers.data.length > 8
                      ? "register-people many-managers"
                      : "register-people"
                  }
                  role="group"
                  aria-label={t("Filter by author")}
                >
                  <button
                    className="people-reset"
                    type="button"
                    aria-pressed={!authorKey}
                    aria-label={allManagers}
                    onClick={() => filter("author", "")}
                  >
                    <UsersRound size={16} aria-hidden />
                    <span>
                      {language === "ru" ? "Все" : "All"}
                      <span className="people-long">
                        {language === "ru" ? " менеджеры" : " managers"}
                      </span>
                    </span>
                  </button>
                  {managers.data.map(({ name: author, id }) => (
                    <button
                      className="person-filter"
                      data-tooltip={author}
                      key={id}
                      type="button"
                      aria-label={author}
                      aria-pressed={authorKey === author}
                      onClick={() =>
                        filter("author", authorKey === author ? "" : author)
                      }
                    >
                      {photos.data?.[id]?.startsWith(
                        "data:image/jpeg;base64,",
                      ) ? (
                        <img src={photos.data[id]} alt="" />
                      ) : (
                        <b>
                          {author
                            .trim()
                            .split(/\s+/)
                            .slice(0, 2)
                            .map((v) => v[0])
                            .join("")}
                        </b>
                      )}
                      {!data.isLoading && (
                        <small>{authorCounts.get(author) ?? 0}</small>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              {" "}
              <div className="segments" aria-label={t("Filter estimate type")}>
                {[
                  ["all", t("All estimates")],
                  ["pre", t("Pre-estimate")],
                  ["final", t("Final")],
                  ["quick", t("Quick")],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    aria-pressed={type === value}
                    onClick={() => filter("type", value === "all" ? "" : value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
          <label className="search-field">
            <Search size={17} aria-hidden="true" />
            <input
              aria-label={t("Search estimates")}
              placeholder={
                studio
                  ? language === "ru"
                    ? "Поиск смет"
                    : "Find estimates"
                  : t("Search client or estimate…")
              }
              value={search}
              onChange={(e) => filter("q", e.target.value)}
              autoComplete="off"
            />
          </label>
          {!studio && (
            <PopupDetails className="register-filters">
              <summary>
                <SlidersHorizontal size={16} />
                {t("Filters")}
              </summary>
              <div className="filter-fields">
                <Field label={t("Author")}>
                  <Select
                    aria-label={t("Filter by author")}
                    value={params.get("author") || ""}
                    onChange={(e) => filter("author", e.target.value)}
                  >
                    <option value="">{t("All authors")}</option>
                    {authors.map((author) => (
                      <option key={author} value={author}>
                        {author}
                      </option>
                    ))}
                  </Select>
                </Field>
                <label>
                  {t("Updated from")}
                  <input
                    aria-label={t("Updated from")}
                    type="date"
                    value={params.get("from") || ""}
                    onChange={(e) => filter("from", e.target.value)}
                  />
                </label>
                <label>
                  {t("Updated to")}
                  <input
                    aria-label={t("Updated to")}
                    type="date"
                    value={params.get("to") || ""}
                    onChange={(e) => filter("to", e.target.value)}
                  />
                </label>
                <label>
                  {t("Minimum total ($)")}
                  <input
                    aria-label={t("Minimum total")}
                    type="number"
                    min="0"
                    value={params.get("min") || ""}
                    onChange={(e) => filter("min", e.target.value)}
                  />
                </label>
                <label>
                  {t("Maximum total ($)")}
                  <input
                    aria-label={t("Maximum total")}
                    type="number"
                    min="0"
                    value={params.get("max") || ""}
                    onChange={(e) => filter("max", e.target.value)}
                  />
                </label>
                <Field label={t("Sort by")}>
                  <Select
                    aria-label={t("Sort estimates")}
                    value={params.get("sort") || "updated_desc"}
                    onChange={(e) => filter("sort", e.target.value)}
                  >
                    <option value="updated_desc">
                      {t("Recently updated")}
                    </option>
                    <option value="updated_asc">{t("Oldest update")}</option>
                    <option value="total_desc">{t("Highest total")}</option>
                    <option value="total_asc">{t("Lowest total")}</option>
                    <option value="title">{t("Title")}</option>
                  </Select>
                </Field>
                <Button
                  variant="ghost"
                  onClick={() => setParams(new URLSearchParams())}
                >
                  {t("Clear filters")}
                </Button>
              </div>
            </PopupDetails>
          )}
        </div>
        {showManagers && managers.isError && (
          <ErrorNotice retry={() => void managers.refetch()}>
            {errorMessage(managers.error)}
          </ErrorNotice>
        )}
        {studio ? (
          <>
            {filtered && (
              <div className="active-estimate-filters">
                <span aria-live="polite">
                  {authorKey && <strong>{authorKey}</strong>}{" "}
                  {data.isLoading ? (
                    <i className="sk-mark sk-total" />
                  ) : (
                    n(rows.length, "estimates")
                  )}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setParams(new URLSearchParams(), { replace: true })
                  }
                >
                  {language === "ru" ? "Сбросить выбор" : "Reset selection"}
                </button>
              </div>
            )}
          </>
        ) : (
          <></>
        )}
        {data.error && data.data ? (
          <ErrorNotice retry={() => data.refetch()}>
            {t("Unable to refresh. Showing the last loaded version.")}
          </ErrorNotice>
        ) : null}
        {data.error && !data.data ? (
          <ErrorNotice retry={() => data.refetch()}>
            {errorMessage(data.error)}
          </ErrorNotice>
        ) : !data.isLoading && !rows.length ? (
          <EmptyState
            title={
              filtered
                ? t("No matching estimates")
                : trash
                  ? t("Trash is empty")
                  : t("Start with your next project")
            }
            action={
              filtered && !studio ? (
                <Button onClick={() => setParams(new URLSearchParams())}>
                  {t("Clear filters")}
                </Button>
              ) : !viewer && !trash && !filtered ? (
                <NewEstimateButton onSelect={setCreate} />
              ) : undefined
            }
          >
            {filtered
              ? t("Try another client name or clear the filters.")
              : trash
                ? t("Deleted estimates will appear here.")
                : viewer
                  ? null
                  : t(
                      "Create an estimate, define your zones, and build the scope.",
                    )}
          </EmptyState>
        ) : (
          <div className="register-table">
            <div className="register-table-head">
              <span>{t("Project / client")}</span>
              {studio ? (
                <>
                  {" "}
                  <span className="studio-author">
                    {language === "ru" ? "Автор" : "Author"}
                  </span>
                  <span>{t("Type")}</span>
                </>
              ) : (
                <>
                  {" "}
                  <span>{t("Type")}</span>
                </>
              )}
              <span>{t("Updated")}</span>
              <span className="numeric">
                {t(preview ? "Amount" : "Base total")}
              </span>
              <span>{!viewer && t("Actions")}</span>
            </div>
            {data.isLoading && (
              <div
                className="sk-estimates"
                role="status"
                aria-label={t("Loading…")}
              >
                {Array.from({ length: 7 }, (_, i) => (
                  <div key={i} className="estimate-row" aria-hidden="true">
                    <div className="estimate-name">
                      <span className="sk-mark" />
                      <span className="sk-mark" />
                    </div>
                    {studio && (
                      <div className="studio-author">
                        <span className="sk-mark" />
                      </div>
                    )}
                    <span className="badge sk-mark sk-badge" />
                    <div className="estimate-date">
                      <span className="sk-mark" />
                    </div>
                    <strong className="numeric register-amount">
                      <span className="sk-mark" />
                    </strong>
                    <div className="row-actions">
                      {!viewer && (
                        <>
                          <span className="sk-mark" />
                          <span className="sk-mark" />
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {pageRows.map((e) => (
              <article className="estimate-row" key={e.id}>
                <div className="estimate-name">
                  {studio ? (
                    <>
                      {" "}
                      {trash ? (
                        <strong className="trash-name">
                          {estimateHeading(e.title) || t("Untitled estimate")}
                        </strong>
                      ) : (
                        <Link to={`/estimates/${e.id}`}>
                          {estimateHeading(e.title) || t("Untitled estimate")}
                          <ArrowUpRight size={16} aria-hidden="true" />
                        </Link>
                      )}
                    </>
                  ) : (
                    <>
                      {" "}
                      <Link
                        to={`/estimates/${e.id}`}
                        title={e.title || undefined}
                      >
                        {(preview ? estimateHeading(e.title) : e.title) ||
                          t("Untitled estimate")}
                        <ArrowUpRight size={16} aria-hidden="true" />
                      </Link>
                    </>
                  )}
                  <span>
                    {preview
                      ? estimateSubtitle(
                          estimateHeading(e.title),
                          e.client_name,
                        )
                      : e.client_name || t("No client")}
                    {e.created_by ? (
                      <span className="creator">
                        {!preview ||
                        estimateSubtitle(
                          estimateHeading(e.title),
                          e.client_name,
                        )
                          ? " · "
                          : ""}
                        {e.created_by}
                      </span>
                    ) : null}
                  </span>
                </div>
                {studio ? (
                  <>
                    {" "}
                    <span className="studio-author">{e.created_by || "—"}</span>
                  </>
                ) : (
                  <></>
                )}
                <span className={`badge ${e.type}`}>
                  {e.type === "pre"
                    ? t("Pre-estimate")
                    : e.type === "final"
                      ? t("Final")
                      : t("Quick")}
                </span>
                <div className="estimate-date">
                  {studio ? (
                    <>
                      {" "}
                      <time dateTime={e.updated_at}>
                        {language === "ru"
                          ? new Date(e.updated_at).toLocaleDateString("ru-RU", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })
                          : dateLabel(e.updated_at)}
                      </time>
                      {e.status && e.status !== "draft" && (
                        <small>{t(e.status)}</small>
                      )}
                    </>
                  ) : (
                    <>
                      {" "}
                      <time dateTime={e.updated_at}>
                        {dateLabel(e.updated_at)}
                      </time>
                      <small>{t(e.status)}</small>
                    </>
                  )}
                </div>
                <strong className="numeric register-amount">
                  {e.zone_price_presentation
                    ? e.zone_price_presentation.complete
                      ? zoneTotalLabel(e.zone_price_presentation)
                      : t("Total pending")
                    : money(e.final_total)}
                </strong>
                <div className="row-actions">
                  {viewer ? null : trash ? (
                    <>
                      <Button
                        variant="ghost"
                        onClick={() =>
                          action.mutate({ id: e.id, operation: "restore" })
                        }
                        disabled={action.isPending}
                      >
                        <RotateCcw size={16} />
                        {t("Restore")}
                      </Button>
                      <Button
                        variant="ghost"
                        aria-label={t(
                          "Permanently delete {0}",
                          e.title || t("estimate"),
                        )}
                        title={t("Permanently delete")}
                        onClick={() => setDeleting(e)}
                      >
                        <Trash2 size={16} />
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="ghost"
                        aria-label={t(
                          "Duplicate {0}",
                          e.title || t("estimate"),
                        )}
                        title={t("Duplicate estimate")}
                        onClick={() =>
                          action.mutate({ id: e.id, operation: "duplicate" })
                        }
                        disabled={action.isPending}
                      >
                        <Copy size={16} />
                      </Button>
                      <Button
                        variant="ghost"
                        aria-label={t("Delete {0}", e.title || t("estimate"))}
                        title={t("Move to Trash")}
                        onClick={() => setDeleting(e)}
                      >
                        <Trash2 size={16} />
                      </Button>
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
        <footer className="register-footer">
          <span>{data.isLoading ? null : n(rows.length, "estimates")}</span>
          {pageCount > 1 ? (
            <nav
              className="register-pagination"
              aria-label={t("Estimate pages")}
            >
              <Button
                disabled={page === 1}
                onClick={() => filter("page", String(page - 1))}
              >
                {t("Previous page")}
              </Button>
              <span>{t("Page {0} of {1}", page, pageCount)}</span>
              <Button
                disabled={page === pageCount}
                onClick={() => filter("page", String(page + 1))}
              >
                {t("Next page")}
              </Button>
            </nav>
          ) : null}
          <span>
            {t(
              preview
                ? "Amounts in USD"
                : "Amounts in USD · Base totals before markup & discount",
            )}
          </span>
        </footer>
      </section>
      <ModalPresence>
        {!viewer && create ? (
          <EstimateForm
            initialType={create}
            onClose={() => setCreate(null)}
            onSave={async (body) => {
              const e = await post<Estimate>("/estimates", body);
              client.invalidateQueries({ queryKey: ["estimates"] });
              navigate(`/estimates/${e.id}`);
            }}
          />
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {!viewer && deleting ? (
          <Confirm
            title={
              trash
                ? t("Permanently delete estimate?")
                : t("Move estimate to Trash?")
            }
            action={trash ? t("Permanently delete") : t("Move to Trash")}
            onClose={() => setDeleting(null)}
            busy={action.isPending}
            onConfirm={() =>
              action.mutate({
                id: deleting.id,
                operation: trash ? "permanent" : "delete",
              })
            }
          >
            “{deleting.title || t("Untitled estimate")}”{" "}
            {trash
              ? t(
                  "will be permanently deleted with its zones and line items. This cannot be restored.",
                )
              : t("can be restored from Trash.")}
          </Confirm>
        ) : null}
      </ModalPresence>
    </>
  );
}
