import {
  useLayoutEffect,
  useCallback,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type Modifier,
} from "@dnd-kit/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  BriefcaseBusiness,
  Building2,
  Globe2,
  Flag,
  Star,
  Layers,
  PenTool,
  UsersRound,
  MapPin,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Folder,
  FolderInput,
  FolderPlus,
  GripVertical,
  ListFilter,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import { Button, Modal, ErrorNotice, ModalPresence, Loading } from "./ui";
import { patch, post, request, errorMessage } from "../lib/api";
import Select, { useChoices, ChoiceMenu, type Choice } from "./Select";
import "./vacancy-folders.css";

const icons = {
  folder: [Folder, "Папка", "Folder"],
  briefcase: [BriefcaseBusiness, "Портфель", "Briefcase"],
  building: [Building2, "Офис", "Office"],
  globe: [Globe2, "Мир", "World"],
  flag: [Flag, "Флаг", "Flag"],
  star: [Star, "Звезда", "Star"],
  layers: [Layers, "Слои", "Layers"],
  pen: [PenTool, "Дизайн", "Design"],
  users: [UsersRound, "Команда", "Team"],
  pin: [MapPin, "Город", "City"],
} as const;
type IconName = keyof typeof icons;
function FolderIcon({ icon }: { icon?: IconName }) {
  const Icon = icons[icon ?? "folder"]?.[0] ?? Folder;
  return <Icon size={17} />;
}

type Job = { id: string; name: string; muted?: boolean; count?: number };
type Layout = {
  revision: number;
  root: string[];
  folders: { icon?: IconName; id: string; name: string; jobs: string[] }[];
};
type Command = {
  action: "create" | "rename" | "remove" | "move" | "reorder";
  icon?: IconName;
  name?: string;
  job?: string;
  folder?: string;
  before?: string;
};
const path = "/hr/recruitment/vacancy-folders";
const empty: Layout = { revision: 0, root: [], folders: [] };

export function useVacancyLayout(enabled: boolean, user?: string) {
  const client = useQueryClient();
  const queryKey = ["vacancy-folders", user];
  const query = useQuery({
    queryKey,
    enabled,
    queryFn: async ({ signal }) => {
      const data = await request<Layout>(path, { signal });
      if (!Array.isArray(data?.folders) || !Array.isArray(data?.root))
        throw new Error("Не удалось загрузить список папок");
      return data;
    },
    retry: 1,
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
  });
  async function save(command: Command) {
    if (!query.data) throw new Error("Папки ещё не загружены");
    try {
      const next = await post<Layout>(path, {
        ...command,
        revision: query.data.revision,
      });
      await client.cancelQueries({ queryKey });
      client.setQueryData<Layout>(queryKey, (old) =>
        old && old.revision > next.revision ? old : next,
      );
      return next;
    } catch (e) {
      void query.refetch();
      throw e;
    }
  }
  return {
    data: query.data,
    failed: query.isError,
    retry: query.refetch,
    save,
  };
}

function grouped(jobs: Job[], layout: Layout = empty) {
  const lookup = new Map(jobs.map((v) => [v.id, v]));
  function take(ids: string[]) {
    return ids.flatMap((id) => {
      const job = lookup.get(id);
      if (!job) return [];
      lookup.delete(id);
      return [job];
    });
  }
  const groups = layout.folders.map((f) => ({ ...f, jobs: take(f.jobs) }));
  const root = take(layout.root);
  return [
    ...groups,
    { id: "", name: "", icon: undefined, jobs: [...lookup.values(), ...root] },
  ];
}

