export type Card = {
  id: string;
  title: string;
  note: string;
  color: number;
  x: number;
  y: number;
  collapsed: boolean;
  status?: string;
  icon?: string;
};
export type Link = {
  id: string;
  source: string;
  target: string;
  kind: "branch" | "dependency";
  label: string;
};
export type MindMap = {
  id: string;
  title: string;
  cards: Card[];
  links: Link[];
  statuses?: Category[];
};
export type Category = { id: string; name: string; color: number };
export type Info = {
  revision: number;
  activity: number;
  owner: boolean;
  name: string;
  members: number;
  counts: Record<string, number>;
};
export type Workspace = {
  maps: MindMap[];
  stamp: string;
  info: Record<string, Info>;
};
export const defaults = (t: T): Category[] => [
  { id: "task", name: t("Задача", "Task"), color: 6 },
  { id: "risk", name: t("Барьер", "Barrier"), color: 1 },
  { id: "solve", name: t("Решение", "Solution"), color: 3 },
  { id: "action", name: t("Действие", "Action"), color: 2 },
  { id: "tell", name: t("Уведомить", "Notify"), color: 4 },
  { id: "test", name: t("Проверка", "Check"), color: 5 },
];
export const paper = [
  "#282724",
  "#ffdbb9",
  "#d1e5ff",
  "#c3f0db",
  "#e7daff",
  "#ffebad",
  "#ffd3d9",
];
export const ink = [
  "#fff",
  "#873f15",
  "#235286",
  "#215f42",
  "#69438f",
  "#774f11",
  "#962f3c",
];

export type T = (ru: string, en: string) => string;
export const uid = () => crypto.randomUUID();
export const colors = [
  "#282724",
  "#d86a2e",
  "#477fd1",
  "#269868",
  "#9366bf",
  "#c18b28",
  "#db5263",
];
export const W = 254,
  H = 158;
