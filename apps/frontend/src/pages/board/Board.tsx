import { useEffect, useState, useMemo, useRef } from "react";
import { AnimatePresence } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  ConnectionMode,
  useReactFlow,
  useOnViewportChange,
  type XYPosition,
} from "@xyflow/react";
import {
  Plus,
  Minus,
  Undo2,
  Redo2,
  Maximize,
  Minimize,
  Scan,
  Circle,
  Tags,
  UserPlus,
  Copy,
  Network,
  Search,
  Check,
  CloudOff,
  Pencil,
  Trash2,
  Download,
  CircleHelp,
  FilePlus2,
  ArrowRight,
  X,
} from "lucide-react";
import { WorkspaceTabs } from "../../components/WorkspaceTabs";
import Select from "../../components/Select";
import { Loading } from "../../components/PulseLoading";
import { request } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import {
  arrange,
  unfold,
  defaults,
  blank,
  canConnect,
  card,
  children,
  hiddenCards,
  sample,
  uid,
  unoccupied,
  W,
  H,
  type MindMap,
  type Workspace,
  type T,
} from "./graph";
import {
  Commands,
  SelectedTools,
  Tool,
  wire,
  nodeTypes,
  edgeTypes,
  type Topic,
  type Wire,
} from "./Parts";
import { endpoint, useBoard } from "./useBoard";
import { Comments } from "./Comments";
import { Categories, Members } from "./Panels";
import { Editor, type Edit } from "./Editor";
import "@xyflow/react/dist/style.css";
import "../employee-pilot.css";
import "./board.css";