export function VacancyPicker({
  jobs,
  layout,
  value,
  choose,
  create,
}: {
  jobs: Job[];
  layout?: Layout;
  value: string;
  choose: (value: string) => void;
  create: () => void;
}) {
  const ru = useI18n().language === "ru";
  const selected = jobs.find((j) => j.id === value);
  const label = ru ? "Вакансия" : "Vacancy";
  const [expanded, toggle] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const groups = grouped(jobs, layout);
  const matches = (name: string, term: string) =>
    name.toLowerCase().includes(term);
  function options(q: string) {
    const term = q.trim().toLowerCase();
    const rows: Choice[] = [];
    for (const group of groups) {
      const all = matches(group.name, term);
      const entries = all
        ? group.jobs
        : group.jobs.filter((j) => matches(j.name, term));
      if (!entries.length && (term || !group.id)) continue;
      if (group.id && !term) {
        const open = expanded[group.id] ?? entries.some((j) => j.id === value);
        rows.push({
          value: "group:" + group.id,
          label: group.name,
          disclosure: {
            expanded: open,
            toggle: () => toggle((old) => ({ ...old, [group.id]: !open })),
          },
          content: (
            <span className="vf-folder">
              {open ? <ChevronDown /> : <ChevronRight />}
              <FolderIcon icon={group.icon} />
              {group.name}
              <small>{entries.length}</small>
            </span>
          ),
        });
        if (!open) continue;
      }
      for (const j of entries)
        rows.push({
          value: j.id,
          label: j.name,
          count: j.count,
          content: group.id ? (
            <span className="vf-child">
              {term && <small>{group.name}</small>}
              {j.name}
            </span>
          ) : undefined,
        });
    }
    if (!term)
      rows.push({
        value: "create",
        label: ru ? "Создать папку" : "Create folder",
        create: true,
      });
    return rows;
  }
  const items = options(query);
  const c = useChoices(
    items,
    value,
    (v) => (v === "create" ? create() : choose(v)),
    { minWidth: 390, maxHeight: 420 },
  );
  useLayoutEffect(() => {
    if (c.open) search.current?.focus({ preventScroll: true });
    else setQuery("");
  }, [c.open]);
  return (
    <div className="choice rc-vacancies">
      <button
        type="button"
        className="choice-trigger"
        ref={c.trigger as RefObject<HTMLButtonElement>}
        role="combobox"
        aria-expanded={c.open}
        aria-controls={c.id}
        aria-label={label}
        aria-haspopup="dialog"
        onKeyDown={(e) => c.onKeyDown(e)}
        onClick={() => (c.open ? c.close() : c.show())}
      >
        <span>{selected?.name}</span>
        <span className="rc-count">{selected?.count}</span>
        <ChevronDown size={16} />
      </button>
      <ChoiceMenu
        items={items}
        controller={c}
        selected={value}
        label={label}
        empty={ru ? "Ничего не найдено" : "No matches"}
        searchField={
          <input
            type="search"
            className="studio-choice-search"
            ref={search}
            autoComplete="off"
            aria-label={ru ? "Поиск по списку" : "Search options"}
            placeholder={
              ru ? "Найти вакансию или папку" : "Find vacancy or folder"
            }
            value={query}
            aria-controls={c.id + "-items"}
            aria-activedescendant={
              items[c.active] ? c.id + "-" + c.active : undefined
            }
            onChange={(e) => {
              setQuery(e.target.value);
              c.setActive(options(e.target.value).length ? 0 : -1);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (
                e.key === "Escape" ||
                (e.key === "Tab" && (e.shiftKey || !items.length))
              ) {
                c.close();
                c.trigger.current?.focus();
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                }
              } else if (e.key === "Enter" && !items[c.active])
                e.preventDefault();
              else if (
                ["ArrowUp", "ArrowDown", "Enter"].includes(e.key) ||
                (!query && ["ArrowLeft", "ArrowRight"].includes(e.key))
              )
                c.onKeyDown(e, true);
            }}
          />
        }
      />
    </div>
  );
}

type Mode = "list" | "create" | null;
type Props = {
  jobs: Job[];
  changed: (id: string, hidden: boolean) => void;
  layout: ReturnType<typeof useVacancyLayout>;
  mode: Mode;
  setMode: (next: Mode) => void;
};
export default function VacancyList(props: Props) {
  const title =
    useI18n().language === "ru" ? "Список вакансий" : "Vacancy list";
  return (
    <>
      <Button
        variant="ghost"
        title={title}
        aria-label={title}
        onClick={() => props.setMode("list")}
      >
        <ListFilter size={17} />
        <span>{title}</span>
      </Button>
      <ModalPresence>
        {props.mode && <Organizer {...props} title={title} />}
      </ModalPresence>
    </>
  );
}

