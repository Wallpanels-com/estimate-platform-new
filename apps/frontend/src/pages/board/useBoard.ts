import { useCallback, useEffect, useRef, useState } from "react";
import { request, ApiError } from "../../lib/api";
import { type MindMap, type Workspace, blank, type T } from "./graph";

export const endpoint = "/employee-pilot/board";
type Status = "saved" | "saving" | "conflict" | "offline" | "invalid";
type Snapshot = { maps: MindMap[]; active: string };
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

// Three-way merge by entity and field. Competing edits to the same property
// must be reviewed; moves, new cards and independent text edits can coexist.
export function reconcile(
  before: MindMap,
  local: MindMap,
  remote: MindMap,
): MindMap {
  function field<T>(a: T, b: T, c: T): T {
    if (same(a, b)) return c;
    if (same(a, c) || same(b, c)) return b;
    throw new Error("Concurrent edit");
  }
  function rows<T extends { id: string }>(a: T[], b: T[], c: T[]) {
    const index = (arr: T[]) => new Map(arr.map((r) => [r.id, r]));
    const old = index(a),
      mine = index(b),
      theirs = index(c);
    const out: T[] = [];
    for (const id of new Set([...theirs.keys(), ...mine.keys()])) {
      const x = old.get(id),
        y = mine.get(id),
        z = theirs.get(id);
      if (!x || !y || !z) {
        const v = field(x, y, z);
        if (v) out.push(v);
        continue;
      }
      const merged = { ...z };
      for (const k of new Set([
        ...Object.keys(x),
        ...Object.keys(y),
        ...Object.keys(z),
      ]) as Set<keyof T>)
        merged[k] = field(x[k], y[k], z[k]);
      out.push(merged);
    }
    return out;
  }
  const result = {
    ...remote,
    title: field(before.title, local.title, remote.title),
    cards: rows(before.cards, local.cards, remote.cards),
    links: rows(before.links, local.links, remote.links),
    statuses:
      local.statuses || remote.statuses
        ? rows(
            before.statuses || [],
            local.statuses || [],
            remote.statuses || [],
          )
        : undefined,
  };
  const ids = new Set(result.cards.map((c) => c.id));
  if (
    result.links.some((e) => !ids.has(e.source) || !ids.has(e.target)) ||
    result.cards.some(
      (c) => c.status && !result.statuses?.some((s) => s.id === c.status),
    )
  )
    throw new Error("Missing relation");
  return result;
}

