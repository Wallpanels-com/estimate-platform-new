import { useState, type FormEvent } from "react";
import { CheckCircle2, Flag, Pencil, Search } from "lucide-react";
import { Field } from "./EmployeeRequestDialog";
import {
  employeeToday,
  type EmployeeTask,
  type TaskPriority,
} from "../lib/employeePilot";
import {
  groupedTasks,
  planningDays,
  priorities,
  priorityLabel,
  type GroupBy,
} from "../lib/employeeTasks";
import type { EmployeeAct as Act } from "../lib/useEmployeePilot";
import { previewDate } from "../lib/hrPreview";
import "./employee-tasks.css";

type Common = { act: Act; busy: boolean };
type Edit = (task: EmployeeTask) => void;

export function Tasks({
  tasks,
  act,
  busy,
  edit,
}: Common & { tasks: EmployeeTask[]; edit: Edit }) {
  const [view, setView] = useState("open");
  const [search, setSearch] = useState("");
  const [groupBy, setGroupBy] = useState<GroupBy>("date");
  const needle = search.trim().toLocaleLowerCase();
  const filtered = tasks.filter(
    (task) =>
      (view === "all" || (view === "done") === task.completed) &&
      task.title.toLocaleLowerCase().includes(needle),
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
        <label className="ep-search">
          <Search size={15} />
          <input
            aria-label="Поиск задачи"
            placeholder="Поиск задачи"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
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
                  : "Задач пока нет"}
            {needle && (
              <button className="ep-text-button" onClick={() => setSearch("")}>
                Сбросить поиск
              </button>
            )}
          </div>
        )}
      </div>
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
  const overdue = !!task.due_date && task.due_date < today && !task.completed;
  const priority = task.priority ?? "normal";
  const checkbox = (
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
          e.target.checked ? "Задача выполнена" : "Задача возвращена в работу",
        )
      }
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
      {edit && !task.completed ? (
        <>
          {checkbox}
          <button
            className="ept-edit"
            disabled={busy}
            onClick={() => edit(task)}
            aria-label={`Изменить задачу ${task.title}`}
          >
            <span>{task.title}</span>
            <span className="ep-task-category">
              {task.category === "onboarding" ? "Адаптация" : "Личная"}
            </span>
            {flag}
            {date || <span className="ept-no-date">Без срока</span>}
            <Pencil size={14} aria-hidden="true" />
          </button>
        </>
      ) : (
        <>
          <label>
            {checkbox}
            <span>{task.title}</span>
          </label>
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
    </div>
  );
}

export function TaskForm({
  act,
  busy,
  close,
  task,
}: Common & { close: () => void; task?: EmployeeTask }) {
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
    title.trim() === task.title &&
    due === (task.due_date || "") &&
    priority === (task.priority || "normal");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || busy || unchanged) return;
    if (
      await act(
        {
          ...(task
            ? { action: "task_update" as const, task_id: task.id }
            : { action: "task_create" as const }),
          title: title.trim(),
          due_date: due || null,
          priority,
        },
        task ? "Задача обновлена" : "Задача добавлена",
      )
    )
      close();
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
          disabled={busy || !title.trim() || unchanged}
        >
          {busy ? "Сохранение…" : task ? "Сохранить" : "Добавить"}
        </button>
      </div>
    </form>
  );
}