const fitOptions = {
  padding: { top: "26px", bottom: "92px", x: "36px" } as const,
  maxZoom: 1.16,
  minZoom: 0.16,
};
const duration = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220;
function download(maps: MindMap[]) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify({ maps }, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.download = "Mind maps.json";
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function Zoom() {
  const flow = useReactFlow();
  const [zoom, setZoom] = useState(() => Math.round(flow.getZoom() * 100));
  useOnViewportChange({ onChange: (v) => setZoom(Math.round(v.zoom * 100)) });
  return (
    <button
      className="mb-ratio"
      onClick={() => void flow.zoomTo(1, { duration: duration() })}
    >
      {zoom}%
    </button>
  );
}
export default function Board() {
  const { user } = useAuth(),
    { language } = useI18n();
  const t: T = (ru, en) => (language === "ru" ? ru : en);
  const query = useQuery({
    queryKey: ["personal-board", user?.id],
    queryFn: ({ signal }) =>
      request<Workspace>(endpoint, { signal, cache: "no-store" }),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    enabled: !!user?.employee_sections?.includes("board"),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [example] = useState(() => sample(t));
  return (
    <section className="ep-workspace mb-page">
      <header className="ep-header">
        <h1>{t("Доска", "Board")}</h1>
      </header>
      <WorkspaceTabs />
      {query.data ? (
        <ReactFlowProvider>
          <WorkspaceView
            initial={
              query.data.maps.length
                ? query.data
                : { ...query.data, maps: [example] }
            }
            t={t}
          />
        </ReactFlowProvider>
      ) : query.isError ? (
        <button className="ep-button" onClick={() => void query.refetch()}>
          {t(
            "Не удалось открыть доску. Повторить",
            "Could not load board. Retry",
          )}
        </button>
      ) : (
        <Loading layout="mindMap" />
      )}
    </section>
  );
}
function WorkspaceView({ initial, t }: { initial: Workspace; t: T }) {
  const { user } = useAuth();
  const board = useBoard(initial, "wp.map." + user!.id, t);
  const {
    current: { active, maps },
    change,
    history,
    status,
  } = board;
  const m = maps.find((v) => v.id === active)!;
  const meta = board.info[active];
  const categories = m.statuses ?? defaults(t);
  const [panel, open] = useState<"categories" | "members" | null>(null);
  const [thread, discuss] = useState<{
    id: string;
    anchor: HTMLButtonElement;
  } | null>(null);
  const drafts = useRef(new Map<string, string>());
  const canvas = useRef<HTMLDivElement>(null),
    root = useRef<HTMLDivElement>(null);
  const flow = useReactFlow<Topic, Wire>();

  const [selected, pick] = useState(""),
    [connecting, linkFrom] = useState("");
  const [edit, setEdit] = useState<Edit | null>(null),
    [full, expand] = useState(false);
  const [query, search] = useState(""),
    [message, say] = useState("");
  const [drag, move] = useState<Record<string, XYPosition>>({});
  const [finding, find] = useState(false);
  const [exporting, setExporting] = useState(false);
  board.paused.current =
    !!edit || panel === "categories" || Object.keys(drag).length > 0;
  const hidden = useMemo(() => hiddenCards(m), [m]);
  useEffect(() => {
    if (
      thread &&
      (hidden.has(thread.id) ||
        !m.cards.some((c) => c.id === thread.id) ||
        !thread.anchor.isConnected)
    )
      discuss(null);
  }, [m, thread, hidden, selected]);
  const groups = useMemo(() => children(m), [m]);
  const visible = m.cards.filter((c) => !hidden.has(c.id));
  const styled = (c: (typeof visible)[number]) => ({
    ...c,
    color: categories.find((s) => s.id === c.status)?.color ?? c.color,
  });
  const byId = new Map(visible.map((c) => [c.id, { ...c, ...drag[c.id] }]));
  const drawn = visible.map(styled);
  const selectedCard = byId.get(selected);
  const matches = m.cards.filter(
    (c) =>
      query.trim() &&
      (c.title + " " + c.note)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const nodes: Topic[] = visible.map((c, i) => ({
    id: c.id,
    type: "topic",
    width: W,
    height: H,
    position: drag[c.id] || { x: c.x, y: c.y },
    selected: c.id === selected,
    ariaLabel: c.title,
    data: {
      card: drawn[i],
      discussing: thread?.id === c.id,
      comments: meta?.counts[c.id] ?? 0,
      category: categories.find((s) => s.id === c.status)?.name,
      count: groups.get(c.id)?.length || 0,
      match: matches.includes(c),
      faded: !!query.trim() && !matches.includes(c),
    },
  }));
  const edges = m.links.flatMap((e) =>
    byId.has(e.source) && byId.has(e.target)
      ? [wire(e, byId.get(e.source)!, styled(byId.get(e.target)!))]
      : [],
  );
  function fit(overview = true) {
    requestAnimationFrame(() => {
      const el = canvas.current;
      if (!el) return;
      const first = m.cards.find(
        (c) => !m.links.some((e) => e.kind === "branch" && e.target === c.id),
      );
      if (!overview && el.clientWidth < 960 && first && m.cards.length > 3) {
        void flow.setCenter(first.x + W / 2, first.y + H / 2 + 25, {
          zoom: el.clientWidth < 600 ? 0.8 : 0.9,
          duration: 0,
        });
      } else
        void flow.fitView({
          ...fitOptions,
          duration: overview ? duration() : 0,
        });
    });
  }
  const freshFit = useRef(fit);
  freshFit.current = fit;
  function reset() {
    pick("");
    linkFrom("");
    search("");
    find(false);
    move({});
    say("");
  }
  useEffect(() => {
    reset();
    open(null);
    discuss(null);
    setEdit(null);
    fit(false);
  }, [active]);
  useEffect(() => {
    const el = root.current!;
    const owned = !document.fullscreenElement;
    const exit = () => {
      if (!document.fullscreenElement) {
        expand(false);
        freshFit.current(false);
      }
    };
    document.addEventListener("fullscreenchange", exit);
    const resize = () => {
      if (el.clientWidth) freshFit.current(false);
    };
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      document.removeEventListener("fullscreenchange", exit);
      if (owned && document.fullscreenElement === document.documentElement)
        void document.exitFullscreen();
    };
  }, []);
  useEffect(() => {
    if (full) {
      document.body.classList.add("mb-locked");
      return () => document.body.classList.remove("mb-locked");
    }
  }, [full]);
  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => say(""), 3500);
    return () => clearTimeout(id);
  }, [message]);
  function fullscreen() {
    expand(!full);
    if (full && document.fullscreenElement) void document.exitFullscreen();
    else if (!full && !document.fullscreenElement)
      void document.documentElement.requestFullscreen?.().catch(() => {});
    fit(false);
  }
  function commit(next: MindMap) {
    change(
      maps.map((v) =>
        v.id === active
          ? { ...next, statuses: next.statuses ?? categories }
          : v,
      ),
    );
  }
  function focus(id: string) {
    const c = byId.get(id);
    if (!c) return;
    pick(id);
    void flow.setCenter(c.x + W / 2, c.y + H / 2, {
      zoom: Math.max(0.95, flow.getZoom()),
      duration: duration(),
    });
  }
  function add(parent?: string, at?: XYPosition) {
    if (m.cards.length >= 500) {
      say(t("На карте уже 500 карточек", "500 cards reached"));
      return;
    }
    if (parent && m.links.length >= 1500) {
      say(t("На карте уже 1500 связей", "1500 connections reached"));
      return;
    }
    const p = parent ? byId.get(parent) : undefined;
    const rect = canvas.current!.getBoundingClientRect();
    const pos =
      at ??
      flow.screenToFlowPosition({
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      });
    const ancestor = byId.get(
      m.links.find((e) => e.kind === "branch" && e.target === parent)?.source ||
        "",
    );
    const dir = p && ancestor && p.x < ancestor.x ? -1 : 1;
    const skip = p?.collapsed
      ? hiddenCards({
          ...m,
          cards: m.cards.map((c) =>
            c.id === p.id ? { ...c, collapsed: false } : c,
          ),
        })
      : hidden;
    const { x, y } = unoccupied(
      { ...m, cards: m.cards.filter((c) => !skip.has(c.id)) },
      p && !at ? p.x + dir * 344 : pos.x - W / 2,
      p && !at ? p.y : pos.y - H / 2,
    );
    setEdit({
      kind: "card",
      card: card("", p?.color || 1, x, y),
      fresh: true,
      parent,
    });
  }
  function remove(id: string) {
    commit({
      ...m,
      cards: m.cards.filter((c) => c.id !== id),
      links: m.links.filter(
        (e) => e.id !== id && e.source !== id && e.target !== id,
      ),
    });
    setEdit(null);
    pick("");
    linkFrom("");
  }
  function fold(id: string) {
    const next = unfold(m, id);
    commit(next);
    if (byId.get(id)?.collapsed) {
      const kids = new Set([id, ...(groups.get(id) ?? [])]);
      // Include the preceding decision in the view on wide screens.
      if (canvas.current!.clientWidth >= 1024) {
        let current = id;
        for (let i = 0; i < 3; i++) {
          const parent = next.links.find(
            (e) => e.kind === "branch" && e.target === current,
          )?.source;
          if (!parent) break;
          kids.add(parent);
          current = parent;
        }
      }
      const branch = next.cards.filter((c) => kids.has(c.id));
      const xs = branch.map((c) => c.x),
        ys = branch.map((c) => c.y);
      const rect = canvas.current!.getBoundingClientRect();
      const zoom = Math.max(
        0.52,
        Math.min(
          1,
          (rect.width - 60) / (Math.max(...xs) - Math.min(...xs) + W),
          (rect.height - 126) / (Math.max(...ys) - Math.min(...ys) + H),
        ),
      );
      void flow.setCenter(
        (Math.min(...xs) + Math.max(...xs) + W) / 2,
        (Math.min(...ys) + Math.max(...ys) + H) / 2 + 30,
        { zoom, duration: duration() },
      );
    }
  }
  function connect(source: string, target: string) {
    linkFrom("");
    if (!canConnect(m, source, target, false)) {
      say(t("Выберите другую карточку", "Choose a different card"));
      return;
    }
    if (m.links.length >= 1500) {
      say(t("На карте уже 1500 связей", "1500 connections reached"));
      return;
    }
    commit({
      ...m,
      links: [
        ...m.links,
        { id: uid(), source, target, kind: "dependency", label: "" },
      ],
    });
    pick("");
    say(
      t(
        "Зависимость добавлена. Нажмите на линию для подписи.",
        "Dependency added. Click the line to label it.",
      ),
    );
  }
  function save(d: Edit) {
    const title = (s: string) => s.trim();
    if (d.kind === "card") {
      const c = { ...d.card, title: title(d.card.title) };
      if (d.fresh) {
        const links = d.parent
          ? [
              ...m.links,
              {
                id: uid(),
                source: d.parent,
                target: c.id,
                kind: "branch" as const,
                label: "",
              },
            ]
          : m.links;
        commit({
          ...m,
          cards: [
            ...m.cards.map((x) =>
              x.id === d.parent ? { ...x, collapsed: false } : x,
            ),
            c,
          ],
          links,
        });
        const { x, y, zoom } = flow.getViewport();
        const rect = canvas.current!.getBoundingClientRect();
        if (
          c.x * zoom + x < 10 ||
          c.y * zoom + y < 10 ||
          (c.x + W) * zoom + x > rect.width - 10 ||
          (c.y + H) * zoom + y > rect.height - 80
        )
          void flow.setCenter(c.x + W / 2, c.y + H / 2, {
            zoom,
            duration: duration(),
          });
      } else
        commit({ ...m, cards: m.cards.map((x) => (x.id === c.id ? c : x)) });
      pick(c.id);
    } else if (d.kind === "edge") {
      const e = d.edge,
        links = m.links.filter((l) => l.id !== e.id);
      if (links.length >= 1500)
        throw new Error(
          t("На карте уже 1500 связей", "1500 connections reached"),
        );
      if (
        !canConnect({ ...m, links }, e.source, e.target, e.kind === "branch")
      ) {
        throw new Error(
          t(
            "У этой карточки уже есть родитель или связь замкнёт ветку. Выберите зависимость.",
            "This card already has a parent or would form a loop. Use a dependency.",
          ),
        );
      }
      commit({
        ...m,
        cards:
          e.kind === "branch"
            ? m.cards.map((c) =>
                c.id === e.source ? { ...c, collapsed: false } : c,
              )
            : m.cards,
        links: [...links, e],
      });
      pick("");
    } else if (d.kind === "rename") commit({ ...m, title: title(d.title) });
    else if (d.kind === "new") {
      const next = blank(title(d.title));
      change([...maps, next], next.id);
    } else if (d.kind === "delete") {
      const rest = maps.filter((x) => x !== m);
      if (!rest.length) rest.push(blank(t("Моя карта", "My map")));
      change(rest, rest[0].id);
    }
    setEdit(null);
    canvas.current?.focus({ preventScroll: true });
  }
  function back(redo = false) {
    reset();
    history(redo);
  }
  const actions = {
    t,
    add,
    fold,
    remove,
    connect: linkFrom,
    comments: (id: string, anchor: HTMLButtonElement) => {
      if (thread?.anchor === anchor) {
        discuss(null);
        return;
      }
      if (status !== "saved") {
        say(t("Дождитесь сохранения карты", "Wait for the map to save"));
        return;
      }
      void board.ensure();
      discuss({ id, anchor });
    },
    edit: (id: string) => setEdit({ kind: "card", card: byId.get(id)! }),
    editEdge: (id: string) =>
      setEdit({ kind: "edge", edge: m.links.find((l) => l.id === id)! }),
  };
  function nextMatch() {
    if (!matches.length) return;
    const target =
      matches[
        (matches.findIndex((x) => x.id === selected) + 1) % matches.length
      ];
    if (!hidden.has(target.id)) {
      focus(target.id);
      return;
    }
    let next = m;
    const path: string[] = [];
    let parent = target.id;
    while (true) {
      const edge = m.links.find(
        (e) => e.kind === "branch" && e.target === parent,
      );
      if (!edge) break;
      parent = edge.source;
      path.unshift(parent);
    }
    for (const id of path)
      if (next.cards.find((c) => c.id === id)?.collapsed)
        next = unfold(next, id);
    commit(next);
    const card = next.cards.find((c) => c.id === target.id)!;
    pick(card.id);
    void flow.setCenter(card.x + W / 2, card.y + H / 2, {
      zoom: 1,
      duration: duration(),
    });
  }
  async function picture(copy: boolean) {
    setExporting(true);
    pick("");
    search("");
    try {
      const render = async () => {
        await new Promise(requestAnimationFrame);
        const { renderImage } = await import("./exportImage");
        return renderImage(canvas.current!, visible);
      };
      if (copy) {
        if (!navigator.clipboard?.write || !window.ClipboardItem) throw Error();
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": render() }),
        ]);
        say(t("Карта скопирована в PNG", "Map copied as PNG"));
      } else {
        const blob = await render();
        (await import("./exportImage")).exportImage(blob, m.title);
      }
    } catch {
      say(
        copy
          ? t(
              "Копирование недоступно. Скачайте PNG.",
              "Copy unavailable. Download PNG instead.",
            )
          : t("Не удалось создать PNG", "Could not export image"),
      );
    } finally {
      setExporting(false);
    }
  }
  if (board.denied)
    return (
      <p role="alert">{t("Доступ к доске закрыт", "Board access revoked")}</p>
    );
  const saved = status === "saved",
    busy = status === "saving";
  const statusText = saved
    ? board.example
      ? t("Пример", "Example")
      : t("Сохранено", "Saved")
    : busy
      ? t("Сохраняю…", "Saving…")
      : status === "conflict"
        ? t(
            "Эту же часть карты уже изменили. Скачайте свою копию и обновите страницу.",
            "Conflicting edit. Download your copy before reloading.",
          )
        : status === "invalid"
          ? t(
              "Превышен лимит данных. Отмените изменение.",
              "Board limit reached. Undo the change.",
            )
          : t("Не сохранено. Повторить", "Unsaved. Retry");
  return (
    <Commands.Provider value={actions}>
      <div
        className={"mb-board" + (full ? " mb-full" : "")}
        ref={root}
        onKeyDown={(e) => {
          if (edit || panel || thread) return;
          if (e.key === "Escape") {
            if (finding || selected || connecting) reset();
            else if (full) fullscreen();
            return;
          }
          if (
            (e.target as HTMLElement).closest(
              "input,textarea,button,[role=combobox]",
            )
          )
            return;
          const nodeEl = (e.target as HTMLElement).closest(".react-flow__node");
          if (nodeEl && e.key === "Enter" && !selected) {
            pick(nodeEl.getAttribute("data-id") || "");
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          const meta = e.metaKey || e.ctrlKey;
          if (meta && e.key.toLowerCase() === "z") back(e.shiftKey);
          else if (meta && e.key.toLowerCase() === "f") find(true);
          else if (meta) return;
          else if (e.key === "0") fit();
          else if (
            selectedCard &&
            e.target === canvas.current &&
            e.key === "Tab" &&
            !e.shiftKey
          )
            add(selected);
          else if (selectedCard && e.key === "Enter")
            add(
              m.links.find((e) => e.kind === "branch" && e.target === selected)
                ?.source,
            );
          else if (selectedCard && e.key === "F2") actions.edit(selected);
          else if (
            selectedCard &&
            (e.key === "Delete" || e.key === "Backspace")
          )
            remove(selected);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <div className="mb-top">
          <div className="mb-maps">
            <Select
              value={active}
              aria-label={t("Карты", "Maps")}
              onChange={(e) => board.select(e.target.value)}
            >
              {maps.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title}
                  {board.info[v.id]?.owner === false
                    ? " · " + board.info[v.id].name
                    : ""}
                </option>
              ))}
            </Select>
            <Tool
              label={t("Переименовать карту", "Rename map")}
              click={() => setEdit({ kind: "rename", title: m.title })}
            >
              <Pencil />
            </Tool>
            <Tool
              label={t("Новая карта", "New map")}
              disabled={
                maps.filter((v) => board.info[v.id]?.owner !== false).length >=
                40
              }
              click={() => setEdit({ kind: "new", title: "" })}
            >
              <FilePlus2 />
            </Tool>
            {meta?.owner !== false && (
              <Tool
                label={t("Удалить карту", "Delete map")}
                click={() => setEdit({ kind: "delete", title: m.title })}
              >
                <Trash2 />
              </Tool>
            )}
            <Tool
              label={t("Статусы карты", "Map statuses")}
              click={() => open("categories")}
            >
              <Tags />
            </Tool>
          </div>
          <div className="mb-actions">
            {(saved || busy) && (
              <span role="status" className="mb-status">
                {saved && !board.example && <Check size={15} />}
                {statusText}
              </span>
            )}
            {meta?.owner !== false && (
              <Tool
                label={t("Поделиться картой", "Share map")}
                disabled={!saved}
                click={() => {
                  void board.ensure();
                  open("members");
                }}
              >
                <UserPlus />
                {!!meta?.members && <sup>{meta.members}</sup>}
              </Tool>
            )}
            <Tool
              label={t("Найти карточку", "Find card")}
              click={() => {
                find(!finding);
                search("");
              }}
              active={finding}
            >
              <Search />
            </Tool>
            <Tool
              label={t("Скопировать карту как PNG", "Copy map as PNG")}
              disabled={!visible.length || exporting}
              click={() => picture(true)}
            >
              <Copy />
            </Tool>
            <Tool
              label={t("Сохранить карту как PNG", "Export map as PNG")}
              disabled={!visible.length || exporting}
              click={() => picture(false)}
            >
              <Download />
            </Tool>
            <Tool
              label={
                full
                  ? t("Выйти из полного экрана", "Exit fullscreen")
                  : t("На весь экран", "Fullscreen")
              }
              click={fullscreen}
            >
              {full ? <Minimize /> : <Maximize />}
            </Tool>
          </div>
        </div>
        {!saved && !busy && (
          <div className="mb-alert" role="alert">
            <CloudOff size={16} />
            <button
              onClick={
                status === "conflict" || status === "invalid"
                  ? () => download(maps)
                  : board.flush
              }
            >
              {statusText}
            </button>
          </div>
        )}
        <div
          className="mb-canvas"
          ref={canvas}
          tabIndex={0}
          aria-label={t("Карта связей", "Mind map")}
          onDoubleClick={(e) => {
            if (
              (e.target as HTMLElement).classList.contains("react-flow__pane")
            )
              add(
                undefined,
                flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }),
              );
          }}
        >
          <ReactFlow<Topic, Wire>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView={window.innerWidth >= 960}
            onInit={() => freshFit.current(false)}
            fitViewOptions={fitOptions}
            minZoom={0.12}
            maxZoom={2.8}
            connectionMode={ConnectionMode.Loose}
            onConnect={(c) => connect(c.source, c.target)}
            connectOnClick={false}
            connectionDragThreshold={6}
            onConnectEnd={(event, state) => {
              if (
                state.isValid ||
                !state.fromNode ||
                event.type === "touchcancel"
              )
                return;
              const point =
                "changedTouches" in event ? event.changedTouches[0] : event;
              if (!point) return;
              const x = point.clientX,
                y = point.clientY;
              const el = document.elementFromPoint(x, y);
              if (!el || !canvas.current?.contains(el)) return;
              const target = el
                .closest(".react-flow__node")
                ?.getAttribute("data-id");
              if (target) {
                if (target !== state.fromNode.id)
                  connect(state.fromNode.id, target);
                return;
              }
              if (
                el.closest(".react-flow__pane") &&
                !el.closest(".react-flow__edge,.mb-tools,button")
              ) {
                add(state.fromNode.id, flow.screenToFlowPosition({ x, y }));
              }
            }}
            onNodeClick={(_, n) => {
              canvas.current?.focus({ preventScroll: true });
              if (connecting) connect(connecting, n.id);
              else pick(n.id);
            }}
            onNodeDoubleClick={(_, n) => actions.edit(n.id)}
            onEdgeClick={(_, e) => actions.editEdge(e.id)}
            onPaneClick={() => {
              pick("");
              linkFrom("");
            }}
            onNodesChange={(changes) => {
              for (const c of changes) {
                if (c.type === "position" && c.position) {
                  if (c.dragging) move({ [c.id]: c.position });
                  else if (c.dragging === undefined)
                    commit({
                      ...m,
                      cards: m.cards.map((n) =>
                        n.id === c.id ? { ...n, ...c.position } : n,
                      ),
                    });
                }
                if (c.type === "select" && c.selected) pick(c.id);
              }
            }}
            onNodeDragStop={(_, node) => {
              move({});
              commit({
                ...m,
                cards: m.cards.map((c) =>
                  c.id === node.id
                    ? {
                        ...c,
                        x: Math.round(node.position.x),
                        y: Math.round(node.position.y),
                      }
                    : c,
                ),
              });
            }}
            deleteKeyCode={null}
            multiSelectionKeyCode={null}
            selectionKeyCode={null}
            zoomOnDoubleClick={false}
            nodesFocusable
            edgesFocusable
            onNodeDragStart={(_, n) => pick(n.id)}
          >
            <Background gap={23} size={1.1} color="#dcd9d3" />
          </ReactFlow>
          {!nodes.length && (
            <button className="mb-empty" onClick={() => add()}>
              <Plus size={20} />
              {t("Создать первую карточку", "Create first card")}
            </button>
          )}
          {finding && (
            <div className="mb-tools mb-search">
              <Search size={17} />
              <input
                autoFocus
                placeholder={t("Найти на карте", "Search map")}
                value={query}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") nextMatch();
                }}
              />
              <small>{matches.length}</small>
              <Tool label={t("Следующая", "Next")} click={nextMatch}>
                <ArrowRight />
              </Tool>
              <Tool
                label={t("Закрыть", "Close")}
                click={() => {
                  find(false);
                  search("");
                }}
              >
                <X />
              </Tool>
            </div>
          )}
          {(connecting || message) && (
            <button
              className="mb-message"
              onClick={() => {
                linkFrom("");
                say("");
              }}
            >
              {message ||
                t("Выберите зависимую карточку", "Choose the dependent card")}
              <X size={15} />
            </button>
          )}
          <div className="mb-bottom">
            <div className="mb-tools">
              <Tool
                label={t("Отменить", "Undo")}
                disabled={!board.canUndo}
                click={() => back()}
              >
                <Undo2 />
              </Tool>
              <Tool
                label={t("Повторить", "Redo")}
                disabled={!board.canRedo}
                click={() => back(true)}
              >
                <Redo2 />
              </Tool>
              <Tool
                label={t("Упорядочить дерево", "Arrange tree")}
                click={() => {
                  commit(arrange(m));
                  fit();
                }}
              >
                <Network />
              </Tool>
            </div>
            {selectedCard && !connecting ? (
              <SelectedTools
                card={selectedCard}
                count={groups.get(selected)?.length || 0}
              />
            ) : null}
            <div className="mb-tools">
              <Tool
                label={t("Уменьшить", "Zoom out")}
                click={() => void flow.zoomOut({ duration: duration() })}
              >
                <Minus />
              </Tool>
              <Zoom />
              <Tool
                label={t("Увеличить", "Zoom in")}
                click={() => void flow.zoomIn({ duration: duration() })}
              >
                <Plus />
              </Tool>
              <Tool
                label={t("Показать всю карту", "Fit view")}
                click={() => fit()}
              >
                <span className="mb-fit">
                  <Scan />
                  <Circle fill="currentColor" />
                </span>
              </Tool>
              <Tool
                label={t("Управление доской", "Board controls")}
                click={() => setEdit({ kind: "help", title: "" })}
              >
                <CircleHelp />
              </Tool>
            </div>
          </div>
        </div>
        {panel === "categories" && (
          <Categories
            m={m}
            items={categories}
            commit={commit}
            t={t}
            close={() => open(null)}
          />
        )}
        {panel === "members" && meta?.owner && (
          <Members m={m} t={t} refresh={board.sync} close={() => open(null)} />
        )}
        <AnimatePresence>
          {thread && meta && byId.has(thread.id) && (
            <Comments
              key={active + "/" + thread.id}
              mapId={active}
              t={t}
              anchor={thread.anchor}
              card={byId.get(thread.id)!}
              count={meta.counts[thread.id] ?? 0}
              drafts={drafts.current}
              refresh={board.sync}
              close={() => discuss(null)}
            />
          )}
        </AnimatePresence>
        {edit && (
          <Editor
            t={t}
            categories={categories}
            edit={edit}
            save={save}
            remove={remove}
            cancel={() => setEdit(null)}
          />
        )}
      </div>
    </Commands.Provider>
  );
}
