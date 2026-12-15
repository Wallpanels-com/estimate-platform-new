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
const allowed = (task: Card, to: Stage) =>
  stage(task) !== to && (!task.outgoing || to !== "done");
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
    disabled: busy,
  });
  return (
    <button
      type="button"
      className="kb-card"
      ref={setNodeRef}
      {...attributes}
      {...listeners}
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
      {moving?.outgoing && col.id === "done" ? (
        <span className="kb-blocked">Завершает исполнитель</span>
      ) : null}
      {items.map((task) => (
        <Tile
          key={task.id}
          task={task}
          busy={busy}
          open={() => open(task.id)}
        />
      ))}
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
  tasks,
  act,
  edit,
  busy,
  search,
  onExample,
}: {
  tasks: Card[];
  act: EmployeeAct;
  edit: (task: EmployeeTask) => void;
  busy: boolean;
  search: boolean;
  onExample: (task: Card) => void;
}) {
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
              key={col.id}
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
              open={setOpened}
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
            <div className="kb-info">
              <span>Ответственный</span>
              <strong>{selected.outgoing ? selected.peer : "Я"}</strong>
              {selected.peer && !selected.outgoing && (
                <>
                  <span>Поручил</span>
                  <strong>{selected.peer}</strong>
                </>
              )}
              <span>Срок</span>
              <strong>
                {selected.due_date
                  ? previewDate(selected.due_date)
                  : "Без срока"}
              </strong>
              <span>Приоритет</span>
              <strong>{priorityLabel[selected.priority ?? "normal"]}</strong>
            </div>
            <div className="kb-status" role="group" aria-label="Статус задачи">
              {columns.map(({ id, title, Icon }) => (
                <button
                  className="ep-button"
                  type="button"
                  key={id}
                  aria-pressed={id === stage(selected)}
                  disabled={blocked || !allowed(selected, id)}
                  onClick={() => void move(selected, id)}
                >
                  <Icon size={16} />
                  {title}
                </button>
              ))}
            </div>
            {selected.outgoing && !selected.completed && (
              <span>Задачу завершает исполнитель.</span>
            )}
            {selected.example ? (
              <span>Тестовая карточка. Уведомления не отправляются.</span>
            ) : (
              !selected.completed &&
              (!selected.peer || selected.outgoing) && (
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
              )
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