export function card(title: string, color = 1, x = 0, y = 0, note = ""): Card {
  return { id: uid(), title, color, x, y, note, collapsed: false };
}
export function blank(title: string): MindMap {
  return { id: uid(), title, cards: [card(title, 0)], links: [] };
}
export function sample(t: T) {
  const m = blank(t("Запуск коллекции", "Collection launch"));
  const root = m.cards[0];
  function add(
    parent: Card,
    name: string,
    note: string,
    color: number,
    x: number,
    y: number,
  ) {
    const row = card(name, color, x, y, note);
    m.cards.push(row);
    m.links.push({
      id: uid(),
      source: parent.id,
      target: row.id,
      kind: "branch",
      label: "",
    });
    return row;
  }
  const a = add(
    root,
    t("Дизайн", "Design"),
    t("Материалы и фактуры", "Materials and textures"),
    2,
    -344,
    -196,
  );
  const b = add(
    root,
    t("Производство", "Production"),
    t("Первая партия", "First batch"),
    3,
    -344,
    196,
  );
  const c = add(
    root,
    t("Маркетинг", "Marketing"),
    t("Подготовка к запуску", "Launch preparation"),
    1,
    344,
    -196,
  );
  const d = add(
    root,
    t("Продажи", "Sales"),
    t("Работа с клиентами", "Client outreach"),
    4,
    344,
    196,
  );
  add(
    a,
    t("Палитра", "Palette"),
    t("Подобрать оттенки", "Choose finishes"),
    2,
    -688,
    -290,
  );
  add(
    a,
    t("Визуализации", "Renderings"),
    t("Три варианта панелей", "Three panel designs"),
    2,
    -688,
    -95,
  );
  add(
    b,
    t("Образцы", "Samples"),
    t("Проверить качество", "Check quality"),
    3,
    -688,
    196,
  );
  add(
    c,
    t("Съёмка", "Photo shoot"),
    t("Согласовать кадры", "Plan the shots"),
    1,
    688,
    -290,
  );
  const catalog = add(
    c,
    t("Каталог", "Catalogue"),
    t("Фото и размеры", "Photos and dimensions"),
    1,
    688,
    -95,
  );
  const pitch = add(
    d,
    t("Презентация", "Presentation"),
    t("Для партнёров", "For partners"),
    4,
    688,
    196,
  );
  m.links.push({
    id: uid(),
    source: catalog.id,
    target: pitch.id,
    kind: "dependency",
    label: t("После вёрстки", "Once typeset"),
  });
  return m;
}
export function children(m: MindMap) {
  const groups = new Map<string, string[]>();
  for (const e of m.links)
    if (e.kind === "branch") {
      if (!groups.has(e.source)) groups.set(e.source, []);
      groups.get(e.source)!.push(e.target);
    }
  return groups;
}
export function hiddenCards(m: MindMap) {
  const groups = children(m),
    hidden = new Set<string>();
  const hide = (id: string) => {
    for (const sub of groups.get(id) || [])
      if (!hidden.has(sub)) {
        hidden.add(sub);
        hide(sub);
      }
  };
  m.cards.forEach((c) => {
    if (c.collapsed) hide(c.id);
  });
  return hidden;
}
export function canConnect(
  m: MindMap,
  source: string,
  target: string,
  branch: boolean,
) {
  if (
    source === target ||
    m.links.some((e) => e.source === source && e.target === target)
  )
    return false;
  if (!branch) return true;
  const parent = new Map(
    m.links.filter((e) => e.kind === "branch").map((e) => [e.target, e.source]),
  );
  if (parent.has(target)) return false;
  for (let id: string | undefined = source; id; id = parent.get(id))
    if (id === target) return false;
  return true;
}
// Lay out a forest by subtree height. Cross-links never change the hierarchy.
export function arrange(m: MindMap) {
  const groups = children(m),
    byId = new Map(m.cards.map((c) => [c.id, c]));
  for (const card of m.cards) if (card.collapsed) groups.delete(card.id);
  const nonRoots = new Set(
    m.links.filter((e) => e.kind === "branch").map((e) => e.target),
  );
  const placed = new Map<string, Card>();
  function place(id: string, x: number, top: number, dir: number): number {
    const c = byId.get(id)!;
    let bottom = top;
    for (const child of groups.get(id) || [])
      bottom = place(child, x + dir * 344, bottom, dir);
    bottom = Math.max(bottom, top + 196);
    placed.set(id, { ...c, x, y: (top + bottom) / 2 - 79 });
    return bottom;
  }
  let cursor = 0;
  for (const root of m.cards.filter((c) => !nonRoots.has(c.id))) {
    const kids = groups.get(root.id) || [];
    const sides = [
      kids.filter((k) => byId.get(k)!.x < root.x),
      kids.filter((k) => byId.get(k)!.x >= root.x),
    ];
    let depth = 196;
    for (const [i, ids] of sides.entries()) {
      const dir = i === 0 ? -1 : 1;
      let top = cursor;
      for (const id of ids) top = place(id, 344 * dir, top, dir);
      depth = Math.max(depth, top - cursor);
    }
    placed.set(root.id, { ...root, x: 0, y: cursor + depth / 2 - 79 });
    cursor += depth + 62;
  }
  return { ...m, cards: m.cards.map((c) => placed.get(c.id) ?? c) };
}
export function unoccupied(m: MindMap, x: number, y: number) {
  let j = 0;
  while (
    m.cards.some(
      (c) =>
        Math.abs(c.x - x) < W + 16 && Math.abs(c.y - (y + j * 196)) < H + 22,
    )
  )
    j = j > 0 ? -j : 1 - j;
  return { x: Math.round(x), y: Math.round(y + j * 196) };
}

// Preserve manual positions unless expanding a branch would cover other cards.
export function unfold(m: MindMap, id: string) {
  const oldHidden = hiddenCards(m);
  const next = {
    ...m,
    cards: m.cards.map((c) =>
      c.id === id ? { ...c, collapsed: !c.collapsed } : c,
    ),
  };
  const hidden = hiddenCards(next);
  const visible = next.cards.filter((c) => !hidden.has(c.id));
  const revealed = visible.filter((c) => oldHidden.has(c.id));
  if (
    !revealed.some((a) =>
      visible.some(
        (b) =>
          a.id !== b.id &&
          Math.abs(a.x - b.x) < W + 6 &&
          Math.abs(a.y - b.y) < H + 6,
      ),
    )
  )
    return next;
  return arrange(next);
}