export function useBoard(initial: Workspace, key: string, t: T) {
  const [current, setCurrent] = useState<Snapshot>(() => {
    let last: string | null = null;
    try {
      last = sessionStorage.getItem(key);
    } catch {}
    const target = new URLSearchParams(location.search).get("map");
    if (target) last = target;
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
  const latest = useRef(current),
    base = useRef(initial);
  const [info, setInfo] = useState(initial.info);
  const past = useRef<Snapshot[]>([]),
    future = useRef<Snapshot[]>([]);
  const [status, setStatus] = useState<Status>("saved");
  const [denied, deny] = useState(false);
  const dirty = useRef(new Set<string>()),
    sending = useRef(false),
    blocked = useRef(false);
  const paused = useRef(false),
    version = useRef(0),
    reading = useRef(false);
  function replace(s: Snapshot) {
    latest.current = s;
    setCurrent(s);
  }
  function clearHistory() {
    past.current = [];
    future.current = [];
  }
  const sync = useCallback(async () => {
    if (
      document.hidden ||
      paused.current ||
      dirty.current.size ||
      reading.current ||
      sending.current
    )
      return;
    reading.current = true;
    const step = version.current;
    try {
      const data = await request<Workspace>(
        endpoint + "?since=" + base.current.stamp,
        { cache: "no-store" },
      );
      if (
        !data.maps ||
        step !== version.current ||
        paused.current ||
        dirty.current.size
      )
        return;
      const old = latest.current;
      const maps = data.maps.map((m) =>
        base.current.info[m.id]?.revision === data.info[m.id].revision
          ? (old.maps.find((v) => v.id === m.id) ?? m)
          : m,
      );
      if (!maps.length) maps.push(blank(t("Моя карта", "My map")));
      if (
        old.maps.length !== maps.length ||
        maps.some((m) => !old.maps.includes(m))
      )
        clearHistory();
      base.current = data;
      setInfo(data.info);
      replace({
        maps,
        active: maps.some((v) => v.id === old.active) ? old.active : maps[0].id,
      });
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) deny(true);
    } finally {
      reading.current = false;
    }
  }, [key]);
  const flush = useCallback(async () => {
    if (sending.current || blocked.current || !dirty.current.size) return;
    sending.current = true;
    setStatus("saving");
    let retries = 0;
    try {
      while (dirty.current.size) {
        const id = dirty.current.values().next().value!;
        const content = latest.current.maps.find((m) => m.id === id);
        const meta = base.current.info[id];
        const revision = meta?.revision ?? 0;
        const nextInfo = { ...base.current.info };
        try {
          if (content) {
            const body = JSON.stringify({ revision, content });
            const res = await request<{ revision: number }>(
              endpoint + "/maps",
              { method: "PUT", body, keepalive: body.length < 14000 },
            );
            nextInfo[id] = {
              ...(meta ?? {
                owner: true,
                name: "",
                members: 0,
                counts: {},
                activity: 0,
              }),
              revision: res.revision,
            };
          } else if (revision) {
            await request(endpoint + "/maps/" + id + "?revision=" + revision, {
              method: "DELETE",
            });
            delete nextInfo[id];
          }
        } catch (e) {
          if (
            e instanceof ApiError &&
            e.status === 409 &&
            content &&
            revision &&
            retries++ < 2
          ) {
            const server = await request<Workspace>(endpoint, {
              cache: "no-store",
            });
            const remote = server.maps.find((m) => m.id === id);
            const original = base.current.maps.find((m) => m.id === id);
            const mine = latest.current.maps.find((m) => m.id === id);
            if (!remote || !original || !mine) throw e;
            let merged;
            try {
              merged = reconcile(original, mine, remote);
            } catch {
              throw e;
            }
            base.current = {
              ...base.current,
              maps: base.current.maps.map((m) => (m.id === id ? remote : m)),
              info: { ...nextInfo, [id]: server.info[id] },
            };
            clearHistory();
            replace({
              ...latest.current,
              maps: latest.current.maps.map((m) => (m.id === id ? merged : m)),
            });
            continue;
          }
          if (e instanceof ApiError && e.status === 404) {
            // A revoked map must disappear without losing any other pending writes.
            dirty.current.delete(id);
            const maps = latest.current.maps.filter((m) => m.id !== id);
            if (!maps.length) maps.push(blank(t("Моя карта", "My map")));
            clearHistory();
            replace({
              maps,
              active: maps.some((m) => m.id === latest.current.active)
                ? latest.current.active
                : maps[0].id,
            });
            base.current = { ...base.current, stamp: "" };
            continue;
          }
          throw e;
        }
        base.current = {
          ...base.current,
          maps: [
            ...base.current.maps.filter((m) => m.id !== id),
            ...(content ? [content] : []),
          ],
          info: nextInfo,
        };
        setInfo(nextInfo);
        if (latest.current.maps.find((m) => m.id === id) === content)
          dirty.current.delete(id);
      }
      setStatus("saved");
    } catch (e) {
      const code = e instanceof ApiError ? e.status : 0;
      if (code === 403) deny(true);
      blocked.current = code === 409;
      setStatus(
        blocked.current
          ? "conflict"
          : [413, 422].includes(code)
            ? "invalid"
            : "offline",
      );
    } finally {
      sending.current = false;
    }
  }, []);
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (dirty.current.size) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    const timer = setInterval(sync, 3000);
    window.addEventListener("beforeunload", warn);
    window.addEventListener("online", flush);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("online", flush);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [sync, flush]);
  function apply(next: Snapshot) {
    version.current++;
    const old = latest.current.maps;
    for (const m of old)
      if (!next.maps.some((n) => n.id === m.id)) dirty.current.add(m.id);
    for (const m of next.maps) if (!old.includes(m)) dirty.current.add(m.id);
    replace(next);
    void flush();
  }
  function change(maps: MindMap[], active = latest.current.active) {
    if (maps.length !== latest.current.maps.length) clearHistory();
    else {
      past.current = [...past.current.slice(-59), latest.current];
      future.current = [];
    }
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
    replace({ ...latest.current, active });
  }
  function ensure() {
    const id = latest.current.active;
    if (!base.current.info[id]) {
      version.current++;
      dirty.current.add(id);
      return flush();
    }
  }
  return {
    current,
    change,
    select,
    status,
    flush,
    history,
    example: !info[current.active],
    info,
    denied,
    paused,
    sync,
    ensure,
    canUndo: !!past.current.length,
    canRedo: !!future.current.length,
  };
}
