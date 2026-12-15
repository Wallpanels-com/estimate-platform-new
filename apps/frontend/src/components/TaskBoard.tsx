import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  pointerWithin,
} from "@dnd-kit/core";
import {
  CalendarDays,
  CheckCircle2,
  Circle,
  CircleDot,
  Flag,
  Trash2,
  Pencil,
  UserRound,
} from "lucide-react";
import { Dialog } from "./EmployeeRequestDialog";
import { employeeToday, type EmployeeTask } from "../lib/employeePilot";
import type { EmployeeAct } from "../lib/useEmployeePilot";
import { planningDays, byDeadline, priorityLabel } from "../lib/employeeTasks";
import { previewDate } from "../lib/hrPreview";
import "./task-board.css";

const columns = [
  { id: "todo", title: "К выполнению", Icon: Circle },
  { id: "doing", title: "В работе", Icon: CircleDot },
  { id: "done", title: "Готово", Icon: CheckCircle2 },
] as const;
type Stage = (typeof columns)[number]["id"];
type Card = EmployeeTask & { example?: boolean };
const stage = (t: Card): Stage =>
  t.completed ? "done" : t.in_progress ? "doing" : "todo";
function withStage(task: Card, to: Stage): Card {
  return {
    ...task,
    completed: to === "done",
    in_progress: to === "doing",
    completed_at: to === "done" ? new Date().toISOString() : null,
  };
}
const allowed = (task: Card, to: Stage) => !task.outgoing && stage(task) !== to;
const days = () => planningDays(employeeToday());

export function samples(outgoing: boolean): Card[] {
  const { today, tomorrow, after } = days();
  const rows: [string, Stage, Card["priority"], string, string?][] = outgoing
    ? [
        ["Собрать вопросы к интервью", "todo", "normal", tomorrow, "Анна"],
        ["Подготовить график отпусков", "doing", "urgent", today, "Алексей"],
        ["Обновить описание вакансии", "done", "low", today, "Анна"],
      ]
    : [
        ["Проверить макет презентации", "todo", "urgent", today],
        ["Подготовить план встречи", "todo", "normal", after],
        ["Сверить список проектов", "doing", "normal", tomorrow],
        ["Согласовать время встречи", "done", "low", today],
      ];
  return rows.map(([title, status, priority, due_date, peer], i) =>
    withStage(
      {
        title,
        id: "example-" + outgoing + "-" + i,
        priority,
        peer,
        example: true,
        outgoing,
        completed: false,
        category: outgoing ? "assignment" : "personal",
        due_date,
      },
      status,
    ),
  );
}

