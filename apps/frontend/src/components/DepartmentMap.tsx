import { useEffect, useLayoutEffect, useRef, useMemo, useState } from "react";
import {
  Background,
  Handle,
  Panel,
  Position,
  ReactFlow,
  useReactFlow,
  useStore,
  type Node,
  type NodeProps,
  type Edge,
} from "@xyflow/react";
import {
  ArrowLeft,
  ChevronRight,
  MapPin,
  Minus,
  Network,
  Plus,
  Scan,
  UsersRound,
} from "lucide-react";
import { countLabel } from "../lib/employeePilot";
import { previewText, type PreviewRow } from "../lib/hrPreview";
import {
  branchLayout,
  departmentPlaces,
  departments,
  mapMetrics,
  mapPlace,
  type Department,
  type Place,
} from "../lib/departmentMap";
import EmployeeAvatar from "./EmployeeAvatar";
import "./department-map.css";

type MapProps = { rows: PreviewRow[]; onSelect: (person: PreviewRow) => void };
type Hub = Node<{ name: string; count: number; details: boolean }, "hub">;
type Branch = Node<
  {
    side: "left" | "right";
    person?: PreviewRow;
    team?: Department;
    compact: boolean;
    open: () => void;
    highlight: (id: string | null) => void;
  },
  "branch"
>;
type ChartNode = Hub | Branch;

const employeeCount = (n: number) =>
  countLabel(n, "сотрудник", "сотрудника", "сотрудников");

function Centre({ data }: NodeProps<Hub>) {
  return (
    <div className="dm-hub">
      <Handle type="source" position={Position.Left} id="left" />
      {data.details ? <UsersRound size={22} /> : <Network size={22} />}
      <strong title={data.name}>{data.name}</strong>
      <span>{employeeCount(data.count)}</span>
      <Handle type="source" position={Position.Right} id="right" />
    </div>
  );
}

function Marker({ place }: { place: Place }) {
  return place.code ? (
    <span className={`dm-flag dm-flag-${place.code}`} aria-hidden />
  ) : (
    <MapPin size={13} aria-hidden />
  );
}

function Team({ team, compact }: { team: Department; compact: boolean }) {
  const places = departmentPlaces(team.members);
  const limit = compact || places.length > 3 ? 2 : 3;
  const allPlaces = places
    .map(({ place, count }) => `${place.label} · ${count}`)
    .join("\n");
  return (
    <>
      <span className="dm-team-name">
        <strong title={team.name}>{team.name}</strong>
        <span>{team.members.length}</span>
        <ChevronRight size={16} aria-hidden />
      </span>
      <span className="dm-team-line">
        <span className="dm-stack">
          {team.members.slice(0, limit).map((row, i) => (
            <EmployeeAvatar key={i} row={row} size={32} />
          ))}
        </span>
        {places.length > 0 && (
          <span className="dm-places" title={allPlaces} aria-label={allPlaces}>
            {places.slice(0, limit).map(({ place, count }) => (
              <span key={place.code || place.label}>
                <Marker place={place} />
                {count}
              </span>
            ))}
            {places.length > limit && <span>+{places.length - limit}</span>}
          </span>
        )}
      </span>
    </>
  );
}

function Person({ row }: { row: PreviewRow }) {
  const place = mapPlace(row);
  const status = previewText(row.status).trim().toLowerCase();
  const inactive = status === "inactive",
    paused = status === "paused";
  const name = previewText(row.name) || "Без имени";
  const role = previewText(row.title) || previewText(row.role);
  return (
    <span className="dm-person">
      <EmployeeAvatar row={row} size={42} />
      <span className="dm-identity">
        <strong title={name}>{name}</strong>
        {role && <span title={role}>{role}</span>}
        {(place || paused || inactive) && (
          <span className="dm-location">
            {place && (
              <>
                <Marker place={place} />
                <span title={place.label}>{place.label}</span>
              </>
            )}
            {(paused || inactive) && (
              <span className={paused ? "dm-paused" : "dm-inactive"}>
                {paused ? "На паузе" : "Не работает"}
              </span>
            )}
          </span>
        )}
      </span>
    </span>
  );
}

function Leaf({ data, id }: NodeProps<Branch>) {
  return (
    <>
      <Handle
        type="target"
        position={data.side === "left" ? Position.Right : Position.Left}
      />
      <button
        className="dm-leaf nopan nodrag"
        type="button"
        aria-label={
          data.team
            ? `${data.team.name}, ${employeeCount(data.team.members.length)}`
            : undefined
        }
        onMouseEnter={() => data.highlight(id)}
        onMouseLeave={() => data.highlight(null)}
        onFocus={() => data.highlight(id)}
        onBlur={() => data.highlight(null)}
        onClick={data.open}
      >
        {data.team && <Team team={data.team} compact={data.compact} />}
        {data.person && <Person row={data.person} />}
      </button>
    </>
  );
}

