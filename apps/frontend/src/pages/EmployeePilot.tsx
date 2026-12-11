import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  List,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { ApiError, errorMessage, request } from "../lib/api";
import { useAuth } from "../lib/auth";
import Select from "../components/Select";
import { monthDays, previewDate } from "../lib/hrPreview";
import {
  calendarDayCount,
  countLabel,
  employeeTitles,
  employeeToday,
  isEmployeeSection,
  leaveTypes,
  requestStatuses,
  type EmployeeAction,
  type EmployeeDocument,
  type EmployeeProfile,
  type EmployeeRequest,
  type EmployeeSection,
  type EmployeeState,
  type EmployeeTask,
  type LeaveType,
  type RequestStatus,
} from "../lib/employeePilot";
import "./employee-pilot.css";

type Act = (action: EmployeeAction, message?: string) => Promise<boolean>;
type ModalState =
  | { kind: "request"; type: LeaveType }
  | { kind: "task" }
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
  return <Workspace key={`${user?.id}-${section}`} section={section} />;
}
function Workspace({ section }: { section: EmployeeSection }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const queryKey = ["employee-pilot", user?.id];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      request<EmployeeState>("/employee-pilot", { signal }),
    enabled: user?.employee_pilot_enabled === true,
    staleTime: 15_000,
    retry: 1,
  });
  const [modal, setModal] = useState<ModalState>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reviewMode, setReviewMode] = useState(false);
  const mutation = useMutation({
    mutationFn: (action: EmployeeAction) => {
      const current = client.getQueryData<EmployeeState>(queryKey);
      if (!current) throw new Error("Сначала загрузите личный кабинет");
      return request<EmployeeState>("/employee-pilot/actions", {
        method: "POST",
        body: JSON.stringify({ revision: current.revision, ...action }),
      });
    },
    onSuccess: (state) => client.setQueryData(queryKey, state),
  });
  const act: Act = async (action, message = "Сохранено") => {
    if (mutation.isPending) return false;
    setError("");
    setNotice("");
    try {
      await mutation.mutateAsync(action);
      setNotice(message);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await query.refetch();
        setError(errorMessage(e));
      } else setError(errorMessage(e));
      return false;
    }
  };
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  const open = (value: ModalState) => {
    setError("");
    setModal(value);
  };
  const close = () => {
    if (!mutation.isPending) {
      setModal(null);
      setError("");
    }
  };
  if (user?.employee_pilot_enabled !== true)
    return (
      <div className="ep-workspace">
        <p>Личный кабинет недоступен</p>
      </div>
    );
  const state = query.data;
  const common = { act, busy: mutation.isPending };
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
        <h1 id="ep-page-title">{employeeTitles[section]}</h1>
        <span
          className="ep-pilot"
          title="Личный тестовый кабинет. Заявки сохраняются в Estimate и не отправляются в рабочий HR."
        >
          Пилот
        </span>
        <div className="ep-header-actions">
          {section === "leave" && (
            <button
              className={`ep-text-button${reviewMode ? " is-active" : ""}`}
              aria-pressed={reviewMode}
              onClick={() => setReviewMode((value) => !value)}
            >
              Тест согласования
            </button>
          )}
          {section === "tasks" && state && (
            <button
              className="ep-button ep-button--primary"
              onClick={() => open({ kind: "task" })}
            >
              <Plus size={16} />
              Новая задача
            </button>
          )}
          {(section === "overview" || section === "leave") && state && (
            <button
              className="ep-button ep-button--primary"
              onClick={() => open({ kind: "request", type: "annual" })}
            >
              <Plus size={16} />
              Создать заявку
            </button>
          )}
        </div>
      </header>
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
      {query.isLoading ? (
        <p className="ep-loading" role="status">
          Загрузка…
        </p>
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
          {section === "overview" && (
            <Overview state={state} {...common} open={open} />
          )}
          {section === "leave" && (
            <Leave state={state} open={open} reviewMode={reviewMode} />
          )}
          {section === "tasks" && (
            <Tasks
              tasks={state.tasks}
              {...common}
              create={() => open({ kind: "task" })}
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
              name={user.name || ""}
              login={user.email}
              {...common}
            />
          )}
        </>
      ) : null}
      {modal?.kind === "request" && (
        <Dialog
          title="Новая заявка"
          close={close}
          busy={mutation.isPending}
          error={error}
        >
          <RequestForm
            type={modal.type}
            {...common}
            close={close}
            existing={state?.requests || []}
          />
        </Dialog>
      )}
      {modal?.kind === "task" && (
        <Dialog
          title="Новая задача"
          close={close}
          busy={mutation.isPending}
          error={error}
        >
          <TaskForm {...common} close={close} />
        </Dialog>
      )}
      {selectedRequest && (
        <Dialog
          title={leaveTypes[selectedRequest.type]}
          close={close}
          busy={mutation.isPending}
          error={error}
        >
          <RequestDetail
            item={selectedRequest}
            {...common}
            reviewMode={reviewMode}
          />
        </Dialog>
      )}
      {selectedDocument && (
        <Dialog
          title={selectedDocument.title}
          close={close}
          busy={mutation.isPending}
          error={error}
        >
          <DocumentDetail item={selectedDocument} {...common} />
        </Dialog>
      )}
    </section>
  );
}
function Status({ status }: { status: RequestStatus }) {
  return (
    <span className={`ep-status ep-status--${status}`}>
      <i />
      {requestStatuses[status]}
    </span>
  );
}
function Metric({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="ep-metric">
      <strong>
        {typeof value === "number" ? value.toLocaleString("ru-RU") : value}
      </strong>
      <span>{label}</span>
    </div>
  );
}
function Overview({
  state,
  open,
  act,
  busy,
}: {
  state: EmployeeState;
  open: (value: ModalState) => void;
  act: Act;
  busy: boolean;
}) {
  const pending = state.requests.filter((item) => item.status === "pending");
  const tasks = state.tasks.filter((task) => !task.completed);
  const unread = state.documents.filter((item) => !item.acknowledged_at);
  return (
    <>
      <div className="ep-metrics">
        <Metric label="Заявок на рассмотрении" value={pending.length} />
        <Metric label="Открытых задач" value={tasks.length} />
        <Metric label="Документов к прочтению" value={unread.length} />
      </div>
      <div className="ep-shortcuts">
        <button onClick={() => open({ kind: "request", type: "annual" })}>
          <CalendarDays size={17} />
          Запросить отпуск
          <ArrowUpRight size={15} />
        </button>
        <button onClick={() => open({ kind: "request", type: "sick" })}>
          <Plus size={17} />
          Сообщить о больничном
          <ArrowUpRight size={15} />
        </button>
        <button onClick={() => open({ kind: "task" })}>
          <List size={17} />
          Добавить задачу
          <ArrowUpRight size={15} />
        </button>
      </div>
      <div className="ep-overview-grid">
        <section>
          <SectionHeading title="Мои заявки" href="leave" label="Все заявки" />
          <RequestsTable
            items={state.requests.slice(0, 5)}
            open={(id) => open({ kind: "request_detail", id })}
          />
        </section>
        <section>
          <SectionHeading
            title="Ближайшие задачи"
            href="tasks"
            label="Все задачи"
          />
          {tasks.length ? (
            tasks
              .slice(0, 5)
              .map((task) => (
                <TaskRow key={task.id} task={task} act={act} busy={busy} />
              ))
          ) : (
            <p className="ep-empty-inline">Все задачи выполнены</p>
          )}
        </section>
      </div>
      <section className="ep-activity">
        <SectionHeading title="Последние действия" />
        {state.activity.length ? (
          <ol>
            {state.activity.slice(0, 6).map((item) => (
              <li key={item.id}>
                <span>{item.title}</span>
                <time>{previewDate(item.created_at, true)}</time>
              </li>
            ))}
          </ol>
        ) : (
          <p className="ep-empty-inline">
            Здесь появятся ваши заявки и выполненные действия
          </p>
        )}
      </section>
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
      {href && (
        <Link to={`/employee-pilot/${href}`}>
          {label}
          <ArrowUpRight size={14} />
        </Link>
      )}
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
      <table className="ep-table">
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
              <td>
                {previewDate(item.start_date)}
                {item.end_date !== item.start_date &&
                  ` — ${previewDate(item.end_date)}`}
              </td>
              <td className="ep-number" title="Календарные дни">
                {item.days}
              </td>
              <td>
                <Status status={item.status} />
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
  reviewMode,
}: {
  state: EmployeeState;
  open: (value: ModalState) => void;
  reviewMode: boolean;
}) {
  const [view, setView] = useState<"list" | "calendar">("list");
  const [status, setStatus] = useState("");
  const items = state.requests.filter(
    (item) => !status || item.status === status,
  );
  return (
    <>
      {reviewMode && (
        <div className="ep-review-banner">
          <strong>Тест HR</strong>
          <span>
            Открой заявку для одобрения или отказа. Изменяются только заявки
            пилота.
          </span>
        </div>
      )}
      <div className="ep-metrics ep-metrics--small">
        <Metric
          label="На рассмотрении"
          value={
            state.requests.filter((item) => item.status === "pending").length
          }
        />
        <Metric
          label="Одобрено"
          value={
            state.requests.filter((item) => item.status === "approved").length
          }
        />
        <Metric label="Всего заявок" value={state.requests.length} />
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
            onClick={() => setView("calendar")}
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
            {Object.entries(requestStatuses).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {view === "list" ? (
        <>
          <RequestsTable
            items={items}
            open={(id) => open({ kind: "request_detail", id })}
          />
          {!state.requests.length && (
            <button
              className="ep-text-button"
              onClick={() => open({ kind: "request", type: "annual" })}
            >
              Создать первую заявку <ArrowUpRight size={14} />
            </button>
          )}
        </>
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
function Tasks({
  tasks,
  act,
  busy,
  create,
}: {
  tasks: EmployeeTask[];
  act: Act;
  busy: boolean;
  create: () => void;
}) {
  const [view, setView] = useState("open");
  const [search, setSearch] = useState("");
  const filtered = tasks.filter(
    (task) =>
      (view === "all" || (view === "done") === task.completed) &&
      task.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
  return (
    <>
      <div className="ep-toolbar">
        <div className="ep-tabs" aria-label="Фильтр задач">
          {[
            ["open", "Открытые"],
            ["done", "Выполненные"],
            ["all", "Все"],
          ].map(([value, label]) => (
            <button
              key={value}
              aria-pressed={view === value}
              onClick={() => setView(value)}
            >
              {label}
              <span>
                {
                  tasks.filter(
                    (task) =>
                      value === "all" || (value === "done") === task.completed,
                  ).length
                }
              </span>
            </button>
          ))}
        </div>
        <label className="ep-search">
          <Search size={15} />
          <input
            aria-label="Поиск задачи"
            placeholder="Поиск задачи"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>
      <div className="ep-task-list">
        {filtered.length ? (
          filtered.map((task) => (
            <TaskRow key={task.id} task={task} act={act} busy={busy} />
          ))
        ) : (
          <div className="ep-empty">
            <p>
              {search
                ? "Задачи не найдены"
                : view === "done"
                  ? "Выполненных задач пока нет"
                  : "Открытых задач нет"}
            </p>
            {!search && view !== "done" && (
              <button className="ep-text-button" onClick={create}>
                Добавить задачу
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
function TaskRow({
  task,
  act,
  busy,
}: {
  task: EmployeeTask;
  act: Act;
  busy: boolean;
}) {
  const overdue =
    !!task.due_date && task.due_date < employeeToday() && !task.completed;
  return (
    <div className={`ep-task${task.completed ? " is-completed" : ""}`}>
      <label>
        <input
          type="checkbox"
          checked={task.completed}
          disabled={busy}
          aria-label={`Выполнено: ${task.title}`}
          onChange={(e) =>
            void act(
              {
                action: "task_set",
                task_id: task.id,
                completed: e.target.checked,
              },
              e.target.checked
                ? "Задача выполнена"
                : "Задача возвращена в работу",
            )
          }
        />
        <span>{task.title}</span>
      </label>
      <span className="ep-task-category">
        {task.category === "onboarding" ? "Старт кабинета" : "Личная"}
      </span>
      {task.due_date && (
        <time className={overdue ? "ep-overdue" : undefined}>
          {previewDate(task.due_date)}
        </time>
      )}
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
  return (
    <>
      <SectionHeading title="Памятки пилота" />
      <div className="ep-documents">
        {documents.map((item) => (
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
                  ? `Прочитано ${previewDate(item.acknowledged_at)}`
                  : "К прочтению"}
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
      <section className="ep-personal-documents">
        <SectionHeading title="Личные документы" />
        <p className="ep-empty-inline">
          Личные документы ещё не привязаны к аккаунту
        </p>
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
  const items = tasks.filter((task) => task.category === "onboarding");
  const completed = items.filter((task) => task.completed).length;
  return (
    <>
      <div className="ep-onboarding-progress">
        <div>
          <h2>Знакомство с кабинетом</h2>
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
        {items.map((task, index) => (
          <section className="ep-onboarding-step" key={task.id}>
            <span
              className={`ep-step-number${task.completed ? " is-done" : ""}`}
            >
              {task.completed ? <Check size={16} /> : index + 1}
            </span>
            <div>
              <TaskRow task={task} act={act} busy={busy} />
              {task.id === "profile" ? (
                <Link className="ep-inline-link" to="/employee-pilot/profile">
                  Открыть профиль <ArrowUpRight size={14} />
                </Link>
              ) : task.id === "handbook" ? (
                <button
                  className="ep-text-button"
                  onClick={() => open({ kind: "document", id: "welcome" })}
                >
                  Открыть памятку <ArrowUpRight size={14} />
                </button>
              ) : task.id === "first-request" ? (
                <button
                  className="ep-text-button"
                  onClick={() => open({ kind: "request", type: "annual" })}
                >
                  Создать заявку <ArrowUpRight size={14} />
                </button>
              ) : null}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
function Profile({
  profile,
  name,
  login,
  act,
  busy,
}: {
  profile: EmployeeProfile;
  name: string;
  login: string;
  act: Act;
  busy: boolean;
}) {
  const initial = { ...profile, display_name: profile.display_name || name };
  const [values, setValues] = useState(initial);
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    await act({ action: "profile_update", ...values }, "Контакты сохранены");
  };
  return (
    <form className="ep-profile-form" onSubmit={(e) => void submit(e)}>
      <div className="ep-profile-identity">
        <span>
          {(values.display_name || name || login)
            .split(/\s+/)
            .slice(0, 2)
            .map((value) => value[0])
            .join("")
            .toUpperCase()}
        </span>
        <div>
          <strong>{values.display_name || name || login}</strong>
          <small>Логин: {login}</small>
        </div>
      </div>
      <div className="ep-form-grid">
        <Field label="Имя и фамилия">
          <input
            name="display_name"
            value={values.display_name}
            maxLength={160}
            required
            onChange={(e) =>
              setValues({ ...values, display_name: e.target.value })
            }
          />
        </Field>
        <Field label="Контактный email">
          <input
            type="email"
            name="contact_email"
            value={values.contact_email}
            maxLength={254}
            onChange={(e) =>
              setValues({ ...values, contact_email: e.target.value })
            }
          />
        </Field>
        <Field label="Телефон">
          <input
            type="tel"
            name="phone"
            value={values.phone}
            maxLength={80}
            onChange={(e) => setValues({ ...values, phone: e.target.value })}
          />
        </Field>
        <Field label="Город / страна">
          <input
            name="location"
            value={values.location}
            maxLength={160}
            onChange={(e) => setValues({ ...values, location: e.target.value })}
          />
        </Field>
      </div>
      <div className="ep-form-footer">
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
            onClick={() => setValues(initial)}
          >
            Сбросить изменения
          </button>
        )}
      </div>
    </form>
  );
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="ep-field">
      <span>{label}</span>
      {children}
    </label>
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
  const days = calendarDayCount(start, end);
  const overlap = existing.some(
    (item) =>
      (item.status === "pending" || item.status === "approved") &&
      item.start_date <= end &&
      item.end_date >= start,
  );
  const invalid = !days || days > 366 || overlap;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (invalid || busy) return;
    if (
      await act(
        {
          action: "request_create",
          type,
          start_date: start,
          end_date: end,
          comment,
        },
        "Заявка отправлена на тестовое согласование",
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
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      <div className="ep-form-grid">
        <Field label="С">
          <input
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
          <input
            aria-label="Дата окончания"
            type="date"
            required
            min={start}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </Field>
      </div>
      <div className="ep-duration">
        {days
          ? countLabel(
              days,
              "календарный день",
              "календарных дня",
              "календарных дней",
            )
          : "Проверьте период"}
      </div>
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
        <span className="ep-form-note">
          Тестовая заявка · без уведомлений HR
        </span>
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
function TaskForm({
  act,
  busy,
  close,
}: {
  act: Act;
  busy: boolean;
  close: () => void;
}) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || busy) return;
    if (
      await act(
        { action: "task_create", title: title.trim(), due_date: due || null },
        "Задача добавлена",
      )
    )
      close();
  };
  return (
    <form onSubmit={(e) => void submit(e)}>
      <Field label="Название задачи">
        <input
          autoFocus
          required
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Field label="Срок — необязательно">
        <input
          type="date"
          value={due}
          onChange={(e) => setDue(e.target.value)}
        />
      </Field>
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
          disabled={busy || !title.trim()}
        >
          {busy ? "Сохранение…" : "Добавить"}
        </button>
      </div>
    </form>
  );
}
function RequestDetail({
  item,
  act,
  busy,
  reviewMode,
}: {
  item: EmployeeRequest;
  act: Act;
  busy: boolean;
  reviewMode: boolean;
}) {
  const [comment, setComment] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  return (
    <>
      <div className="ep-request-status">
        <Status status={item.status} />
      </div>
      <dl className="ep-details">
        <div>
          <dt>Период</dt>
          <dd>
            {previewDate(item.start_date)} — {previewDate(item.end_date)}
          </dd>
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
            <dt>Решение в пилоте</dt>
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
        (reviewMode ? (
          <section className="ep-review-controls">
            <h3>Тест согласования HR</h3>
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
                    "Заявка отклонена в пилоте",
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
                    "Заявка одобрена в пилоте",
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
function Dialog({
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
      aria-labelledby="ep-dialog-title"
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
        <h2 id="ep-dialog-title">{title}</h2>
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
