import { TaskBoard, samples } from "./TaskBoard";
import { useAuth } from "../lib/auth";
import { useQuery } from "@tanstack/react-query";
import { request } from "../lib/api";
import { Columns3, List, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { CheckCircle2, Flag, Pencil, Search } from "lucide-react";
import Select from "./Select";
import { Field, Dialog } from "./EmployeeRequestDialog";
import {
  employeeToday,
  type EmployeeTask,
  type TaskPriority,
  type TaskAssignments,
} from "../lib/employeePilot";
import {
  groupedTasks,
  planningDays,
  priorities,
  priorityLabel,
  type GroupBy,
} from "../lib/employeeTasks";
import type { EmployeeAct as Act } from "../lib/useEmployeePilot";
import { previewDate, previewInitials } from "../lib/hrPreview";
import "./employee-tasks.css";

type Common = { act: Act; busy: boolean };
type Edit = (task: EmployeeTask) => void;

function useColleaguePhotos(enabled: boolean) {
  const { user } = useAuth();
  const { data: photos } = useQuery({
    queryKey: ["assignment-photos", user?.id],
    queryFn: ({ signal }) =>
      request<Record<string, string>>("/employee-pilot/assignments/photos", {
        signal,
      }),
    enabled,
    retry: false,
    staleTime: 300000,
  });
  return photos;
}

export function Tasks({
  tasks: allTasks,
  outgoing,
  setOutgoing,
  act,
  busy,
  edit,
}: Common & {
  tasks: EmployeeTask[];
  edit: Edit;
  outgoing: boolean;
  setOutgoing: (value: boolean) => void;
}) {
  const { user } = useAuth();
  useColleaguePhotos(outgoing);
  const key = "estimate.board." + user?.id;
  const [board, setBoard] = useState(
    () => localStorage.getItem(key) !== "list",
  );
  const [demo, setDemo] = useState(
    () =>
      !!user?.can_manage_access &&
      localStorage.getItem(key + ".examples") !== "off",
  );
  const [examples, setExamples] = useState(() =>
    [...samples(false), ...samples(true)].map((t) => {
      const saved = localStorage.getItem(key + "." + t.id);
      return saved
        ? {
            ...t,
            completed: saved === "done",
            in_progress: saved === "doing",
            completed_at: saved === "done" ? new Date().toISOString() : null,
          }
        : t;
    }),
  );
  const visible =
    demo && board
      ? [
          ...allTasks,
          ...examples.filter(
            (t) => localStorage.getItem(key + "." + t.id) !== "removed",
          ),
        ]
      : allTasks;
  const own = visible.filter((t) => !t.outgoing);
  const sent = visible.filter((t) => t.outgoing);
  const tasks = outgoing ? sent : own;
  const [view, setView] = useState("open");
  const [search, setSearch] = useState("");
  const [groupBy, setGroupBy] = useState<GroupBy>("date");
  const needle = search.trim().toLocaleLowerCase();
  const matches = (task: EmployeeTask) =>
    [task.title, task.peer].some((field) =>
      field?.toLocaleLowerCase().includes(needle),
    );
  const filtered = tasks.filter(
    (task) =>
      (view === "all" || (view === "done") === task.completed) && matches(task),
  );
  const today = employeeToday();
  const completed = tasks.filter((task) => task.completed).length;
  const groups = groupedTasks(filtered, groupBy, today);
  const tabs = [
    { value: "open", label: "Открытые", count: tasks.length - completed },
    { value: "done", label: "Выполненные", count: completed },
    { value: "all", label: "Все", count: tasks.length },
  ];
  return (
    <>
      <div className="kb-tools">
        <div className="ept-boxes" role="group" aria-label="Исполнители">
          <button aria-pressed={!outgoing} onClick={() => setOutgoing(false)}>
            У меня
            <span>{own.filter((t) => !t.completed).length}</span>
          </button>
          <button aria-pressed={outgoing} onClick={() => setOutgoing(true)}>
            Поручено коллегам
            <span>{sent.filter((t) => !t.completed).length}</span>
          </button>
        </div>
        {board && user?.can_manage_access && (
          <label className="kb-sample">
            <input
              type="checkbox"
              checked={demo}
              onChange={(e) => {
                setDemo(e.target.checked);
                localStorage.setItem(
                  key + ".examples",
                  e.target.checked ? "on" : "off",
                );
              }}
            />
            Примеры
          </label>
        )}
        <label className="ep-search">
          <Search size={15} />
          <input
            aria-label="Поиск задачи"
            placeholder="Задача или сотрудник"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="ept-segments" role="group" aria-label="Вид задач">
          <button
            aria-pressed={board}
            onClick={() => {
              setBoard(true);
              localStorage.setItem(key, "board");
            }}
          >
            <Columns3 size={15} />
            Доска
          </button>
          <button
            aria-pressed={!board}
            onClick={() => {
              setBoard(false);
              localStorage.setItem(key, "list");
            }}
          >
            <List size={15} />
            Список
          </button>
        </div>
      </div>
      {board ? (
        <TaskBoard
          outgoing={outgoing}
          tasks={tasks.filter(matches)}
          act={act}
          busy={busy}
          edit={edit}
          search={!!needle}
          removeExample={(id) => {
            localStorage.setItem(key + "." + id, "removed");
            setExamples((prev) => prev.filter((t) => t.id !== id));
          }}
          onExample={(next) => {
            setExamples((prev) =>
              prev.map((item) => (item.id === next.id ? next : item)),
            );
            localStorage.setItem(
              key + "." + next.id,
              next.completed ? "done" : next.in_progress ? "doing" : "todo",
            );
          }}
        />
      ) : (
        <>
          <div className="ep-toolbar ep-task-toolbar">
            <div className="ep-tabs" role="group" aria-label="Фильтр задач">
              {tabs.map(({ value, label, count }) => (
                <button
                  key={value}
                  aria-pressed={view === value}
                  onClick={() => setView(value)}
                >
                  {label}
                  <span>{count}</span>
                </button>
              ))}
            </div>
            {view !== "done" && completed !== tasks.length && (
              <div
                className="ept-segments"
                role="group"
                aria-label="Группировка задач"
              >
                <button
                  aria-pressed={groupBy === "date"}
                  onClick={() => setGroupBy("date")}
                >
                  По сроку
                </button>
                <button
                  aria-pressed={groupBy === "priority"}
                  onClick={() => setGroupBy("priority")}
                >
                  По приоритету
                </button>
              </div>
            )}
          </div>
          <div className="ep-task-list">
            {groups.length ? (
              groups.map((group) => (
                <section
                  key={group.key}
                  className="ept-group"
                  data-group={group.key}
                >
                  <h2>
                    {group.title}
                    <span>{group.rows.length}</span>
                  </h2>
                  {group.rows.map((task) => (
                    <TaskRow
                      key={task.id}
                      task={task}
                      act={act}
                      busy={busy}
                      edit={edit}
                      today={today}
                    />
                  ))}
                </section>
              ))
            ) : (
              <div className="ept-empty" role="status">
                {needle ? <Search size={22} /> : <CheckCircle2 size={24} />}
                {needle
                  ? "Задачи не найдены"
                  : view === "done"
                    ? "Пока нет выполненных задач"
                    : completed
                      ? "Все задачи выполнены"
                      : outgoing
                        ? "Поручений пока нет"
                        : "Задач пока нет"}
                {needle && (
                  <button
                    className="ep-text-button"
                    onClick={() => setSearch("")}
                  >
                    Сбросить поиск
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function TaskRow({
  task,
  act,
  busy,
  edit,
  today = employeeToday(),
}: Common & { task: EmployeeTask; edit?: Edit; today?: string }) {
  const [removing, confirm] = useState(false);
  const overdue = !!task.due_date && task.due_date < today && !task.completed;
  const priority = task.priority ?? "normal";
  const shared = task.category === "assignment";
  const peer = shared && (
    <small className="ept-peer">
      {task.outgoing ? "Кому" : "От"} · {task.peer}
    </small>
  );
  const mark = (completed: boolean) =>
    void act(
      shared
        ? {
            action: "assignment_set",
            task_id: task.id,
            revision: task.revision!,
            completed,
          }
        : { action: "task_set", task_id: task.id, completed },
      completed ? "Задача выполнена" : "Задача возвращена в работу",
    );
  const checkbox = task.outgoing ? (
    <span className="ept-peer">
      {task.completed
        ? "Готово"
        : task.in_progress
          ? "В работе"
          : "К выполнению"}
    </span>
  ) : (
    <input
      type="checkbox"
      checked={task.completed}
      disabled={busy}
      aria-label={`Выполнено: ${task.title}`}
      onChange={(e) => mark(e.target.checked)}
    />
  );
  const date = task.due_date && (
    <time
      dateTime={task.due_date}
      className={overdue ? "ep-overdue" : undefined}
    >
      {task.due_date === today && !task.completed && !edit
        ? "Сегодня"
        : previewDate(task.due_date)}
    </time>
  );
  const flag = !task.completed && (edit || priority !== "normal") && (
    <span className="ept-priority" data-priority={priority}>
      <Flag size={13} aria-hidden="true" />
      {priorityLabel[priority]}
    </span>
  );
  return (
    <div className={`ep-task${task.completed ? " is-completed" : ""}`}>
      {edit && !task.completed && (!shared || task.outgoing) ? (
        <>
          {checkbox}
          <button
            className="ept-edit"
            disabled={busy}
            onClick={() => edit(task)}
            aria-label={`Изменить задачу ${task.title}`}
          >
            <span>
              {task.title}
              {peer}
            </span>
            <span className="ep-task-category">
              {shared
                ? "Поручено"
                : task.category === "onboarding"
                  ? "Адаптация"
                  : "Личная"}
            </span>
            {flag}
            {date || <span className="ept-no-date">Без срока</span>}
            <Pencil size={14} aria-hidden="true" />
          </button>
        </>
      ) : (
        <>
          {task.outgoing ? (
            <>
              <div className="ept-finished">
                {task.title}
                {peer}
              </div>
              {checkbox}
            </>
          ) : (
            <label>
              {checkbox}
              <span>
                {task.title}
                {peer}
              </span>
            </label>
          )}
          {flag}
          {task.completed && task.completed_at ? (
            <time dateTime={task.completed_at}>
              {previewDate(task.completed_at, true)}
            </time>
          ) : (
            date
          )}
        </>
      )}
      {edit && (task.outgoing || task.category === "personal") && (
        <>
          <button
            type="button"
            className="kb-delete"
            aria-label={"Удалить задачу " + task.title}
            disabled={busy}
            onClick={() => confirm(true)}
          >
            <Trash2 size={16} />
          </button>
          {removing && (
            <Dialog
              title="Удалить задачу?"
              error=""
              busy={busy}
              close={() => confirm(false)}
            >
              <p>{task.title}</p>
              {task.outgoing && <p>Поручение исчезнет у вас и исполнителя.</p>}
              <div className="kb-actions">
                <button
                  className="ep-button"
                  disabled={busy}
                  onClick={() => confirm(false)}
                >
                  Отмена
                </button>
                <button
                  className="ep-button kb-danger"
                  disabled={busy}
                  onClick={() => {
                    confirm(false);
                    void act(
                      task.outgoing
                        ? {
                            action: "assignment_delete",
                            task_id: task.id,
                            revision: task.revision!,
                          }
                        : { action: "task_delete", task_id: task.id },
                      "Задача удалена",
                    );
                  }}
                >
                  Подтвердить удаление
                </button>
              </div>
            </Dialog>
          )}
        </>
      )}
    </div>
  );
}

export function TaskForm({
  act,
  busy,
  close,
  task,
  people,
  requireColleague,
  onCreate,
}: Common & {
  close: () => void;
  task?: EmployeeTask;
  requireColleague?: boolean;
  people?: TaskAssignments["people"];
  onCreate: (sent: boolean) => void;
}) {
  const { user } = useAuth();
  const photos = useColleaguePhotos(!!user && (!task || !!task.outgoing));
  const [assignee, setAssignee] = useState(task?.assignee_id ?? "");
  const [newId] = useState(() => crypto.randomUUID());
  const invalidAssignee = assignee
    ? !people?.some((person) => person.id === assignee)
    : !!requireColleague;
  const [title, setTitle] = useState(task?.title ?? "");
  const [due, setDue] = useState(task?.due_date ?? "");
  const [priority, setPriority] = useState<TaskPriority>(
    task?.priority ?? "normal",
  );
  const days = planningDays(employeeToday());
  const shortcuts = [
    ["Сегодня", days.today],
    ["Завтра", days.tomorrow],
    ["Послезавтра", days.after],
    ["Без срока", ""],
  ];
  const unchanged =
    task &&
    assignee === (task.assignee_id || "") &&
    title.trim() === task.title &&
    due === (task.due_date || "") &&
    priority === (task.priority || "normal");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || busy || unchanged || invalidAssignee) return;
    const values = { title: title.trim(), due_date: due || null, priority };
    const saved = await act(
      assignee
        ? {
            action: "assignment_save",
            task_id: task?.id ?? newId,
            assignee_id: assignee,
            revision: task?.revision ?? 0,
            ...values,
          }
        : task
          ? { action: "task_update", task_id: task.id, ...values }
          : { action: "task_create", ...values },
      task
        ? "Задача обновлена"
        : assignee
          ? "Задача поручена · " + people?.find((p) => p.id === assignee)?.name
          : "Задача добавлена",
    );
    if (saved) {
      if (!task) onCreate(!!assignee);
      close();
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)}>
      {task?.category === "onboarding" ? (
        <p className="ept-step-name">{task.title}</p>
      ) : (
        <Field label="Название задачи">
          <input
            autoFocus
            required
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
      )}
      {(!task || task.outgoing) && (
        <Field label="Ответственный">
          <Select
            aria-label="Ответственный"
            className="assignee-select"
            renderIcon={(id, name) =>
              id && id !== "none" && people?.some((p) => p.id === id) ? (
                <span aria-hidden="true" className="assignee-avatar">
                  {photos?.[id] ? (
                    <img src={photos[id]} alt="" />
                  ) : (
                    previewInitials(name.split(" · ")[0])
                  )}
                </span>
              ) : null
            }
            value={assignee}
            onChange={(event) => setAssignee(event.target.value)}
          >
            {!task && (
              <option value="" disabled={requireColleague}>
                {requireColleague ? "Выберите сотрудника" : "Я"}
              </option>
            )}
            {assignee && invalidAssignee && (
              <option value={assignee} disabled>
                Выберите сотрудника
              </option>
            )}
            {people?.map((person) => (
              <option value={person.id} key={person.id}>
                {person.name}
              </option>
            ))}
            {!people?.length && (
              <option value="none" disabled>
                {people ? "Нет активных коллег" : "Список недоступен"}
              </option>
            )}
          </Select>
        </Field>
      )}
      <fieldset className="ept-priorities">
        <legend>Приоритет</legend>
        <div className="ept-segments">
          {priorities.map((level) => (
            <button
              key={level}
              type="button"
              aria-pressed={priority === level}
              data-priority={level}
              onClick={() => setPriority(level)}
            >
              <Flag size={14} aria-hidden="true" />
              {priorityLabel[level]}
            </button>
          ))}
        </div>
      </fieldset>
      <Field label="Срок">
        <input
          type="date"
          value={due}
          min="1900-01-01"
          max="2200-12-31"
          onChange={(e) => setDue(e.target.value)}
        />
      </Field>
      <div className="ept-shortcuts" role="group" aria-label="Выбрать срок">
        {shortcuts.map(([label, date]) => (
          <button
            key={label}
            type="button"
            aria-pressed={due === date}
            onClick={() => setDue(date)}
          >
            {label}
          </button>
        ))}
      </div>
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
          disabled={busy || !title.trim() || unchanged || invalidAssignee}
        >
          {busy
            ? "Сохранение…"
            : task
              ? "Сохранить"
              : assignee
                ? "Поручить"
                : "Добавить"}
        </button>
      </div>
    </form>
  );
}
