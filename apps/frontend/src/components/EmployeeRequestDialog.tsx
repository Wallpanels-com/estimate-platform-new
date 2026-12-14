import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import {
  countLabel,
  requestStatuses,
  type EmployeeRequest,
  type RequestStatus,
} from "../lib/employeePilot";
import type { EmployeeAct as Act } from "../lib/useEmployeePilot";
import { leavePeriod as requestPeriod, previewDate } from "../lib/hrPreview";
import "../pages/employee-pilot.css";

export { leavePeriod as requestPeriod } from "../lib/hrPreview";
export function Status({ status }: { status: RequestStatus }) {
  return (
    <span className={`ep-status ep-status--${status}`}>
      <i />
      {requestStatuses[status]}
    </span>
  );
}
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="ep-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function RequestDetail({
  item,
  act,
  busy,
  applicant,
}: {
  item: EmployeeRequest;
  act: Act;
  busy: boolean;
  applicant?: string;
}) {
  const [comment, setComment] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  return (
    <>
      <div className="ep-request-status" role="status">
        <Status status={item.status} />
      </div>
      <dl className="ep-details">
        {applicant && (
          <div>
            <dt>Сотрудник</dt>
            <dd>{applicant}</dd>
          </div>
        )}
        <div>
          <dt>Период</dt>
          <dd>{requestPeriod(item)}</dd>
        </div>
        <div>
          <dt>Длительность</dt>
          <dd>
            {countLabel(
              item.days,
              "календарный день",
              "календарных дня",
              "календарных дней",
            )}
          </dd>
        </div>
        <div>
          <dt>Подана</dt>
          <dd>{previewDate(item.created_at, true)}</dd>
        </div>
        {item.comment && (
          <div>
            <dt>Комментарий</dt>
            <dd>{item.comment}</dd>
          </div>
        )}
        {item.reviewed_at && (
          <div>
            <dt>Решение HR</dt>
            <dd>{previewDate(item.reviewed_at, true)}</dd>
          </div>
        )}
        {item.review_comment && (
          <div>
            <dt>Комментарий HR</dt>
            <dd>{item.review_comment}</dd>
          </div>
        )}
      </dl>
      {item.status === "pending" &&
        (applicant ? (
          <section className="ep-review-controls">
            <Field label="Комментарий к решению">
              <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={2000}
                rows={3}
                placeholder="Для отказа укажите причину"
              />
            </Field>
            <div className="ep-form-footer">
              <span className="ep-form-note">Только в тестовом кабинете</span>
              <button
                className="ep-button ep-button--danger"
                disabled={busy || !comment.trim()}
                onClick={() =>
                  void act(
                    {
                      action: "request_review",
                      request_id: item.id,
                      decision: "rejected",
                      comment,
                    },
                    "Заявка отклонена",
                  )
                }
              >
                Отклонить
              </button>
              <button
                className="ep-button ep-button--primary"
                disabled={busy}
                onClick={() =>
                  void act(
                    {
                      action: "request_review",
                      request_id: item.id,
                      decision: "approved",
                      comment,
                    },
                    "Заявка одобрена",
                  )
                }
              >
                Одобрить
              </button>
            </div>
          </section>
        ) : (
          <div className="ep-form-footer">
            {confirmCancel ? (
              <>
                <span>Отозвать эту заявку?</span>
                <button
                  className="ep-button"
                  disabled={busy}
                  onClick={() => setConfirmCancel(false)}
                >
                  Оставить
                </button>
                <button
                  className="ep-button ep-button--danger"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      { action: "request_cancel", request_id: item.id },
                      "Заявка отозвана",
                    )
                  }
                >
                  Да, отозвать
                </button>
              </>
            ) : (
              <button
                className="ep-button"
                disabled={busy}
                onClick={() => setConfirmCancel(true)}
              >
                Отозвать заявку
              </button>
            )}
          </div>
        ))}
    </>
  );
}
export function Dialog({
  title,
  children,
  close,
  busy,
  error,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy: boolean;
  error: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    dialog?.showModal();
    closeRef.current?.focus();
    return () => {
      dialog?.close();
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="ep-dialog"
      aria-labelledby={labelId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          const box = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom
          )
            close();
        }
      }}
    >
      <header>
        <h2 id={labelId}>{title}</h2>
        <button
          ref={closeRef}
          className="ep-icon-button"
          aria-label="Закрыть"
          disabled={busy}
          onClick={close}
        >
          <X size={18} />
        </button>
      </header>
      <div className="ep-dialog-body">
        {error && (
          <p className="ep-feedback ep-feedback--error" role="alert">
            {error}
          </p>
        )}
        {children}
      </div>
    </dialog>
  );
}
