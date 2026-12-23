import { Loading } from "../components/PulseLoading";
import { ModalPresence } from "../components/ui";
import CountUp from "../components/CountUp";
import {lazy as corpLazy,Suspense as CorpLoad} from "react";
import {DocumentLink} from "../components/DocumentLink";
import {PersonalLeave,useLeaveProfile,requestedDays} from "../components/LeavePolicy";
import { useStudio } from "../components/studioContext";
import MetricIcon from "../components/MetricIcon";
import { StudioInput } from "../components/StudioDate";
import { Pair } from "../components/StableLabel";
import {
  CalendarCheckIcon,
  CheckSquareIcon,
  FilesIcon,
  PathIcon,
} from "@phosphor-icons/react";
import { useI18n as useLocale } from "../lib/i18n";
import { EMPLOYEE_GRANTS as sectionsList } from "../lib/access";
import { WorkspaceTabs } from "../components/WorkspaceTabs";
import { Tasks, TaskForm, TaskRow } from "../components/EmployeeTasks";
import { byDeadline } from "../lib/employeeTasks";
import { useState, type FormEvent } from "react";
import {
  useEmployeePilot,
  type EmployeeAct as Act,
} from "../lib/useEmployeePilot";
import {
  Dialog,
  Field,
  RequestDetail,
  Status,
  requestPeriod,
} from "../components/EmployeeRequestDialog";
import { Link, useParams } from "react-router-dom";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  List,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { employeeAllowed } from "../lib/access";
import { useAuth } from "../lib/auth";
import Select from "../components/Select";
import PilotAvatar, { PilotAvatarPicker } from "../components/PilotAvatar";
import { monthDays, previewDate } from "../lib/hrPreview";
import {
  calendarDayCount,
  countLabel,
  employeeTitles,
  employeeToday,
  isEmployeeSection,
  leaveTypes,
  requestStatuses,
  needsReview,
  reviewStatus,
  type EmployeeDocument,
  type EmployeeProfile,
  type EmployeeRequest,
  type EmployeeSection,
  type EmployeeState,
  type EmployeeTask,
  type LeaveType,
  type RequestStatus,
} from "../lib/employeePilot";

type ModalState =
  | { kind: "request"; type: LeaveType }
  | { kind: "task"; task?: EmployeeTask }
  | { kind: "request_detail"; id: string }
  | { kind: "document"; id: string }
  | null;

