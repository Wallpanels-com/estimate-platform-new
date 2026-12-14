import { previewDate } from "../lib/hrPreview";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import PilotAvatar from "./PilotAvatar";
import { leaveTypes, needsReview, pendingChange } from "../lib/employeePilot";
import { useEmployeePilot } from "../lib/useEmployeePilot";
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
  if (!user?.employee_pilot_enabled) return null;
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
    useEmployeePilot();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showHistory, setHistory] = useState(false);
  const [limit, setLimit] = useState(3);
  const overview = section === "overview";
  useEffect(() => {
    if (!selection) return;
    setError("");
    setSelectedId(selection.id);
  }, [selection, setError]);

  if (!enabled) return null;
  const selected = state?.requests.find((item) => item.id === selectedId);
  const applicant = state?.profile.display_name.trim() || accountName;
  const archivedCount = (state?.requests.length ?? 0) - pendingCount;
  // A change request can move the only archived vacation back to the inbox.
  const history = showHistory && archivedCount > 0;
  const items =
    state?.requests.filter((item) =>
      history ? !needsReview(item) : needsReview(item),
    ) ?? [];
  const showBlock = pendingCount > 0 || (!overview && archivedCount > 0);
  const visible = items.slice(0, limit);
  if (!selected && !showBlock && !query.isError) return null;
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
      {showBlock && (
        <section
          className={
            pendingCount && !history ? "hri-inbox hri-pending" : "hri-inbox"
          }
          aria-label="Заявки из Estimate"
        >
          <header>
            <h2 aria-live="polite">
              {history ? "История заявок" : "На согласовании"}
              <span>{history ? archivedCount : pendingCount}</span>
            </h2>
            {overview ? (
              <Link to={basePath + "/leave"}>Все заявки</Link>
            ) : (
              archivedCount > 0 && (
                <button
                  type="button"
                  className="hri-toggle"
                  aria-pressed={history}
                  onClick={() => {
                    setHistory(!history);
                    setLimit(3);
                  }}
                >
                  {history ? "Входящие" : "История"}{" "}
                  <span>{history ? pendingCount : archivedCount}</span>
                </button>
              )
            )}
          </header>
          {visible.map((item) => (
            <button
              type="button"
              key={item.id}
              className="hri-entry"
              onClick={() => {
                setError("");
                setSelectedId(item.id);
              }}
            >
              <strong className="hri-applicant">
                <PilotAvatar />
                {applicant}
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
                {needsReview(item) ? "Рассмотреть" : "Открыть"}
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
            applicant={applicant}
            act={act}
            busy={busy}
          />
        </Dialog>
      )}
    </>
  );
}
