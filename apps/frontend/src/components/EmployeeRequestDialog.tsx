import { useAuth } from "../lib/auth";
import { StudioInput } from "../components/StudioDate";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import PilotAvatar from "./PilotAvatar";
import RequestCalendar from "./RequestCalendar";
import {
  countLabel,
  requestStatuses,
  type EmployeeRequest,
  requestLabel,
  reviewStatus,
  pendingChange,
  needsReview,
  calendarDayCount,
  type LeaveChange,
} from "../lib/employeePilot";
import type { EmployeeAct as Act } from "../lib/useEmployeePilot";
import { leavePeriod as requestPeriod, previewDate } from "../lib/hrPreview";
import "../pages/employee-pilot.css";

export { leavePeriod as requestPeriod } from "../lib/hrPreview";
export function Status({
  item,
  compact = false,
}: {
  item: EmployeeRequest;
  compact?: boolean;
}) {
  const status = reviewStatus(item);
  return (
    <span className={`ep-status ep-status--${status}`}>
      <i />
      {compact ? requestStatuses[status] : requestLabel(item)}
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
  const change = pendingChange(item);
  const { user } = useAuth();
  const last = item.changes?.[0];
  return (
    <>
      <div className="ep-request-status" role="status">
        {applicant && (
          <span className="hri-applicant">
            <PilotAvatar person={item.person} />
            {applicant}
          </span>
        )}
        <Status item={item} />
      </div>
      <RequestCalendar
        start={item.start_date}
        end={item.end_date}
        days={item.days}
        working={!!item.work_dates}
        note={
          item.status === "revoked"
            ? "Отменённый период"
            : change
              ? "Сейчас в календаре"
              : undefined
        }
        inactive={item.status !== "pending" && item.status !== "approved"}
      />
      <dl className="ep-details">
        <div>
          <dt>Подана</dt>
          <dd>{previewDate(item.created_at, true)}</dd>
        </div>
        {item.return_to_work && item.status !== "revoked" && (
          <div>
            <dt>Дата выхода</dt>
            <dd>{previewDate(item.return_to_work)}</dd>
          </div>
        )}
        {item.half_day && (
          <div>
            <dt>Длительность</dt>
            <dd>Половина дня</dd>
          </div>
        )}
        {item.handover && (
          <div>
            <dt>План передачи дел</dt>
            <dd>{item.handover}</dd>
          </div>
        )}
        {item.approval && (
          <div>
            <dt>Письменное согласование</dt>
            <dd>{item.approval}</dd>
          </div>
        )}
        {!!item.exceptions?.length && (
          <div>
            <dt>Условия</dt>
            <dd>{item.exceptions.join(" ")}</dd>
          </div>
        )}
        {!!item.policy_notes?.length && (
          <div>
            <dt>При подаче</dt>
            <dd>{item.policy_notes.join(" ")}</dd>
          </div>
        )}
        {item.comment && (
          <div>
            <dt>Комментарий</dt>
            <dd>{item.comment}</dd>
          </div>
        )}
        {item.reviewed_at && !last && (
          <div>
            <dt>Решение HR</dt>
            <dd>{previewDate(item.reviewed_at, true)}</dd>
          </div>
        )}
        {item.review_comment && !last && (
          <div>
            <dt>Комментарий HR</dt>
            <dd>{item.review_comment}</dd>
          </div>
        )}
      </dl>
      {last && <ChangeSummary item={item} change={last} />}
      {needsReview(item) ? (
        applicant ? (
          item.can_review === false ? (
            <p>Вашу заявку должен согласовать другой сотрудник HR.</p>
          ) : (
            <ReviewControls
              key={change?.id || item.id}
              item={item}
              act={act}
              busy={busy}
            />
          )
        ) : (
          <Withdraw
            key={change?.id || item.id}
            item={item}
            act={act}
            busy={busy}
          />
        )
      ) : !applicant &&
        item.status === "approved" &&
        ["annual", "unpaid"].includes(item.type) ? (
        <ChangeForm
          key={last?.id || item.id}
          item={item}
          act={act}
          busy={busy}
        />
      ) : null}
      {applicant &&
        (item.can_review_policy || (user?.owner_preview && item.person?.id === user.id)) &&
        item.can_review !== false &&
        item.status === "approved" &&
        !change && <Revoke item={item} act={act} busy={busy} />}
      {last && (
        <details className="ep-change-history">
          <summary>История отпуска</summary>
          {item.changes?.slice(1).map((record) => (
            <ChangeSummary key={record.id} item={item} change={record} />
          ))}
          <dl className="ep-details">
            <div>
              <dt>Одобрено</dt>
              <dd>
                {requestPeriod({
                  start_date: item.start_date,
                  end_date: item.changes?.at(-1)?.previous_end,
                })}
              </dd>
            </div>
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
        </details>
      )}
    </>
  );
}

type ActionProps = { item: EmployeeRequest; act: Act; busy: boolean };

function moveDay(day: string, by: number) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + by);
  return date.toISOString().slice(0, 10);
}
function adjustedPeriod(item: EmployeeRequest, returnDate: string) {
  const end = moveDay(returnDate, -1);
  return (
    requestPeriod({ start_date: item.start_date, end_date: end }) +
    " · " +
    countLabel(calendarDayCount(item.start_date, end), "день", "дня", "дней")
  );
}