const nodeTypes = { hub: Centre, branch: Leaf };
const fitOptions = {
  padding: { x: "16px", top: "61px", bottom: "66px" },
  maxZoom: 1.15,
} as const;

function ZoomBar() {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const zoom = useStore((s) => s.transform[2]);
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  useEffect(() => {
    if (width && height) void fitView(fitOptions);
  }, [width, height, fitView]);
  return (
    <Panel className="dm-tools" position="bottom-left">
      <button
        type="button"
        aria-label="Уменьшить"
        disabled={zoom <= 0.45}
        onClick={() => void zoomOut()}
      >
        <Minus size={16} />
      </button>
      <output>{Math.round(zoom * 100)}%</output>
      <button
        type="button"
        aria-label="Увеличить"
        disabled={zoom >= 1.8}
        onClick={() => void zoomIn()}
      >
        <Plus size={16} />
      </button>
      <button
        type="button"
        aria-label="Вместить карту"
        title="Вместить карту"
        onClick={() => void fitView(fitOptions)}
      >
        <Scan size={16} />
      </button>
    </Panel>
  );
}

export default function DepartmentMap({ rows, onSelect }: MapProps) {
  const canvas = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(false);
  const hasPeople = rows.length > 0;
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const measure = () => setCompact(element.clientWidth < 820);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasPeople]);
  const groups = useMemo(() => departments(rows), [rows]);
  const [selection, setSelection] = useState<string | null>(null);

  const [highlighted, highlight] = useState<string | null>(null);
  const department =
    groups.length === 1 ? groups[0] : groups.find((g) => g.name === selection);
  const entries = department?.members.length ?? groups.length;
  const metrics = mapMetrics(compact, !!department);
  const contentHeight =
    Math.ceil(entries / 2) * (metrics.leaf.height + metrics.spacing) + 124;
  // Clear a stale drill-down when a directory filter excludes its department.
  useEffect(() => {
    if (selection && !groups.some((g) => g.name === selection)) {
      setSelection(null);
    }
  }, [groups, selection]);

  useLayoutEffect(() => {
    if (canvas.current) canvas.current.scrollTop = 0;
  }, [department?.name]);
  const nodes = useMemo(() => {
    const metrics = mapMetrics(compact, !!department);
    const hub: Hub = {
      id: "hub",
      type: "hub",
      ...metrics.hub,
      measured: metrics.hub,
      position: { x: 0, y: 0 },
      data: {
        name: department?.name ?? "Команда",
        count: department?.members.length ?? rows.length,
        details: !!department,
      },
    };
    const branches = branchLayout(entries, compact, !!department).map(
      ({ side, position }, i): Branch => {
        const person = department?.members[i];
        const team = department ? undefined : groups[i];
        return {
          id: `leaf-${i}`,
          type: "branch",
          position,
          ...metrics.leaf,
          measured: metrics.leaf,
          data: {
            side,
            compact,
            person,
            team,
            highlight,
            open: () => {
              highlight(null);
              if (person) onSelect(person);
              if (team) {
                setSelection(team.name);
              }
            },
          },
        };
      },
    );
    return [hub, ...branches];
  }, [department, groups, rows.length, entries, onSelect, compact]);
  const edges = useMemo(
    () =>
      nodes.flatMap((node): Edge[] =>
        node.type === "branch"
          ? [
              {
                id: `link-${node.id}`,
                source: "hub",
                sourceHandle: node.data.side,
                target: node.id,
                className: highlighted === node.id ? "dm-trace" : "",
              },
            ]
          : [],
      ),
    [highlighted, nodes],
  );

  if (!rows.length) return null;
  return (
    <section
      ref={canvas}
      className={compact ? "dm-canvas dm-compact" : "dm-canvas"}
      aria-label="Карта отделов"
    >
      <div
        className="dm-graph"
        style={{ height: entries <= 14 ? "100%" : contentHeight }}
      >
        <ReactFlow<ChartNode>
          key={JSON.stringify([department?.name, entries, compact])}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={fitOptions}
          minZoom={0.45}
          maxZoom={1.8}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          deleteKeyCode={null}
          zoomOnScroll={false}
          preventScrolling={false}
          zoomOnDoubleClick={false}
        >
          <Background gap={20} size={1} color="#c3d0c9" />
          <ZoomBar />
          {department && groups.length > 1 && (
            <Panel position="top-left" className="dm-tools">
              <button
                type="button"
                onClick={() => {
                  setSelection(null);

                  highlight(null);
                }}
              >
                <ArrowLeft size={16} />
                Все отделы
              </button>
            </Panel>
          )}
        </ReactFlow>
      </div>
    </section>
  );
}