export default function EmployeePilot({
  section: provided,
}: {
  section?: EmployeeSection;
}) {
  const params = useParams();
  const { user } = useAuth();
  const section =
    provided ||
    (isEmployeeSection(params.section) ? params.section : "overview");
  return (
    <Workspace
      key={`${user?.id}-${section}-${user?.employee_sections?.join(",")}`}
      section={section}
    />
  );
}
function Workspace({ section }: { section: EmployeeSection }) {
  const studio = useStudio();
  const { language: locale } = useLocale();
  const { user } = useAuth();
  const {
    enabled,
    query,
    state,
    busy,
    act,
    error,
    setError,
    notice,
    assignments,
    assignmentError,
    retryAssignments,
  } = useEmployeePilot({
    watch: true,
    includeAssignments: section === "tasks" || section === "overview",
  });
  const [outgoing, setOutgoing] = useState(false);
  const [createdTasks, setCreatedTasks] = useState(0);
  const [modal, setModal] = useState<ModalState>(null);
  const open = (value: ModalState) => {
    setError("");
    setModal(value);
  };
  const close = () => {
    if (!busy) {
      setModal(null);
      setError("");
    }
  };
  const assignmentsOnly =
    section === "tasks" &&
    user?.assignments_enabled &&
    !user.employee_sections?.includes("tasks");
  if ((!enabled && !assignmentsOnly) || !user)
    return (
      <div className="ep-workspace">
        <p>Личный кабинет недоступен</p>
      </div>
    );
  const common = { act, busy };
  const taskLayout = () =>
    localStorage.getItem("estimate.board." + user.id) === "list" ? "taskList" : "tasks";
  const allTasks = [...(assignments?.tasks ?? []), ...(state?.tasks ?? [])];
  const has = (s: string) => employeeAllowed(user, s);
  const selectedRequest =
    modal?.kind === "request_detail"
      ? state?.requests.find((item) => item.id === modal.id)
      : undefined;
  const selectedDocument =
    modal?.kind === "document"
      ? state?.documents.find((item) => item.id === modal.id)
      : undefined;
  return (
    <section className="ep-workspace" aria-labelledby="ep-page-title">
      <header className="ep-header">
        {studio ? (
          <>
            {" "}
            <h1 id="ep-page-title">
              {locale === "en"
                ? section === "overview"
                  ? "My workspace"
                  : sectionsList.find((item) => item.section === section)?.label
                : section === "overview"
                  ? "Личный кабинет"
                  : employeeTitles[section]}
            </h1>
          </>
        ) : (
          <>
            {" "}
            <h1 id="ep-page-title">{employeeTitles[section]}</h1>
          </>
        )}
        <div className="ep-header-actions">
          {section === "overview" &&
            (state || query.isLoading) &&
            (has("leave") || has("tasks")) && (
              <div className="ep-shortcuts">
                {has("leave") && (
                  <>
                    <button
                      disabled={!state}
                      onClick={() => open({ kind: "request", type: "annual" })}
                    >
                      <CalendarDays size={17} />
                      {studio ? (
                        <>
                          {" "}
                          <Pair ru="Запросить отпуск" en="Request leave" />
                        </>
                      ) : (
                        <> Запросить отпуск</>
                      )}
                    </button>
                    <button
                      disabled={!state}
                      onClick={() => open({ kind: "request", type: "sick" })}
                    >
                      <Plus size={17} />
                      {studio ? (
                        <>
                          {" "}
                          <Pair
                            ru="Сообщить о больничном"
                            en="Report sick leave"
                          />
                        </>
                      ) : (
                        <> Сообщить о больничном</>
                      )}
                    </button>
                  </>
                )}{" "}
                {has("tasks") && (
                  <button disabled={!state} onClick={() => open({ kind: "task" })}>
                    <List size={17} />
                    {studio ? (
                      <>
                        {" "}
                        <Pair ru="Добавить задачу" en="Add task" />
                      </>
                    ) : (
                      <> Добавить задачу</>
                    )}
                  </button>
                )}
              </div>
            )}
          {section === "leave" && (state || query.isLoading) && (
            <button
              disabled={!state}
              className="ep-button ep-button--primary"
              onClick={() => open({ kind: "request", type: "annual" })}
            >
              <Plus size={16} />
              {studio ? (
                <>
                  {" "}
                  <Pair ru="Создать заявку" en="New request" />
                </>
              ) : (
                <> Создать заявку</>
              )}
            </button>
          )}
        </div>
      </header>
      <WorkspaceTabs />
      {has("documents") && section === "overview" && <DocumentLink mine />}
      {notice && (
        <div className="ep-feedback ep-feedback--success" role="status">
          <Check size={15} />
          {notice}
        </div>
      )}
      {error && !modal && (
        <div className="ep-feedback ep-feedback--error" role="alert">
          {error}
        </div>
      )}
      {assignmentsOnly ? (
        assignmentError ? (
          <button className="ep-button" onClick={() => void retryAssignments()}>
            Повторить загрузку задач
          </button>
        ) : assignments ? (
          <Tasks
            tasks={assignments.tasks}
            outgoing={outgoing}
            setOutgoing={setOutgoing}
            {...common}
            key={`${outgoing}-${createdTasks}`}
            create={() => open({ kind: "task" })}
            edit={(task) => open({ kind: "task", task })}
          />
        ) : (
          <Loading layout={taskLayout()} />
        )
      ) : query.isLoading && section === "overview" ? (
        <Overview {...common} open={open} />
      ) : query.isLoading && section === "leave" ? (
        <Leave open={open} />
      ) : query.isLoading ? (
        <Loading
          layout={section === "tasks" ? taskLayout() : section === "onboarding" ? "checklist" : section}
        />
      ) : query.isError && !state ? (
        <div className="ep-empty" role="alert">
          <p>Не удалось загрузить кабинет</p>
          <button className="ep-button" onClick={() => void query.refetch()}>
            <RefreshCw size={14} />
            Повторить
          </button>
        </div>
      ) : state ? (
        <>
          {query.isError && (
            <p className="ep-feedback ep-feedback--error" role="alert">
              Не удалось обновить данные{" "}
              <button
                className="ep-text-button"
                onClick={() => void query.refetch()}
              >
                Повторить
              </button>
            </p>
          )}
          {assignmentError && (
            <p className="ep-feedback ep-feedback--error" role="alert">
              Не удалось загрузить поручения{" "}
              <button
                className="ep-text-button"
                onClick={() => void retryAssignments()}
              >
                Повторить
              </button>
            </p>
          )}
          {section === "overview" && (
            <Overview
              state={{ ...state, tasks: allTasks.filter((t) => !t.outgoing) }}
              {...common}
              open={open}
            />
          )}
          {section === "leave" && <Leave state={state} open={open} />}
          {section === "tasks" && (
            <Tasks
              tasks={allTasks}
              outgoing={outgoing}
              setOutgoing={setOutgoing}
              {...common}
              key={`${outgoing}-${createdTasks}`}
              create={() => open({ kind: "task" })}
              edit={(task) => open({ kind: "task", task })}
            />
          )}
          {section === "documents" && (
            <Documents
              documents={state.documents}
              open={(id) => open({ kind: "document", id })}
            />
          )}
          {section === "onboarding" && (
            <Onboarding tasks={state.tasks} {...common} open={open} />
          )}
          {section === "profile" && (
            <Profile
              profile={state.profile}
              directory={state.directory}
              name={user.name || ""}
              login={user.email}
              {...common}
            />
          )}
        </>
      ) : null}
      <ModalPresence>
        {modal?.kind === "request" && (
          <Dialog title="Новая заявка" close={close} busy={busy} error={error}>
            <RequestForm
              type={modal.type}
              {...common}
              close={close}
              existing={state?.requests || []}
            />
          </Dialog>
        )}
      </ModalPresence>
      <ModalPresence>
        {modal?.kind === "task" && (
          <Dialog
            title={
              modal.task
                ? "Изменить задачу"
                : outgoing || assignmentsOnly
                  ? "Поручить задачу"
                  : "Новая задача"
            }
            close={close}
            busy={busy}
            error={error}
          >
            <TaskForm
              {...common}
              task={modal.task}
              people={assignments?.people}
              requireColleague={
                outgoing || !user.employee_sections?.includes("tasks")
              }
              onCreate={(sent) => {
                setOutgoing(sent);
                setCreatedTasks((n) => n + 1);
              }}
              close={close}
            />
          </Dialog>
        )}
      </ModalPresence>
      <ModalPresence>
        {selectedRequest && (
          <Dialog
            title={leaveTypes[selectedRequest.type]}
            close={close}
            busy={busy}
            error={error}
          >
            <RequestDetail item={selectedRequest} {...common} />
          </Dialog>
        )}
      </ModalPresence>
      <ModalPresence>
        {selectedDocument && (
          <Dialog
            title={selectedDocument.title}
            close={close}
            busy={busy}
            error={error}
          >
            <DocumentDetail item={selectedDocument} {...common} />
          </Dialog>
        )}
      </ModalPresence>
    </section>
  );
}