function Face({ task }: { task: Card }) {
  const date = task.due_date;
  const { today, tomorrow, after } = days();
  const due =
    date === today
      ? "Сегодня"
      : date === tomorrow
        ? "Завтра"
        : date === after
          ? "Послезавтра"
          : date
            ? previewDate(date)
            : "Без срока";
  const priority = task.priority ?? "normal";
  return (
    <>
      <span className="kb-meta">
        <span className="kb-priority" data-priority={priority}>
          <Flag size={13} />
          {priorityLabel[priority]}
        </span>
        {task.example ? (
          <span className="kb-demo">Пример</span>
        ) : task.category === "onboarding" ? (
          <span>Адаптация</span>
        ) : null}
      </span>
      <strong>{task.title}</strong>
      {task.peer && (
        <span className="kb-peer">
          <UserRound size={14} />
          {task.outgoing ? "Кому" : "От"} · {task.peer}
        </span>
      )}
      <span
        className="kb-date"
        data-late={!!date && date < today && !task.completed}
      >
        {task.completed ? (
          <CheckCircle2 size={15} />
        ) : (
          <CalendarDays size={15} />
        )}
        {task.completed
          ? task.completed_at
            ? "Выполнено · " + previewDate(task.completed_at)
            : "Выполнено"
          : (date && date < today ? "Просрочено · " : "") + due}
      </span>
    </>
  );
}
function Tile({
  task,
  open,
  busy,
}: {
  task: Card;
  open: () => void;
  busy: boolean;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: task.id,
    disabled: busy || task.outgoing,
  });
  return (
    <button
      type="button"
      className="kb-card"
      ref={setNodeRef}
      {...(!task.outgoing ? attributes : {})}
      {...listeners}
      data-outgoing={!!task.outgoing}
      aria-label={task.title}
      aria-haspopup="dialog"
      data-dragging={isDragging}
      onClick={open}
    >
      <Face task={task} />
    </button>
  );
}
function Lane({
  col,
  items,
  moving,
  open,
  busy,
  search,
}: {
  col: (typeof columns)[number];
  items: Card[];
  moving?: Card;
  open: (id: string) => void;
  busy: boolean;
  search: boolean;
}) {
  const [limit, more] = useState(10);
  const done = col.id === "done";
  const disabled = !!moving && !allowed(moving, col.id);
  const { setNodeRef, isOver } = useDroppable({ id: col.id, disabled });
  return (
    <section
      ref={setNodeRef}
      className="kb-lane"
      data-stage={col.id}
      data-over={isOver}
      aria-label={col.title}
    >
      <h2>
        <col.Icon size={17} />
        {col.title}
        <span>{items.length}</span>
      </h2>
      {(done ? items.slice(0, limit) : items).map((task) => (
        <Tile
          key={task.id}
          task={task}
          busy={busy}
          open={() => open(task.id)}
        />
      ))}
      {done && items.length > 10 && (
        <div className="kb-more">
          {limit < items.length && (
            <button type="button" onClick={() => more(limit + 10)}>
              Показать ещё {Math.min(10, items.length - limit)}
            </button>
          )}
          {limit > 10 && (
            <button type="button" onClick={() => more(10)}>
              Свернуть
            </button>
          )}
        </div>
      )}
      {!items.length && !moving?.outgoing && (
        <div className="kb-blank">
          {search
            ? "Нет совпадений"
            : moving && !disabled
              ? "Перенесите сюда"
              : "Нет задач"}
        </div>
      )}
    </section>
  );
}

