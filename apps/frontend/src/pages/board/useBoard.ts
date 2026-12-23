import { useCallback, useEffect, useRef, useState } from "react";
import { request, ApiError } from "../../lib/api";
import { type MindMap, type Workspace } from "./graph";

export const endpoint = "/employee-pilot/board";
type Status = "saved" | "saving" | "conflict" | "offline" | "invalid";
type Snapshot = { maps: MindMap[]; active: string };

export function useBoard(initial: Workspace, key: string) {
  const [current, setCurrent] = useState<Snapshot>(() => {
    let last: string | null = null;
    try {
      last = sessionStorage.getItem(key);
    } catch {}
    return {
      maps: initial.maps,
      active: initial.maps.find((v) => v.id === last)?.id ?? initial.maps[0].id,
    };
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(key, current.active);
    } catch {}
  }, [key, current.active]);
  const latest = useRef(current);
  const past = useRef<Snapshot[]>([]),
    future = useRef<Snapshot[]>([]);
  const revision = useRef(initial.revision);
  const [status, setStatus] = useState<Status>("saved");
  const queue = useRef<MindMap[] | null>(null);
  const sending = useRef(false),
    blocked = useRef(false);
  const flush = useCallback(async () => {
    if (sending.current || blocked.current || !queue.current) return;
    sending.current = true;
    setStatus("saving");
    try {
      while (queue.current) {
        const maps: MindMap[] = queue.current;
        const body = JSON.stringify({ revision: revision.current, maps });
        const res = await request<{ revision: number }>(endpoint, {
          method: "PUT",
          body,
          keepalive: body.length < 14000,
        });
        revision.current = res.revision;
        if (queue.current === maps) queue.current = null;
      }
      setStatus("saved");
    } catch (e) {
      blocked.current = e instanceof ApiError && e.status === 409;
      setStatus(
        blocked.current
          ? "conflict"
          : e instanceof ApiError && [413, 422].includes(e.status)
            ? "invalid"
            : "offline",
      );
    } finally {
      sending.current = false;
    }
  }, []);
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (queue.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", warn);
    window.addEventListener("online", flush);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("online", flush);
    };
  }, [flush]);
  function apply(next: Snapshot) {
    latest.current = next;
    setCurrent(next);
    queue.current = next.maps;
    void flush();
  }
  function change(maps: MindMap[], active = latest.current.active) {
    past.current = [...past.current.slice(-59), latest.current];
    future.current = [];
    apply({ maps, active });
  }
  function history(redo: boolean) {
    const from = redo ? future : past,
      to = redo ? past : future;
    const item = from.current.pop();
    if (item) {
      to.current.push(latest.current);
      apply(item);
    }
  }
  function select(active: string) {
    latest.current = { ...latest.current, active };
    setCurrent(latest.current);
  }
  return {
    current,
    change,
    select,
    status,
    flush,
    history,
    example: revision.current === 0,
    canUndo: !!past.current.length,
    canRedo: !!future.current.length,
  };
}