function ChangeSummary({
  item,
  change,
}: {
  item: EmployeeRequest;
  change: LeaveChange;
}) {
  const cancel = change.kind === "cancel";
  const title =
    change.status === "approved"
      ? cancel
        ? "Отпуск отменён"
        : "Досрочный выход одобрен"
      : change.status === "rejected"
        ? cancel
          ? "В отмене отказано"
          : "В досрочном выходе отказано"
        : change.status === "cancelled"
          ? cancel
            ? "Запрос на отмену отозван"
            : "Запрос на выход отозван"
          : cancel
            ? "Запрос на отмену отпуска"
            : "Запрос на досрочный выход";
  return (
    <section className="ep-change-summary" data-status={change.status}>
      <strong>{title}</strong>
      <dl className="ep-details">
        {change.return_date && (
          <>
            <div>
              <dt>Первый день работы</dt>
              <dd>{previewDate(change.return_date)}</dd>
            </div>
            {change.status !== "approved" && (
              <div>
                <dt>Запрошенный отпуск</dt>
                <dd>{adjustedPeriod(item, change.return_date)}</dd>
              </div>
            )}
            {change.status === "approved" && (
              <div>
                <dt>Прежний период</dt>
                <dd>
                  {requestPeriod({
                    start_date: item.start_date,
                    end_date: change.previous_end,
                  })}
                </dd>
              </div>
            )}
          </>
        )}
        <div>
          <dt>Запрошено</dt>
          <dd>{previewDate(change.created_at, true)}</dd>
        </div>
        {change.comment && (
          <div>
            <dt>Комментарий</dt>
            <dd>{change.comment}</dd>
          </div>
        )}
        {change.reviewed_at && (
          <div>
            <dt>Решение HR</dt>
            <dd>{previewDate(change.reviewed_at, true)}</dd>
          </div>
        )}
        {change.withdrawn_at && (
          <div>
            <dt>Отозвано</dt>
            <dd>{previewDate(change.withdrawn_at, true)}</dd>
          </div>
        )}
        {change.review_comment && (
          <div>
            <dt>Комментарий HR</dt>
            <dd>{change.review_comment}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

function ChangeForm({ item, act, busy }: ActionProps) {
  const [kind, setKind] = useState<LeaveChange["kind"] | null>(null);
  const [comment, setComment] = useState("");
  const [date, setDate] = useState("");
  if (!kind)
    return (
      <div className="ep-form-footer">
        <button
          className="ep-button ep-button--danger"
          disabled={busy}
          onClick={() => setKind("cancel")}
        >
          Отменить отпуск
        </button>
        {item.days > 1 && (
          <button
            className="ep-button"
            disabled={busy}
            onClick={() => setKind("return")}
          >
            Выйти раньше
          </button>
        )}
      </div>
    );
  const valid =
    kind === "cancel" || (date > item.start_date && date <= item.end_date);
  return (
    <form
      className="ep-change-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || busy) return;
        void act(
          {
            action: "request_change",
            request_id: item.id,
            kind,
            return_date: kind === "return" ? date : null,
            comment,
          },
          "Изменение отправлено на согласование",
        );
      }}
    >
      <strong>
        {kind === "cancel"
          ? "Запросить отмену всего отпуска?"
          : "Досрочный выход"}
      </strong>
      {kind === "return" && (
        <>
          <Field label="Первый день работы">
            <StudioInput
              type="date"
              aria-label="Первый день работы"
              min={moveDay(item.start_date, 1)}
              max={item.end_date}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </Field>
          {valid && (
            <div className="ep-duration">
              Новый отпуск · {adjustedPeriod(item, date)}
            </div>
          )}
          {!valid && date && (
            <p role="alert" className="ep-form-error">
              Выберите дату с {previewDate(moveDay(item.start_date, 1))} по{" "}
              {previewDate(item.end_date)}.
            </p>
          )}
        </>
      )}
      <Field label="Комментарий для HR">
        <textarea
          rows={2}
          maxLength={2000}
          placeholder="Необязательно"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </Field>
      <span className="ep-form-note">
        До решения HR сохранятся прежние даты.
      </span>
      <div className="ep-form-footer">
        <button
          type="button"
          className="ep-button"
          disabled={busy}
          onClick={() => {
            setKind(null);
            setComment("");
            setDate("");
          }}
        >
          Назад
        </button>
        <button
          type="submit"
          className="ep-button ep-button--primary"
          disabled={busy || !valid}
        >
          Отправить в HR
        </button>
      </div>
    </form>
  );
}
function Revoke({ item, act, busy }: ActionProps) {
  const [reason, set] = useState("");
  return (
    <details className="lp-rules">
      <summary>Отменить согласованное отсутствие</summary>
      <Field label="Основание отмены">
        <textarea
          rows={2}
          maxLength={2000}
          value={reason}
          onChange={(e) => set(e.target.value)}
        />
      </Field>
      <button
        type="button"
        className="ep-button ep-button--danger"
        disabled={busy || !reason.trim()}
        onClick={() =>
          void act(
            { action: "revoke", request_id: item.id, comment: reason },
            "Отсутствие отменено",
          )
        }
      >
        Подтвердить отмену
      </button>
    </details>
  );
}

function ReviewControls({ item, act, busy }: ActionProps) {
  const { user } = useAuth();
  const [approval, record] = useState("");
  const [exception, allow] = useState(false);
  const [comment, setComment] = useState("");
  const change = pendingChange(item);
  const review = (decision: "approved" | "rejected") => {
    const common = { request_id: item.id, decision, comment };
    void act(
      change
        ? { action: "change_review", change_id: change.id, ...common }
        : {
            action: "request_review",
            ...common,
            ...(approval ? { approval } : {}),
            ...(exception ? { exception: true } : {}),
          },
      decision === "approved"
        ? change
          ? "Изменение одобрено"
          : "Заявка одобрена"
        : change
          ? "Изменение отклонено"
          : "Заявка отклонена",
    );
  };
  return (
    <section className="ep-review-controls">
      <Field label="Комментарий к решению">
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={2000}
          rows={2}
          placeholder="Для отказа укажите причину"
        />
      </Field>
      {(item.can_review_policy || (user?.owner_preview && item.person?.id === user.id)) &&
        !change &&
        ["annual", "unpaid"].includes(item.type) && (
          <details className="lp-rules" open={item.manager_required}>
            <summary>Согласование руководителя</summary>
            <Field label="Кто и когда письменно подтвердил отпуск">
              <textarea
                rows={2}
                maxLength={500}
                value={approval}
                onChange={(e) => record(e.target.value)}
              />
            </Field>
            <label className="lp-check">
              <input
                type="checkbox"
                checked={exception}
                onChange={(e) => allow(e.target.checked)}
              />
              Исключение по срокам согласовано отдельно
            </label>
          </details>
        )}
      <div className="ep-form-footer">
        <button
          className="ep-button ep-button--danger"
          disabled={busy || !comment.trim()}
          onClick={() => review("rejected")}
        >
          Отклонить
        </button>
        <button
          className="ep-button ep-button--primary"
          disabled={busy}
          onClick={() => review("approved")}
        >
          {change?.kind === "cancel"
            ? "Одобрить отмену"
            : change
              ? "Одобрить выход"
              : "Одобрить"}
        </button>
      </div>
    </section>
  );
}
function Withdraw({ item, act, busy }: ActionProps) {
  const [confirm, setConfirm] = useState(false);
  const change = pendingChange(item);
  return (
    <div className="ep-form-footer">
      {confirm ? (
        <>
          <span>{change ? "Отозвать изменение?" : "Отозвать эту заявку?"}</span>
          <button
            className="ep-button"
            disabled={busy}
            onClick={() => setConfirm(false)}
          >
            Оставить
          </button>
          <button
            className="ep-button ep-button--danger"
            disabled={busy}
            onClick={() =>
              void act(
                change
                  ? {
                      action: "change_withdraw",
                      request_id: item.id,
                      change_id: change.id,
                    }
                  : { action: "request_cancel", request_id: item.id },
                change ? "Изменение отозвано" : "Заявка отозвана",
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
          onClick={() => setConfirm(true)}
        >
          {change ? "Отозвать изменение" : "Отозвать заявку"}
        </button>
      )}
    </div>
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
        // Chrome also dispatches cancel from a dismissed file picker.
        if (e.target !== e.currentTarget) return;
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
          type="button"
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