export function TaskBoard({
  outgoing,
  tasks,
  act,
  edit,
  busy,
  search,
  removeExample,
  onExample,
}: {
  tasks: Card[];
  act: EmployeeAct;
  edit: (task: EmployeeTask) => void;
  busy: boolean;
  outgoing: boolean;
  search: boolean;
  removeExample: (id: string) => void;
  onExample: (task: Card) => void;
}) {
  const [confirm, ask] = useState(false);
  const [opened, setOpened] = useState<string>();
  const [drag, setDrag] = useState<string>();
  const [pending, setPending] = useState<Card>();
  const lock = useRef(false);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 160, tolerance: 6 },
    }),
  );
  const moving = tasks.find((t) => t.id === drag);
  const selected = tasks.find((t) => t.id === opened);
  useEffect(() => {
    if (!selected) setOpened(undefined);
  }, [selected]);
  const move = async (task: Card, to: Stage) => {
    if (!allowed(task, to) || lock.current || busy) return;
    setOpened(undefined);
    const next = withStage(task, to);
    if (task.example) {
      onExample(next);
      return;
    }
    lock.current = true;
    setPending(next);
    const status = {
      task_id: task.id,
      completed: next.completed,
      in_progress: next.in_progress,
    };
    try {
      await act(
        task.category === "assignment"
          ? { ...status, action: "assignment_set", revision: task.revision! }
          : { ...status, action: "task_set" },
        "",
      );
    } finally {
      lock.current = false;
      setPending(undefined);
    }
  };
  const remove = async (t: Card) => {
    if (lock.current || busy) return;
    if (t.example) removeExample(t.id);
    else {
      lock.current = true;
      try {
        await act(
          t.outgoing
            ? {
                action: "assignment_delete",
                task_id: t.id,
                revision: t.revision!,
              }
            : { action: "task_delete", task_id: t.id },
          "Задача удалена",
        );
      } finally {
        lock.current = false;
      }
    }
    setOpened(undefined);
  };
  const ordered = tasks.map((t) => (pending?.id === t.id ? pending : t));
  const blocked = busy || !!pending;
  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={({ active }) => setDrag(String(active.id))}
        onDragCancel={() => setDrag(undefined)}
        onDragEnd={({ over }) => {
          setDrag(undefined);
          const target = columns.find((c) => c.id === over?.id);
          if (moving && target) void move(moving, target.id);
        }}
      >
        <div className="kb-board" data-moving={!!moving}>
          {columns.map((col) => (
            <Lane
              key={col.id + String(search) + String(outgoing)}
              col={col}
              items={ordered
                .filter((t) => stage(t) === col.id)
                .sort(
                  col.id === "done"
                    ? (a, b) =>
                        (b.completed_at ?? "").localeCompare(
                          a.completed_at ?? "",
                        )
                    : byDeadline,
                )}
              moving={moving}
              open={(id) => {
                ask(false);
                setOpened(id);
              }}
              busy={blocked}
              search={search}
            />
          ))}
        </div>
        {createPortal(
          <DragOverlay dropAnimation={null} zIndex={9999}>
            {moving ? (
              <div className="kb-card kb-float">
                <Face task={moving} />
              </div>
            ) : null}
          </DragOverlay>,
          document.body,
        )}
      </DndContext>
      {selected && (
        <Dialog
          title={selected.title}
          busy={blocked}
          close={() => setOpened(undefined)}
          error=""
        >
          <div className="kb-details">
            {confirm ? (
              <>
                <p role="alert">
                  {selected.outgoing
                    ? "Удалить поручение у вас и исполнителя?"
                    : "Удалить эту задачу?"}
                </p>
                <div className="kb-actions">
                  <button
                    className="ep-button"
                    disabled={busy}
                    onClick={() => ask(false)}
                  >
                    Отмена
                  </button>
                  <button
                    className="ep-button kb-danger"
                    disabled={busy}
                    onClick={() => void remove(selected)}
                  >
                    Подтвердить удаление
                  </button>
                </div>
              </>
            ) : (
              <>
                <dl className="kb-info">
                  <dt>
                    <UserRound size={16} />
                    Ответственный
                  </dt>
                  <dd>{selected.outgoing ? selected.peer : "Я"}</dd>
                  {selected.peer && !selected.outgoing && (
                    <>
                      <dt>
                        <UserRound size={16} />
                        Поручил
                      </dt>
                      <dd>{selected.peer}</dd>
                    </>
                  )}
                  <dt>
                    <CalendarDays size={16} />
                    Срок
                  </dt>
                  <dd>
                    {selected.due_date
                      ? previewDate(selected.due_date)
                      : "Без срока"}
                  </dd>
                  <dt>
                    <Flag size={16} />
                    Приоритет
                  </dt>
                  <dd>{priorityLabel[selected.priority ?? "normal"]}</dd>
                  {selected.outgoing && (
                    <>
                      <dt>
                        <CircleDot size={16} />
                        Статус
                      </dt>
                      <dd className="kb-current" data-stage={stage(selected)}>
                        {columns.find((c) => c.id === stage(selected))?.title}
                      </dd>
                    </>
                  )}
                </dl>
                {!selected.outgoing && (
                  <div
                    className="kb-status"
                    role="group"
                    aria-label="Статус задачи"
                  >
                    {columns.map(({ id, title, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        data-stage={id}
                        aria-pressed={id === stage(selected)}
                        disabled={blocked || !allowed(selected, id)}
                        onClick={() => void move(selected, id)}
                      >
                        <Icon size={16} />
                        {title}
                      </button>
                    ))}
                  </div>
                )}
                {selected.example && <span>Пример · виден только вам</span>}
                {(selected.example ||
                  selected.outgoing ||
                  selected.category === "personal" ||
                  (!selected.completed &&
                    selected.category === "onboarding")) && (
                  <div className="kb-actions">
                    {(selected.example ||
                      selected.outgoing ||
                      selected.category === "personal") && (
                      <button
                        type="button"
                        className="kb-delete"
                        disabled={blocked}
                        onClick={() => ask(true)}
                      >
                        <Trash2 size={15} />
                        Удалить задачу
                      </button>
                    )}
                    {!selected.example && !selected.completed && (
                      <button
                        type="button"
                        className="ep-button"
                        disabled={blocked}
                        onClick={() => {
                          setOpened(undefined);
                          edit(selected);
                        }}
                      >
                        <Pencil size={15} />
                        Изменить задачу
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
