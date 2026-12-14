import { previewDate } from "../lib/hrPreview";
import { useEffect, useId, useState } from "react";
import { ChevronDown, History } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import PilotAvatar from "./PilotAvatar";
import {
  type EmployeeRequest,
  leaveTypes,
  needsReview,
  pendingChange,
} from "../lib/employeePilot";
import { useHRTeam } from "../lib/useHRTeam";
import {
  Dialog,
  RequestDetail,
  Status,
  requestPeriod,
} from "./EmployeeRequestDialog";
import "./hr-requests.css";

type Props = {
  basePath: "/hr-preview" | "/hr-design";
  section: "overview" | "leave";
  selection?: { id: string } | null;
};

export default function HRRequests(props: Props) {
  const { user } = useAuth();
  if (!user?.hr_preview_sections?.includes("leave")) return null;
  return (
    <Inbox
      key={user.id + props.section}
      {...props}
      accountName={user.name?.trim() || user.email || "Сотрудник"}
    />
  );
}

function Inbox({
  section,
  basePath,
  selection,
  accountName,
}: Props & { accountName: string }) {
  const { enabled, query, state, act, busy, error, setError, pendingCount } =
    useHRTeam();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showHistory, setHistory] = useState(false);
  const historyId = useId();
  const overview = section === "overview";
  useEffect(() => {
    if (!selection) return;
    setError("");
    setSelectedId(selection.id);
  }, [selection, setError]);

  if (!enabled) return null;
  const selected = state?.requests.find((item) => item.id === selectedId);
  const applicant = accountName;
  const pending =
    state?.requests.filter((r) => needsReview(r) && r.can_review !== false) ??
    [];
  const history = overview
    ? []
    : (state?.requests.filter(
        (item) => !needsReview(item) || item.can_review === false,
      ) ?? []);
  const open = (id: string) => {
    setError("");
    setSelectedId(id);
  };
  if (!selected && !pendingCount && !history.length && !query.isError)
    return null;
  return (
    <>
      {query.isError && (
        <div role="alert" className="hri-error">
          Не удалось обновить заявки
          <button type="button" onClick={() => void query.refetch()}>
            Повторить
          </button>
        </div>
      )}
      {pendingCount > 0 && (
        <section
          className="hri-inbox hri-pending"
          aria-label="Заявки из Estimate"
        >
          <header>
            <h2 aria-live="polite">
              На согласовании<span>{pendingCount}</span>
            </h2>
            {overview && <Link to={basePath + "/leave"}>Все заявки</Link>}
          </header>
          <RequestRows
            items={pending}
            applicant={applicant}
            open={open}
            overview={overview}
          />
        </section>
      )}
      {history.length > 0 && (
        <section className="hri-inbox hri-archive" aria-label="История заявок">
          <button
            type="button"
            className="hri-toggle"
            aria-expanded={showHistory}
            aria-controls={historyId}
            onClick={() => setHistory((value) => !value)}
          >
            <History size={17} aria-hidden />
            История заявок
            <ChevronDown size={16} aria-hidden />
          </button>
          <div id={historyId} hidden={!showHistory}>
            {showHistory && (
              <RequestRows items={history} applicant={applicant} open={open} />
            )}
          </div>
        </section>
      )}
      {selected && (
        <Dialog
          key={selected.id}
          title={leaveTypes[selected.type]}
          close={() => {
            setSelectedId(null);
            setError("");
          }}
          busy={busy}
          error={error}
        >
          <RequestDetail
            item={selected}
            applicant={selected.person?.name || applicant}
            act={act}
            busy={busy}
          />
        </Dialog>
      )}
    </>
  );
}

function RequestRows({
  items,
  applicant,
  open,
  overview = false,
}: {
  items: EmployeeRequest[];
  applicant: string;
  open: (id: string) => void;
  overview?: boolean;
}) {
  const [limit, setLimit] = useState(3);
  return (
    <>
      {items.slice(0, limit).map((item) => (
        <button
          type="button"
          key={item.id}
          className="hri-entry"
          onClick={() => open(item.id)}
        >
          <strong className="hri-applicant">
            <PilotAvatar person={item.person} />
            {item.person?.name || applicant}
          </strong>
          <span>
            {pendingChange(item)?.kind === "cancel"
              ? "Отмена отпуска"
              : pendingChange(item)
                ? "Досрочный выход"
                : leaveTypes[item.type]}
          </span>
          <span className="hri-period">
            {pendingChange(item)?.return_date
              ? "На работу " + previewDate(pendingChange(item)?.return_date)
              : requestPeriod(item)}
          </span>
          <Status item={item} compact />
          <span className="hri-action">
            {needsReview(item) && item.can_review !== false
              ? "Рассмотреть"
              : "Открыть"}
          </span>
        </button>
      ))}
      {!overview && items.length > limit && (
        <button
          type="button"
          className="hri-more"
          onClick={() => setLimit(limit + 10)}
        >
          Показать ещё {Math.min(10, items.length - limit)}
        </button>
      )}
    </>
  );
}
