import {
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type RefObject,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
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

type Job = { id: string; name: string; muted?: boolean; count?: number };
type Layout = {
  revision: number;
  root: string[];
  folders: { id: string; name: string; jobs: string[] }[];
};
type Command = {
  action: "create" | "rename" | "remove" | "move" | "reorder";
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
  return [...groups, { id: "", name: "", jobs: [...lookup.values(), ...root] }];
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
      if (!entries.length) continue;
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
              <Folder />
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
  } | null>(mode === "create" ? { name: "" } : null);
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const [move, pick] = useState("");
  const [remove, confirm] = useState("");
  const [drag, start] = useState<{ job?: string; folder?: string } | null>(
    null,
  );
  const [drop, highlight] = useState("");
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
        const list = row.closest(".vf-list");
        const first = list?.firstElementChild;
        if (
          list &&
          first &&
          list.scrollTop < first.getBoundingClientRect().height &&
          row.getBoundingClientRect().bottom -
            list.getBoundingClientRect().top +
            list.scrollTop <
            list.clientHeight
        )
          list.scrollTop = 0;
      });
    });
  }
  function dragProps(kind: "folder" | "job", id: string) {
    return {
      draggable: !busy && !term && !!layout.data,
      onDragStart: (e: DragEvent) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", id);
        start({ [kind]: id });
      },
      onDragEnd: () => {
        start(null);
        highlight("");
      },
    };
  }
  function target(folder: string, before?: string) {
    if (
      !drag ||
      busy ||
      term ||
      drag.folder === folder ||
      (before && before === drag.job)
    )
      return {};
    const key = before || "group:" + folder;
    return {
      "data-drop": drop === key,
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        highlight(key);
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (drag.job)
          save({
            action: "move",
            job: drag.job,
            folder: folder || undefined,
            before,
          });
        else
          save({
            action: "reorder",
            folder: drag.folder,
            before: folder || undefined,
          });
        start(null);
        highlight("");
      },
    };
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
  let count = 0;
  return (
    <Modal
      className="rc-list-dialog vf-dialog"
      title={title}
      dismissible={!busy}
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
          </form>
        )}
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {layout.failed && (
          <ErrorNotice retry={() => void layout.retry()}>
            {ru ? "Папки не загрузились" : "Could not load folders"}
          </ErrorNotice>
        )}
        {!layout.data && !layout.failed && <Loading />}
        <div className="vf-list">
          {groups.map(({ id, name, jobs: all }, i) => {
            const entries = all.filter(
              (j) =>
                j.name.toLowerCase().includes(term) ||
                name.toLowerCase().includes(term),
            );
            if (term && !entries.length && !name.toLowerCase().includes(term))
              return null;
            count++;
            const open = !!term || !closed[id];
            return (
              <section key={id} id={"vf-" + id}>
                <div
                  className="vf-heading"
                  {...target(id)}
                  {...(id ? dragProps("folder", id) : {})}
                >
                  {id && <GripVertical className="vf-drag" />}
                  <button
                    className="vf-name"
                    aria-expanded={open}
                    disabled={!!term}
                    onClick={() => fold({ ...closed, [id]: open })}
                  >
                    {open ? <ChevronDown /> : <ChevronRight />}
                    <Folder />
                    {name || root}
                    <small>{entries.length}</small>
                  </button>
                  {id && (
                    <>
                      {actions(undefined, id, i, groups.slice(0, -1))}
                      <button
                        aria-label={
                          (ru ? "Переименовать · " : "Rename · ") + name
                        }
                        disabled={busy}
                        onClick={() => {
                          reset();
                          edit({ id, name });
                        }}
                      >
                        <Pencil />
                      </button>
                      <button
                        aria-label={
                          (ru ? "Удалить папку · " : "Remove folder · ") + name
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
                </div>
                {remove === id && !!id && (
                  <div className="vf-confirm">
                    <span>
                      {ru
                        ? "Удалить папку? Вакансии останутся в общем списке."
                        : "Remove folder? Vacancies will stay in the list."}
                    </span>
                    <button
                      disabled={busy}
                      onClick={() => save({ action: "remove", folder: id })}
                    >
                      {ru ? "Удалить папку" : "Remove folder"}
                    </button>
                    <button onClick={reset}>{ru ? "Отмена" : "Cancel"}</button>
                  </div>
                )}
                {open &&
                  entries.map((j, index) => (
                    <div key={j.id}>
                      <div
                        className="vf-job"
                        id={"vf-job-" + j.id}
                        data-muted={!!j.muted}
                        {...dragProps("job", j.id)}
                        {...target(id, drag?.job ? j.id : undefined)}
                      >
                        <GripVertical className="vf-drag" />
                        <span>{j.name}</span>
                        {actions(j, id, index, entries)}
                        <button
                          disabled={busy || !layout.data}
                          aria-label={
                            (ru ? "Переместить · " : "Move · ") + j.name
                          }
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
                            j.muted
                              ? ru
                                ? "Вернуть"
                                : "Restore"
                              : ru
                                ? "Скрыть"
                                : "Hide"
                          }
                          onClick={() => void run(() => hide(j))}
                        >
                          {j.muted ? <Eye /> : <EyeOff />}
                          <span>
                            {j.muted
                              ? ru
                                ? "Вернуть"
                                : "Restore"
                              : ru
                                ? "Скрыть"
                                : "Hide"}
                          </span>
                        </button>
                      </div>
                      {move === j.id && (
                        <div className="vf-move">
                          <Select
                            aria-label={
                              ru ? "Переместить в папку" : "Move to folder"
                            }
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
                  ))}
              </section>
            );
          })}
          {!count && <p>{ru ? "Вакансии не найдены" : "No matches"}</p>}
        </div>
      </div>
    </Modal>
  );
}
