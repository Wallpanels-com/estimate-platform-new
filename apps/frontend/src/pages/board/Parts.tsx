import {
  createContext,
  memo,
  useContext,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Handle,
  Position,
  MarkerType,
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
  type NodeProps,
  type Node,
  type Edge,
} from "@xyflow/react";
import {
  ChevronRight,
  MessageCircle,
  Pencil,
  Plus,
  Link2,
  Trash2,
  ChevronsLeftRight,
  ChevronsRightLeft,
} from "lucide-react";
import { paper, ink, colors, type Card, type Link, type T } from "./graph";

export type Topic = Node<
  {
    category?: string;
    comments: number;
    card: Card;
    count: number;
    match: boolean;
    faded: boolean;
  },
  "topic"
>;
export type Wire = Edge<{ link: Link; color: string }, "wire">;
export const Commands = createContext<{
  t: T;
  add: (id: string) => void;
  edit: (id: string) => void;
  comments: (id: string) => void;
  fold: (id: string) => void;
  remove: (id: string) => void;
  connect: (id: string) => void;
  editEdge: (id: string) => void;
}>(null!);
export function Tool({
  label,
  children,
  click,
  disabled,
  active = false,
  cls = "",
}: {
  label: string;
  children: ReactNode;
  click: () => void;
  disabled?: boolean;
  active?: boolean;
  cls?: string;
}) {
  return (
    <button
      type="button"
      className={"mb-tool " + cls + (active ? " active" : "")}
      disabled={disabled}
      aria-label={label}
      title={label}
      onClick={click}
    >
      {children}
    </button>
  );
}
export const TopicNode = memo(function TopicNode({
  data,
  selected,
  id,
}: NodeProps<Topic>) {
  const { card: c, count, match, faded } = data;
  const { t, fold, comments } = useContext(Commands);
  return (
    <div
      className={
        "mb-card" +
        (!c.color ? " mb-dark" : "") +
        (selected ? " chosen" : "") +
        (faded ? " faded" : "") +
        (match ? " found" : "")
      }
      style={
        {
          "--branch": colors[c.color],
          "--tone": ink[c.color],
          background: paper[c.color],
        } as CSSProperties
      }
    >
      {Object.values(Position).map((pos) => (
        <Handle
          key={pos}
          id={pos}
          type="source"
          position={pos}
          aria-label={t("Перетащите для связи", "Drag to connect")}
        />
      ))}
      <div className="mb-copy">
        {(data.category || data.comments > 0) && (
          <div className="mb-tagline">
            <span>{data.category}</span>
            {!!data.comments && (
              <button
                type="button"
                className="mb-count nodrag"
                aria-label={
                  t("Комментарии", "Comments") + " · " + data.comments
                }
                onClick={(e) => {
                  e.stopPropagation();
                  comments(id);
                }}
              >
                <MessageCircle size={14} />
                {data.comments}
              </button>
            )}
          </div>
        )}
        <strong>{c.title}</strong>
        {c.note && (
          <span className="mb-note">{c.note.replace(/\s+/g, " ")}</span>
        )}
      </div>
      {!!count && c.collapsed && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            fold(id);
          }}
          className="mb-fold nodrag"
          aria-label={t("Развернуть ветку", "Expand branch")}
        >
          <ChevronRight size={14} />
          {count}
        </button>
      )}
    </div>
  );
});
export function SelectedTools({
  card: c,
  count,
}: {
  card: Card;
  count: number;
}) {
  const { t, add, fold, edit, connect, comments, remove } =
    useContext(Commands);
  return (
    <div className="mb-tools mb-context">
      <Tool label={t("Добавить ветку", "Add branch")} click={() => add(c.id)}>
        <Plus />
      </Tool>
      <Tool
        label={t("Изменить карточку", "Edit card")}
        click={() => edit(c.id)}
      >
        <Pencil />
      </Tool>
      <Tool
        label={t("Добавить зависимость", "Add dependency")}
        click={() => connect(c.id)}
      >
        <Link2 />
      </Tool>
      <Tool label={t("Комментарии", "Comments")} click={() => comments(c.id)}>
        <MessageCircle />
      </Tool>
      {!!count && (
        <Tool
          label={
            c.collapsed
              ? t("Развернуть ветку", "Expand branch")
              : t("Свернуть ветку", "Collapse branch")
          }
          click={() => fold(c.id)}
        >
          {c.collapsed ? <ChevronsLeftRight /> : <ChevronsRightLeft />}
        </Tool>
      )}
      <Tool
        label={t("Удалить карточку", "Delete card")}
        click={() => remove(c.id)}
      >
        <Trash2 />
      </Tool>
    </div>
  );
}
export const WireEdge = memo(function WireEdge(props: EdgeProps<Wire>) {
  const {
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    selected,
    markerEnd,
    data,
  } = props;
  const { editEdge, t } = useContext(Commands);
  const adjust = (pos: Position) =>
    pos === Position.Left || pos === Position.Top ? 6.5 : -6.5;
  const horizontal =
    sourcePosition === Position.Left || sourcePosition === Position.Right;
  const dx = horizontal ? adjust(sourcePosition) : 0,
    dy = horizontal ? 0 : adjust(sourcePosition);
  const [path, x, y] = getBezierPath({
    sourceX: sourceX + dx,
    sourceY: sourceY + dy,
    targetX: targetX - dx,
    targetY: targetY - dy,
    sourcePosition,
    targetPosition,
    curvature: 0.35,
  });
  const dep = data?.link.kind === "dependency";
  return (
    <>
      <BaseEdge
        path={path}
        markerEnd={markerEnd}
        interactionWidth={24}
        style={{
          stroke: selected ? "#282724" : data?.color,
          strokeWidth: selected ? 3 : dep ? 1.8 : 2.5,
          strokeDasharray: dep ? "6 5" : undefined,
          strokeLinecap: "round",
        }}
      />
      {(data?.link.label || selected) && (
        <EdgeLabelRenderer>
          <button
            className="mb-edge-label nodrag nopan"
            style={{
              transform:
                "translate(-50%, -50%) translate(" + x + "px," + y + "px)",
            }}
            onClick={() => editEdge(id)}
          >
            {data?.link.label || t("Изменить", "Edit")}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
export const nodeTypes = { topic: TopicNode };
export const edgeTypes = { wire: WireEdge };
export function wire(e: Link, a: Card, b: Card): Wire {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    h = Math.abs(dx) > 270 || Math.abs(dx) > Math.abs(dy) * 0.85;
  const color = e.kind === "dependency" ? "#78746f" : colors[b.color];
  return {
    ...e,
    type: "wire",
    label: undefined,
    sourceHandle: h ? (dx > 0 ? "right" : "left") : dy > 0 ? "bottom" : "top",
    targetHandle: h ? (dx > 0 ? "left" : "right") : dy > 0 ? "top" : "bottom",
    data: { link: e, color },
    markerEnd:
      e.kind === "dependency"
        ? { type: MarkerType.ArrowClosed, width: 18, height: 18, color }
        : undefined,
  };
}
