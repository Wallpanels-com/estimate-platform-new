import { ModalPresence } from "./ui";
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
import { TaskContent, TaskHint } from "./TaskContent";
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
type Card = EmployeeTask;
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
        {task.category === "onboarding" ? (
          <span>Адаптация</span>
        ) : (
          <TaskHint task={task} />
        )}
      </span>
      <strong>{task.title}</strong>
      {task.peer && (
        <span className="kb-peer">
          <UserRound size={14} />
          {task.outgoing ? "Кому" : "От"} <strong>{task.peer}</strong>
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
            ? "Выполнено " + previewDate(task.completed_at)
            : "Выполнено"
          : (date && date < today ? "Срок истёк " : "") + due}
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
  action,
}: {
  action: React.ReactNode;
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
      {col.id === "todo" && action}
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
  action,
}: {
  action: React.ReactNode;
  tasks: Card[];
  act: EmployeeAct;
  edit: (task: EmployeeTask) => void;
  busy: boolean;
  outgoing: boolean;
  search: boolean;
}) {
  const [failure, fail] = useState("");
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
  const selected =
    pending && pending.id === opened
      ? pending
      : tasks.find((t) => t.id === opened);
  useEffect(() => {
    if (!selected) setOpened(undefined);
  }, [selected]);
  const move = async (task: Card, to: Stage) => {
    if (!allowed(task, to) || lock.current || busy) return;
    const next = withStage(task, to);
    lock.current = true;
    setPending(next);
    fail("");
    const status = {
      task_id: task.id,
      completed: next.completed,
      in_progress: next.in_progress,
    };
    try {
      const done = await act(
        task.category === "assignment"
          ? { ...status, action: "assignment_set", revision: task.revision! }
          : { ...status, action: "task_set" },
        "",
      );
      if (!done)
        fail(
          "Не удалось обновить статус. Проверьте задачу и повторите попытку.",
        );
    } finally {
      lock.current = false;
      setPending(undefined);
    }
  };
  const remove = async (t: Card) => {
    if (lock.current || busy) return;
    lock.current = true;
    try {
      const saved = await act(
        t.outgoing
          ? {
              action: "assignment_delete",
              task_id: t.id,
              revision: t.revision!,
            }
          : { action: "task_delete", task_id: t.id },
        "Задача удалена",
      );
      if (saved) setOpened(undefined);
      else fail("Не удалось удалить задачу. Повторите попытку.");
    } finally {
      lock.current = false;
    }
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
              action={action}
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
                fail("");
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
      <ModalPresence>
        {selected && (
          <Dialog
            title={selected.title}
            busy={blocked}
            close={() => setOpened(undefined)}
            error={failure}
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
                  <TaskContent task={selected} />
                  {(selected.outgoing ||
                    selected.category === "personal" ||
                    (!selected.completed &&
                      selected.category === "onboarding")) && (
                    <div className="kb-actions">
                      {(selected.outgoing ||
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
                      {!selected.completed && (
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
      </ModalPresence>
    </>
  );
}