type Card = {
  kind: "job" | "folder";
  id: string;
  name: string;
  icon?: IconName;
  parent: string;
  index: number;
  next?: string;
};
const keyOf = (item: Card) => item.kind + "-" + item.id;

function movesDown(moving: Card, target: Card) {
  return (
    moving.kind === target.kind &&
    moving.parent === target.parent &&
    moving.index < target.index
  );
}
// Hit test the painted row, excluding offscreen rows behind the other lane and sticky controls.
const hit: CollisionDetection = ({ pointerCoordinates, active }) => {
  if (!pointerCoordinates) return [];
  const element = document.elementFromPoint(
    pointerCoordinates.x,
    pointerCoordinates.y,
  );
  const movingFolder = active.data.current?.kind === "folder";
  const target = element?.closest<HTMLElement>(
    movingFolder ? "[data-vf-folder]" : "[data-vf-target]",
  );
  const id = movingFolder ? target?.dataset.vfFolder : target?.dataset.vfTarget;
  return !id || id === active.id ? [] : [{ id }];
};
// Keep the target row visible even when the source card fills the lane.
const followPointer: Modifier = ({ activatorEvent, active, transform }) => {
  const bounds = active?.rect.current.initial;
  const pointer =
    activatorEvent instanceof MouseEvent
      ? activatorEvent
      : activatorEvent && "touches" in activatorEvent
        ? (activatorEvent as TouchEvent).touches[0]
        : null;
  if (!bounds || !pointer) return transform;
  const x = pointer.clientX + transform.x;
  const y = pointer.clientY + transform.y;
  const width = Math.min(276, bounds.width);
  return {
    ...transform,
    x:
      Math.max(8, Math.min(window.innerWidth - width - 8, x - width * 0.28)) -
      bounds.left,
    y: y - bounds.top + (activatorEvent instanceof MouseEvent ? 20 : -74),
  };
};
function Lane({
  folder,
  children,
  label,
}: {
  folder: boolean;
  children: ReactNode;
  label: string;
}) {
  const id = folder ? "end-folders" : "unfiled";
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      aria-label={label}
      role="region"
      className="vf-lane"
      data-vf-folder={folder ? id : undefined}
      data-vf-target={folder ? undefined : id}
      data-over={isOver}
    >
      {children}
    </div>
  );
}
function BoardCard({
  item,
  disabled,
  children,
  muted,
}: {
  item: Card;
  disabled: boolean;
  children: ReactNode;
  muted?: boolean;
}) {
  const key = keyOf(item);
  const drag = useDraggable({ id: key, data: item, disabled });
  const drop = useDroppable({ id: key, data: item });
  const folder = item.kind === "folder";
  const ref = useCallback(
    (node: HTMLDivElement | null) => {
      drag.setNodeRef(node);
      drop.setNodeRef(node);
    },
    [drag.setNodeRef, drop.setNodeRef],
  );
  const moving = drop.active?.data.current as Card | undefined;
  return (
    <div
      ref={ref}
      data-after={drop.isOver && moving && movesDown(moving, item)}
      id={folder ? undefined : "vf-job-" + item.id}
      data-vf-target={key}
      data-muted={!!muted}
      data-drop={drop.isOver}
      data-moving={drag.isDragging}
      className={folder ? "vf-heading" : "vf-job"}
      onMouseDown={(e) => {
        if (!(e.target as HTMLElement).closest("button:not(.vf-name)"))
          drag.listeners?.onMouseDown(e);
      }}
      onTouchStart={(e) => {
        if (!(e.target as HTMLElement).closest("button:not(.vf-name)"))
          drag.listeners?.onTouchStart(e);
      }}
    >
      <GripVertical className="vf-drag" aria-hidden />
      {children}
    </div>
  );
}
function Organizer({
  title,
  jobs,
  layout,
  mode,
  setMode,
  changed,
}: Props & { title: string }) {
  const ru = useI18n().language === "ru";
  const [query, find] = useState("");
  const [draft, edit] = useState<{
    id?: string;
    name: string;
    job?: Job;
    icon?: IconName;
  } | null>(mode === "create" ? { name: "" } : null);
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const [move, pick] = useState("");
  const [remove, confirm] = useState("");
  const [drag, start] = useState<Card | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 190, tolerance: 6 },
    }),
  );
  const [closed, fold] = useState<Record<string, boolean>>({});
  const groups = grouped(jobs, layout.data);
  const root = ru ? "Без папки" : "Unfiled";
  const create = ru ? "Создать папку" : "Create folder";
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (draft) input.current?.focus();
  }, [draft?.id, !!draft]);
  const term = query.trim().toLowerCase();
  function reset() {
    edit(null);
    pick("");
    confirm("");
    fail("");
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      await fn();
      reset();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  function save(command: Command) {
    void run(async () => {
      const next = await layout.save(command);
      if (command.action === "create") find("");
      if (command.action === "move") {
        fold((old) => ({ ...old, [command.folder || ""]: false }));
      }
      // Reparenting a row removes the focused control. Follow it after React commits.
      const target = command.job
        ? "vf-job-" + command.job
        : "vf-" +
          (command.action === "create"
            ? next.folders.at(-1)?.id
            : command.folder);
      requestAnimationFrame(() => {
        const row = document.getElementById(target);
        if (!row) return;
        if (command.job && document.activeElement?.closest(".vf-job") !== row)
          row
            .querySelector<HTMLButtonElement>("button[aria-expanded]")
            ?.focus({ preventScroll: true });
        row.scrollIntoView({ block: "nearest" });
      });
    });
  }
  async function hide(j: Job) {
    const result = await patch<{ muted: boolean }>(
      "/hr/vacancies/" + j.id + "/visibility",
      { muted: !j.muted },
    );
    changed(j.id, result.muted);
  }
  const actions = (
    job: Job | undefined,
    id: string,
    index: number,
    items: { id: string }[],
  ) => {
    const label = job?.name || groups[index].name;
    function step(offset: number) {
      const before = items[index + offset]?.id || undefined;
      save(
        job
          ? { action: "move", job: job.id, folder: id || undefined, before }
          : { action: "reorder", folder: id, before },
      );
    }
    return (
      <>
        <button
          type="button"
          disabled={busy || index === 0 || !!term}
          aria-label={(ru ? "Выше · " : "Move up · ") + label}
          onClick={() => step(-1)}
        >
          <ArrowUp />
        </button>
        <button
          type="button"
          disabled={busy || index === items.length - 1 || !!term}
          aria-label={(ru ? "Ниже · " : "Move down · ") + label}
          onClick={() => step(2)}
        >
          <ArrowDown />
        </button>
      </>
    );
  };
  const unfiled = groups[groups.length - 1];
  const folders = groups.slice(0, -1);
  const visible = (g: typeof unfiled) =>
    g.jobs.filter(
      (j) =>
        j.name.toLowerCase().includes(term) ||
        g.name.toLowerCase().includes(term),
    );
  const jobRows = (group: typeof unfiled) => {
    const entries = visible(group);
    const id = group.id;
    return entries.map((j, index) => (
      <div key={j.id}>
        <BoardCard
          item={{
            kind: "job",
            id: j.id,
            name: j.name,
            parent: id,
            index,
            next: entries[index + 1]?.id,
          }}
          muted={j.muted}
          disabled={busy || !layout.data}
        >
          <span>{j.name}</span>
          {actions(j, id, index, entries)}
          <button
            disabled={busy || !layout.data}
            aria-label={(ru ? "Переместить · " : "Move · ") + j.name}
            title={ru ? "Переместить в папку" : "Move to folder"}
            aria-expanded={move === j.id}
            onClick={() => {
              reset();
              pick(move === j.id ? "" : j.id);
            }}
          >
            <FolderInput />
          </button>
          <button
            disabled={busy}
            aria-label={
              j.muted ? (ru ? "Вернуть" : "Restore") : ru ? "Скрыть" : "Hide"
            }
            onClick={() => void run(() => hide(j))}
          >
            {j.muted ? <Eye /> : <EyeOff />}
            <span>
              {j.muted ? (ru ? "Вернуть" : "Restore") : ru ? "Скрыть" : "Hide"}
            </span>
          </button>
        </BoardCard>
        {move === j.id && (
          <div className="vf-move">
            <Select
              aria-label={ru ? "Переместить в папку" : "Move to folder"}
              value={id}
              disabled={busy}
              onChange={(e) => {
                if (id !== e.target.value)
                  save({
                    action: "move",
                    job: j.id,
                    folder: e.target.value || undefined,
                  });
              }}
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name || root}
                </option>
              ))}
            </Select>
            <button
              onClick={() => {
                reset();
                edit({ name: "", job: j });
              }}
            >
              {create}
            </button>
          </div>
        )}
      </div>
    ));
  };
  const folderLabel = ru ? "Папки" : "Folders";

  return (
    <Modal
      className="rc-list-dialog vf-dialog"
      title={title}
      dismissible={!busy && !drag}
      onClose={() => setMode(null)}
    >
      <div className="modal-body">
        <div className="vf-controls">
          <input
            type="search"
            value={query}
            placeholder={ru ? "Поиск" : "Search"}
            aria-label={ru ? "Поиск вакансий" : "Search vacancies"}
            onChange={(e) => find(e.target.value)}
          />
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              reset();
              edit({ name: "" });
            }}
          >
            <FolderPlus size={16} />
            {create}
          </Button>
        </div>
        <p>
          {ru
            ? "Папки и порядок общие для команды. Скрытие действует только у вас."
            : "Folders and order are shared. Hiding only affects your list."}
        </p>
        {draft?.job && (
          <strong className="vf-transfer">
            {ru ? "Новая папка для вакансии" : "New folder for"} «
            {draft.job.name}»
          </strong>
        )}
        {draft && (
          <form
            className="vf-edit"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.name.trim())
                save({
                  action: draft.id ? "rename" : "create",
                  name: draft.name,
                  icon: draft.icon ?? "folder",
                  folder: draft.id,
                  job: draft.job?.id,
                });
            }}
          >
            <input
              ref={input}
              maxLength={80}
              required
              aria-label={ru ? "Название папки" : "Folder name"}
              placeholder={ru ? "Название папки" : "Folder name"}
              value={draft.name}
              onChange={(e) => edit({ ...draft, name: e.target.value })}
            />
            <Button
              type="submit"
              variant="primary"
              disabled={busy || !draft.name.trim() || !layout.data}
            >
              <Check size={16} />
              {ru ? "Сохранить" : "Save"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-label={ru ? "Отмена" : "Cancel"}
              onClick={reset}
            >
              <X size={16} />
            </Button>
            <div
              className="vf-icons"
              role="group"
              aria-label={ru ? "Значок папки" : "Folder icon"}
            >
              {(Object.keys(icons) as IconName[]).map((key) => {
                const [Icon, ruLabel, enLabel] = icons[key];
                const label = ru ? ruLabel : enLabel;
                return (
                  <button
                    key={key}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={(draft.icon || "folder") === key}
                    onClick={() => edit({ ...draft, icon: key })}
                  >
                    <Icon size={17} />
                  </button>
                );
              })}
            </div>
          </form>
        )}
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {layout.failed && (
          <ErrorNotice retry={() => void layout.retry()}>
            {ru ? "Папки не загрузились" : "Could not load folders"}
          </ErrorNotice>
        )}
        {!layout.data && !layout.failed && <Loading />}
        <DndContext
          sensors={sensors}
          collisionDetection={hit}
          autoScroll={{
            canScroll: (el) => el.classList.contains("vf-lane"),
            threshold: { x: 0, y: 0.18 },
            acceleration: 13,
            interval: 12,
          }}
          onDragStart={({ active }) => start(active.data.current as Card)}
          onDragCancel={() => start(null)}
          onDragEnd={({ active, over }) => {
            start(null);
            if (!over || busy) return;
            const moving = active.data.current as Card;
            const target = over.data.current as Card | undefined;
            const before =
              target && movesDown(moving, target) ? target.next : target?.id;
            if (moving.kind === "folder") {
              if (target && target.kind !== "folder") return;
              save({
                action: "reorder",
                folder: moving.id,
                before,
              });
            } else {
              const dest =
                target?.kind === "folder" ? target.id : target?.parent || "";
              if (!target && over.id !== "unfiled") return;
              if (moving.parent === dest && term) return;
              save({
                action: "move",
                job: moving.id,
                folder: dest || undefined,
                before: target?.kind === "job" ? before : undefined,
              });
            }
          }}
        >
          <div className="vf-list" data-drag={drag?.kind}>
            <div className="vf-column">
              <div className="vf-label">
                {root}
                <small>{visible(unfiled).length}</small>
              </div>
              <Lane folder={false} label={root}>
                {jobRows(unfiled)}
                {!visible(unfiled).length && (
                  <p className="vf-empty">
                    {term
                      ? ru
                        ? "Вакансии не найдены"
                        : "No matches"
                      : ru
                        ? "Все вакансии в папках"
                        : "All vacancies filed"}
                  </p>
                )}
              </Lane>
            </div>
            <div className="vf-column">
              <div className="vf-label">
                {folderLabel}
                <small>{folders.length}</small>
              </div>
              <Lane folder label={folderLabel}>
                {!folders.length && (
                  <div className="vf-empty">
                    <FolderPlus size={24} />
                    <p>
                      {ru
                        ? "Создайте папку, чтобы сгруппировать вакансии."
                        : "Create a folder to group vacancies."}
                    </p>
                  </div>
                )}
                {folders.map((group, i) => {
                  const { id, name, icon } = group;
                  const entries = visible(group);
                  const open = !!(term && entries.length) || !closed[id];
                  return (
                    <section
                      key={id}
                      id={"vf-" + id}
                      data-vf-folder={"folder-" + id}
                      data-vf-target={"folder-" + id}
                    >
                      <BoardCard
                        item={{
                          kind: "folder",
                          id,
                          name,
                          icon,
                          parent: "",
                          index: i,
                          next: folders[i + 1]?.id,
                        }}
                        disabled={busy || !!term || !layout.data}
                      >
                        <button
                          className="vf-name"
                          aria-expanded={open}
                          disabled={!!term}
                          onClick={() => fold({ ...closed, [id]: open })}
                        >
                          {open ? <ChevronDown /> : <ChevronRight />}
                          <FolderIcon icon={icon} />
                          {name || root}
                          <small>{group.jobs.length}</small>
                        </button>
                        {id && (
                          <>
                            {actions(undefined, id, i, folders)}
                            <button
                              aria-label={
                                (ru ? "Переименовать · " : "Rename · ") + name
                              }
                              disabled={busy}
                              onClick={() => {
                                reset();
                                edit({ id, name, icon });
                              }}
                            >
                              <Pencil />
                            </button>
                            <button
                              aria-label={
                                (ru ? "Удалить папку · " : "Remove folder · ") +
                                name
                              }
                              disabled={busy}
                              onClick={() => {
                                reset();
                                confirm(id);
                              }}
                            >
                              <Trash2 />
                            </button>
                          </>
                        )}
                      </BoardCard>
                      {remove === id && !!id && (
                        <div className="vf-confirm">
                          <span>
                            {ru
                              ? "Удалить папку? Вакансии останутся в общем списке."
                              : "Remove folder? Vacancies will stay in the list."}
                          </span>
                          <button
                            disabled={busy}
                            onClick={() =>
                              save({ action: "remove", folder: id })
                            }
                          >
                            {ru ? "Удалить папку" : "Remove folder"}
                          </button>
                          <button onClick={reset}>
                            {ru ? "Отмена" : "Cancel"}
                          </button>
                        </div>
                      )}
                      {open && jobRows(group)}
                    </section>
                  );
                })}
              </Lane>
            </div>
          </div>
          <DragOverlay
            className="vf-float"
            modifiers={[followPointer]}
            dropAnimation={null}
            style={{ pointerEvents: "none" }}
          >
            {drag && (
              <div className="vf-ghost">
                <GripVertical size={16} />
                {drag.kind === "folder" && <FolderIcon icon={drag.icon} />}
                <span>{drag.name}</span>
              </div>
            )}
          </DragOverlay>
        </DndContext>
      </div>
    </Modal>
  );
}