const formatMetric = new Intl.NumberFormat("ru-RU").format;

function Metric({
  label,
  value,
  section,
}: {
  label: string;
  value: number | string | undefined;
  section?: EmployeeSection;
}) {
  const studio = useStudio();
  const Mark =
    section === "leave"
      ? CalendarCheckIcon
      : section === "tasks"
        ? CheckSquareIcon
        : FilesIcon;
  const content = (
    <>
      {studio ? (
        <>
          {" "}
          {section ? (
            <Mark weight="duotone" size={26} />
          ) : (
            <MetricIcon
              metric={
                label === "На рассмотрении"
                  ? "pending"
                  : label === "Одобрено"
                    ? "approved"
                    : "requests"
              }
            />
          )}
        </>
      ) : (
        <></>
      )}
      <strong>
        {value === undefined ? <i className="sk-mark sk-total" /> : <CountUp value={value} format={formatMetric} />}
      </strong>
      <span>{label}</span>
    </>
  );
  return section ? (
    <Link className="ep-metric" to={`/employee-pilot/${section}`}>
      {content}
    </Link>
  ) : (
    <div className="ep-metric">{content}</div>
  );
}
function Overview({
  state,
  open,
  act,
  busy,
}: {
  state?: EmployeeState;
  open: (value: ModalState) => void;
  act: Act;
  busy: boolean;
}) {
  const studio = useStudio();
  const language = useLocale().language === "en" && studio ? "en" : "ru";
  const { user } = useAuth();
  const has = (s: string) => employeeAllowed(user, s);
  const pending = state?.requests.filter(needsReview) ?? [];
  const tasks = (state?.tasks ?? []).filter((task) => !task.completed).sort(byDeadline);
  const steps = (state?.tasks ?? []).filter((t) => t.category === "onboarding");
  const completed = steps.filter((t) => t.completed).length;
  const unread = (state?.documents ?? []).filter((item) => !item.acknowledged_at);
  return (
    <>
      <div className="ep-metrics">
        {has("leave") && (
          <Metric
            label={
              language === "en" ? "Pending requests" : "Заявок на рассмотрении"
            }
            value={state && pending.length}
            section="leave"
          />
        )}
        {has("tasks") && (
          <Metric
            label={language === "en" ? "Open tasks" : "Открытых задач"}
            value={state && tasks.length}
            section="tasks"
          />
        )}
        {has("documents") && (
          <Metric
            label={
              language === "en" ? "Unread guides" : "Памятки к прочтению"
            }
            value={state && unread.length}
            section="documents"
          />
        )}
        {has("onboarding") && (!state || steps.length > 0) && (
          <Link
            className="ep-metric ep-steps-link"
            to="/employee-pilot/onboarding"
          >
            {studio && <PathIcon weight="duotone" size={30} />}
            <strong>
              {!state ? <i className="sk-mark sk-total" /> : <><CountUp value={completed} />{" "}
              <small>
                {language === "en" ? "of" : "из"} {steps.length}
              </small></>}
            </strong>
            <span>{language === "en" ? "Onboarding" : "Адаптация"}</span>
            {state && <progress
              aria-label="Прогресс адаптации"
              value={completed}
              max={steps.length}
            />}
          </Link>
        )}
      </div>
      <div className="ep-overview-grid">
        {has("leave") && (
          <section>
            <SectionHeading
              title="Мои заявки"
              href="leave"
              label="Все заявки"
            />
            {!state ? <Loading layout="excerpt" /> : <RequestsTable
              items={[
                ...pending,
                ...state.requests.filter((x) => !needsReview(x)),
              ].slice(0, 5)}
              open={(id) => open({ kind: "request_detail", id })}
            />}
          </section>
        )}
        {has("tasks") && (
          <section>
            <SectionHeading
              title="Ближайшие задачи"
              href="tasks"
              label="Все задачи"
            />
            {!state ? <Loading layout="excerpt" /> : tasks.length ? (
              tasks
                .slice(0, 5)
                .map((task) => (
                  <TaskRow key={task.id} task={task} act={act} busy={busy} />
                ))
            ) : (
              <p className="ep-empty-inline">Все задачи выполнены</p>
            )}
          </section>
        )}
      </div>
    </>
  );
}
function SectionHeading({
  title,
  href,
  label,
}: {
  title: string;
  href?: EmployeeSection;
  label?: string;
}) {
  return (
    <div className="ep-section-heading">
      <h2>{title}</h2>
      {href && <Link to={`/employee-pilot/${href}`}>{label}</Link>}
    </div>
  );
}
function RequestsTable({
  items,
  open,
}: {
  items: EmployeeRequest[];
  open: (id: string) => void;
}) {
  if (!items.length) return <p className="ep-empty-inline">Заявок пока нет</p>;
  return (
    <div className="ep-table-scroll">
      <table className="ep-table ep-requests-table">
        <thead>
          <tr>
            <th>Тип</th>
            <th>Период</th>
            <th>Дней</th>
            <th>Статус</th>
            <th>
              <span className="ep-sr-only">Открыть</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} onClick={() => open(item.id)}>
              <td>
                <button
                  className="ep-row-button"
                  onClick={(e) => {
                    e.stopPropagation();
                    open(item.id);
                  }}
                >
                  {leaveTypes[item.type]}
                </button>
              </td>
              <td>{requestPeriod(item)}</td>
              <td className="ep-number" title={item.work_dates?"Рабочие дни":"Календарные дни"}>
                {item.days}
              </td>
              <td>
                <Status item={item} />
                {item.status === "rejected" && item.review_comment && (
                  <span className="lp-refusal">Причина отказа — {item.review_comment}</span>
                )}
                {item.status === "approved" && item.changes?.[0]?.status === "rejected" && (
                  <span className="lp-refusal">Изменение отклонено — {item.changes[0].review_comment}</span>
                )}
              </td>
              <td>
                <button
                  className="ep-icon-button"
                  aria-label={`Открыть заявку ${leaveTypes[item.type]} с ${previewDate(item.start_date)}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    open(item.id);
                  }}
                >
                  <ChevronRight size={16} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Leave({
  state,
  open,
}: {
  state?: EmployeeState;
  open: (value: ModalState) => void;
}) {
  const studio=useStudio();
  const { user } = useAuth();
  const [view, setView] = useState<"list" | "calendar">("list");
  const [status, setStatus] = useState("");
  const items = (state?.requests ?? []).filter(
    (item) => !status || reviewStatus(item) === status,
  );
  return (
    <>
      {studio&&user?.employee_sections?.includes("leave")&&<PersonalLeave/>}
      <div className="ep-metrics">
        <Metric
          label="На рассмотрении"
          value={state?.requests.filter(needsReview).length}
        />
        <Metric
          label="Одобрено"
          value={
            state?.requests.filter((item) => reviewStatus(item) === "approved")
              .length
          }
        />
        <Metric label="Всего заявок" value={state?.requests.length} />
      </div>
      <div className="ep-toolbar">
        <div className="ep-tabs" aria-label="Вид заявок">
          <button
            aria-pressed={view === "list"}
            onClick={() => setView("list")}
          >
            Список
          </button>
          <button
            aria-pressed={view === "calendar"}
            onClick={() => {
              if (status && !["pending", "approved"].includes(status))
                setStatus("");
              setView("calendar");
            }}
          >
            Календарь
          </button>
        </div>
        <div className="ep-filter">
          <Select
            aria-label="Статус заявки"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">Все статусы</option>
            {Object.entries(requestStatuses)
              .filter(
                ([value]) =>
                  view === "list" ||
                  value === "pending" ||
                  value === "approved",
              )
              .map(([value, label]) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
          </Select>
        </div>
      </div>
      {!state ? <Loading layout="directory" /> : view === "list" ? (
        <RequestsTable
          items={items}
          open={(id) => open({ kind: "request_detail", id })}
        />
      ) : (
        <LeaveCalendar
          requests={items}
          open={(id) => open({ kind: "request_detail", id })}
        />
      )}
    </>
  );
}
function LeaveCalendar({
  requests,
  open,
}: {
  requests: EmployeeRequest[];
  open: (id: string) => void;
}) {
  const today = employeeToday();
  const [month, setMonth] = useState(
    () => new Date(today.slice(0, 7) + "-01T12:00:00Z"),
  );
  const [day, setDay] = useState<string | null>(null);
  const prefix = month.toISOString().slice(0, 7);
  const days = monthDays(month);
  const entries = requests.filter(
    (item) => item.status === "pending" || item.status === "approved",
  );
  const active = entries.filter((item) =>
    day
      ? item.start_date <= day && item.end_date >= day
      : days.some(
          (value) =>
            value.startsWith(prefix) &&
            item.start_date <= value &&
            item.end_date >= value,
        ),
  );
  const shift = (offset: number) => {
    setMonth(
      new Date(
        Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + offset, 1, 12),
      ),
    );
    setDay(null);
  };
  return (
    <div className="ep-calendar">
      <header>
        <h2>
          {new Intl.DateTimeFormat("ru-RU", {
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          }).format(month)}
        </h2>
        <div>
          <button
            className="ep-text-button"
            onClick={() => {
              setMonth(new Date(today.slice(0, 7) + "-01T12:00:00Z"));
              setDay(null);
            }}
          >
            Сегодня
          </button>
          <button
            className="ep-icon-button"
            aria-label="Предыдущий месяц"
            onClick={() => shift(-1)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            className="ep-icon-button"
            aria-label="Следующий месяц"
            onClick={() => shift(1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </header>
      <div className="ep-calendar-week">
        {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((title) => (
          <span key={title}>{title}</span>
        ))}
      </div>
      <div className="ep-calendar-days">
        {days.map((value) => {
          const events = entries.filter(
            (item) => item.start_date <= value && item.end_date >= value,
          );
          return (
            <button
              key={value}
              className={`ep-day${!value.startsWith(prefix) ? " ep-day--outside" : ""}${value === today ? " ep-day--today" : ""}${value === day ? " ep-day--selected" : ""}`}
              aria-label={`${previewDate(value)}, ${countLabel(events.length, "заявка", "заявки", "заявок")}`}
              aria-pressed={value === day}
              onClick={() => setDay(day === value ? null : value)}
            >
              <span>{Number(value.slice(-2))}</span>
              {events.slice(0, 2).map((item) => (
                <small key={item.id} data-status={item.status}>
                  {leaveTypes[item.type]}
                </small>
              ))}
              {events.length > 2 && <small>Ещё {events.length - 2}</small>}
            </button>
          );
        })}
      </div>
      <div className="ep-calendar-agenda">
        <div className="ep-section-heading">
          <h2>{day ? previewDate(day) : "Заявки за месяц"}</h2>
          {day && (
            <button className="ep-text-button" onClick={() => setDay(null)}>
              Весь месяц <X size={14} />
            </button>
          )}
        </div>
        <RequestsTable items={active} open={open} />
      </div>
    </div>
  );
}
function Documents({
  documents,
  open,
}: {
  documents: EmployeeDocument[];
  open: (id: string) => void;
}) {
  const { user } = useAuth();
  const { language } = useLocale();
  const ru = language === "ru";
  const list = (items: EmployeeDocument[]) => (
      <div className="ep-documents">
        {items.map((item) => (
          <button
            key={item.id}
            className="ep-document-row"
            onClick={() => open(item.id)}
          >
            <FileText size={20} />
            <span>
              <strong>{item.title}</strong>
              <small>
                {item.acknowledged_at
                  ? `${ru ? "Прочитано" : "Read"} ${previewDate(item.acknowledged_at)}`
                  : (ru ? "Открыть и подтвердить прочтение" : "Open and acknowledge")}
              </small>
            </span>
            {item.acknowledged_at ? (
              <CheckCircle2 size={17} />
            ) : (
              <ChevronRight size={17} />
            )}
          </button>
        ))}
      </div>
  );
  if (user?.employee_sections?.includes("documents")) {
    const unread = documents.filter(item => !item.acknowledged_at);
    const read = documents.filter(item => item.acknowledged_at);
    return (
      <CorpLoad fallback={<Loading layout="documents" />}>
        <CorporateDocuments mine guides={{ unread: list(unread), read: list(read), unreadCount: unread.length, readCount: read.length }} />
      </CorpLoad>
    );
  }
  return (
    <>
      <SectionHeading title="Памятки" />
      {list(documents)}
      <section className="ep-personal-documents">
        <SectionHeading title="Личные документы" />
        <p className="ep-empty-inline">Документов пока нет</p>
      </section>
    </>
  );
}
function Onboarding({
  tasks,
  act,
  busy,
  open,
}: {
  tasks: EmployeeTask[];
  act: Act;
  busy: boolean;
  open: (value: ModalState) => void;
}) {
  const { user } = useAuth();
  const items = tasks.filter((task) => task.category === "onboarding");
  const completed = items.filter((task) => task.completed).length;
  return (
    <>
      <div className="ep-steps">
        <div className="ep-onboarding-progress">
          <div>
            <h2>Первые шаги</h2>
            <span>
              {completed} из {items.length} шагов
            </span>
          </div>
          <progress
            max={items.length || 1}
            value={completed}
            aria-label="Прогресс знакомства с кабинетом"
          />
        </div>
        <div>
          {items.map((task) => (
            <section
              className="ep-onboarding-step"
              data-done={task.completed}
              key={task.id}
            >
              <div>
                <TaskRow task={task} act={act} busy={busy} />
                {task.completed ? (
                  <span className="ep-step-done">Выполнено</span>
                ) : task.material && employeeAllowed(user, "documents") ? (
                  <Link className="ep-inline-link" to="/employee-pilot/documents?view=read">К материалам</Link>
                ) : task.id === "profile" &&
                  employeeAllowed(user, "profile") ? (
                  <Link className="ep-inline-link" to="/employee-pilot/profile">
                    Открыть профиль
                  </Link>
                ) : task.id === "handbook" &&
                  employeeAllowed(user, "documents") ? (
                  <button
                    className="ep-text-button"
                    onClick={() => open({ kind: "document", id: "welcome" })}
                  >
                    Открыть памятку
                  </button>
                ) : task.id === "first-request" &&
                  employeeAllowed(user, "leave") ? (
                  <button
                    className="ep-text-button"
                    onClick={() => open({ kind: "request", type: "annual" })}
                  >
                    Создать заявку
                  </button>
                ) : null}
              </div>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
function Profile({
  profile,
  directory,
  name,
  login,
  act,
  busy,
}: {
  profile: EmployeeProfile;
  directory?: EmployeeState["directory"];
  name: string;
  login: string;
  act: Act;
  busy: boolean;
}) {
  const initial = {
    display_name: profile.display_name || name,
    contact_email:
      profile.contact_email ||
      (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login) ? login : ""),
    phone: profile.phone,
    location: profile.location,
  };
  const work = [
    ["Отдел", directory?.department],
    [
      "Дата выхода",
      directory?.start_date ? previewDate(directory.start_date) : "",
    ],
    ["Занятость", directory?.employment],
    ["Telegram", directory?.telegram ? "@" + directory.telegram : ""],
  ].filter(([, value]) => value);
  const [draft, setDraft] = useState<Partial<EmployeeProfile>>({});
  const values = { ...initial, ...draft };
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (
      await act({ action: "profile_update", ...values }, "Контакты сохранены")
    )
      setDraft({});
  };
  return (
    <form className="ep-profile-form" onSubmit={(e) => void submit(e)}>
      <div className="ep-profile-identity">
        <PilotAvatar size={64} />
        <div>
          <strong>{values.display_name || name || login}</strong>
          {directory?.title && <span>{directory.title}</span>}
          <small>Логин · {login}</small>
        </div>
        <PilotAvatarPicker
          value={profile.avatar_handle || ""}
          disabled={busy}
          onChange={(avatar_handle) =>
            act({ action: "avatar_update", avatar_handle }, "Фото обновлено")
          }
        />
      </div>
      {work.length > 0 && (
        <dl className="ep-employment">
          {work.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <h2>Контакты</h2>
      <div className="ep-form-grid">
        <Field label="Имя и фамилия">
          <input
            name="display_name"
            disabled={busy}
            value={values.display_name}
            maxLength={120}
            required
            onChange={(e) =>
              setDraft({ ...draft, display_name: e.target.value })
            }
          />
        </Field>
        <Field label="Электронная почта">
          <input
            type="email"
            name="contact_email"
            placeholder="Необязательно"
            disabled={busy}
            value={values.contact_email}
            maxLength={254}
            onChange={(e) =>
              setDraft({ ...draft, contact_email: e.target.value })
            }
          />
        </Field>
        <Field label="Телефон">
          <input
            type="tel"
            name="phone"
            disabled={busy}
            value={values.phone}
            maxLength={80}
            onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
          />
        </Field>
        <Field label="Город / страна">
          <input
            name="location"
            disabled={busy}
            value={values.location}
            maxLength={160}
            onChange={(e) => setDraft({ ...draft, location: e.target.value })}
          />
        </Field>
      </div>
      <div className="ep-form-footer">
        {directory &&
          (
            ["phone", "contact_email", "location", "display_name"] as const
          ).some(
            (key) => !!directory[key] && directory[key] !== values[key],
          ) && (
            <button
              type="button"
              className="ep-text-button ep-restore"
              disabled={busy}
              onClick={() =>
                setDraft({
                  display_name: directory.display_name || values.display_name,
                  phone: directory.phone || values.phone,
                  location: directory.location || values.location,
                  contact_email:
                    directory.contact_email || values.contact_email,
                })
              }
            >
              Вернуть данные из реестра
            </button>
          )}
        <button
          type="submit"
          className="ep-button ep-button--primary"
          disabled={busy || !values.display_name.trim()}
        >
          {busy ? "Сохранение…" : "Сохранить"}
        </button>
        {dirty && (
          <button
            type="button"
            className="ep-text-button"
            disabled={busy}
            onClick={() => setDraft({})}
          >
            Сбросить изменения
          </button>
        )}
      </div>
    </form>
  );
}
function RequestForm({
  type: initial,
  existing,
  act,
  busy,
  close,
}: {
  type: LeaveType;
  existing: EmployeeRequest[];
  act: Act;
  busy: boolean;
  close: () => void;
}) {
  const today = employeeToday();
  const [type, setType] = useState(initial);
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [comment, setComment] = useState("");
  const [half,setHalf]=useState(false);
  const [handover,plan]=useState("");
  const profile=useLeaveProfile(Number(start.slice(0,4)));
  const d=profile.data;
  const policy=d?.balance?d.policy:null;
  const halfDay=!!(policy?.half_days&&start===end&&half);
  const planned=type==="annual"||type==="unpaid";
  const days = calendarDayCount(start, end);
  const calc=days&&days<=366?requestedDays(d,start,end,halfDay):null;
  const overlap = existing.some(
    (item) =>
      (item.status === "pending" || item.status === "approved") &&
      item.start_date <= end &&
      item.end_date >= start,
  );
  const early = type === "annual" && d?.balance && calc?.first && calc.first < d.balance.eligible;
  const invalid = !days || days > 366 || overlap || !!early || profile.isLoading || calc?.days===0 || (!!policy&&!policy.enabled.includes(type));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (invalid || busy) return;
    if (
      await act(
        {
          action: "request_create",
          ...(halfDay?{half_day:true}:{}),
          ...(planned&&handover.trim()?{handover}:{}),
          type,
          start_date: start,
          end_date: end,
          comment,
        },
        "Заявка отправлена на согласование в HR",
      )
    )
      close();
  };
  return (
    <form onSubmit={(e) => void submit(e)}>
      <Field label="Тип отсутствия">
        <Select
          aria-label="Тип отсутствия"
          value={type}
          onChange={(e) => setType(e.target.value as LeaveType)}
        >
          {Object.entries(leaveTypes).map(([value, label]) => (
            <option key={value} disabled={!!policy&&!policy.enabled.includes(value as LeaveType)} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      <div className="ep-form-grid">
        <Field label="С">
          <StudioInput
            aria-label="Дата начала"
            type="date"
            required
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              if (end < e.target.value) setEnd(e.target.value);
            }}
          />
        </Field>
        <Field label="По">
          <StudioInput
            aria-label="Дата окончания"
            type="date"
            required
            min={start}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </Field>
      </div>
      {policy?.half_days&&start===end&&<label className="lp-check"><input type="checkbox" checked={half} onChange={e=>setHalf(e.target.checked)}/>Половина рабочего дня</label>}
      <div className="ep-duration">
        {calc?(calc.days===null?"По каждому году отдельно · проверьте условия обоих лет":calc.days?calc.days+" раб. дн. · выход "+previewDate(calc.returning):"В периоде нет рабочих дней"):days
          ? countLabel(
              days,
              "календарный день",
              "календарных дня",
              "календарных дней",
            )
          : "Проверьте период"}
      </div>
      {profile.isError && <p className="lp-notice" role="alert">Не удалось получить рабочий календарь. Дни проверим при отправке.</p>}
      {early && d?.balance && <p className="ep-form-error" role="alert">Отпуск доступен с {previewDate(d.balance.eligible)}.</p>}
      {policy && planned && !!calc?.days && (
        <p className="lp-notice">
          {calc.days <= 2
            ? "Срок подачи — за " + policy.short_notice + " раб. дн."
            : "Срок подачи — за " + (calc.days <= 5 ? policy.medium_notice : policy.long_notice) + " кал. дн."}
          {" "}Нужно письменное подтверждение руководителя.
          {calc.days > policy.consecutive && " Длительный отпуск согласуйте отдельно."}
        </p>
      )}
      {policy&&planned&&<Field label="План передачи дел"><textarea required rows={2} maxLength={2000} placeholder="Кто примет задачи и что нужно закончить" value={handover} onChange={e=>plan(e.target.value)}/></Field>}
      {type === "sick" && <p className="lp-notice">
        Предупредите руководителя до начала работы или при первой возможности.
        {policy && calc?.days && calc.days > policy.certificate ? " Могут запросить подтверждение болезни." : ""}
      </p>}
      {policy&&type==="other"&&<p>Укажите договорённость о переносе часов или выходном. Для списания отпуска выберите «Отпуск».</p>}
      <Field label="Комментарий">
        <textarea
          value={comment}
          maxLength={2000}
          rows={3}
          placeholder="Необязательно"
          onChange={(e) => setComment(e.target.value)}
        />
      </Field>
      {overlap && (
        <p className="ep-form-error" role="alert">
          На эти даты уже есть заявка на рассмотрении или одобренная заявка
        </p>
      )}
      {days > 366 && (
        <p className="ep-form-error" role="alert">
          Максимальный период — 366 календарных дней
        </p>
      )}
      <div className="ep-form-footer">
        <button
          type="button"
          className="ep-button"
          disabled={busy}
          onClick={close}
        >
          Отмена
        </button>
        <button
          type="submit"
          className="ep-button ep-button--primary"
          disabled={busy || invalid}
        >
          {busy ? "Отправка…" : "Отправить заявку"}
        </button>
      </div>
    </form>
  );
}
function DocumentDetail({
  item,
  act,
  busy,
}: {
  item: EmployeeDocument;
  act: Act;
  busy: boolean;
}) {
  return (
    <>
      <article className="ep-document-content">
        {item.content.split(/\n\n/).map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </article>
      <div className="ep-form-footer">
        {item.acknowledged_at ? (
          <span className="ep-acknowledged">
            <CheckCircle2 size={16} />
            Прочитано {previewDate(item.acknowledged_at, true)}
          </span>
        ) : (
          <button
            className="ep-button ep-button--primary"
            disabled={busy}
            onClick={() =>
              void act(
                { action: "document_ack", document_id: item.id },
                "Документ отмечен прочитанным",
              )
            }
          >
            Ознакомился
          </button>
        )}
      </div>
    </>
  );
}

const CorporateDocuments=corpLazy(()=>import("../components/CorporateDocuments"));
