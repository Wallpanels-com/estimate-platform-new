export type Card = {
  id: string;
  title: string;
  note: string;
  color: number;
  x: number;
  y: number;
  collapsed: boolean;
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
};
export type Workspace = { maps: MindMap[]; revision: number };
export type T = (ru: string, en: string) => string;
export const uid = () => crypto.randomUUID();
export const colors = [
  "#282724",
  "#ce6836",
  "#547ba7",
  "#57836f",
  "#9370a4",
  "#c18b28",
  "#be5364",
];
export const W = 202,
  H = 76;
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
    -282,
    -102,
  );
  const b = add(
    root,
    t("Производство", "Production"),
    t("Первая партия", "First batch"),
    3,
    -282,
    102,
  );
  const c = add(
    root,
    t("Маркетинг", "Marketing"),
    t("Подготовка к запуску", "Launch preparation"),
    1,
    282,
    -102,
  );
  const d = add(
    root,
    t("Продажи", "Sales"),
    t("Работа с клиентами", "Client outreach"),
    4,
    282,
    102,
  );
  add(
    a,
    t("Палитра", "Palette"),
    t("Подобрать оттенки", "Choose finishes"),
    2,
    -558,
    -160,
  );
  add(
    a,
    t("Визуализации", "Renderings"),
    t("Три варианта панелей", "Three panel designs"),
    2,
    -558,
    -46,
  );
  add(
    b,
    t("Образцы", "Samples"),
    t("Проверить качество", "Check quality"),
    3,
    -558,
    126,
  );
  add(
    c,
    t("Съёмка", "Photo shoot"),
    t("Согласовать кадры", "Plan the shots"),
    1,
    558,
    -160,
  );
  const catalog = add(
    c,
    t("Каталог", "Catalogue"),
    t("Фото и размеры", "Photos and dimensions"),
    1,
    558,
    -46,
  );
  const pitch = add(
    d,
    t("Презентация", "Presentation"),
    t("Для партнёров", "For partners"),
    4,
    558,
    126,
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
  const nonRoots = new Set(
    m.links.filter((e) => e.kind === "branch").map((e) => e.target),
  );
  const placed = new Map<string, Card>();
  function place(id: string, x: number, top: number, dir: number): number {
    const c = byId.get(id)!;
    let bottom = top;
    for (const child of groups.get(id) || [])
      bottom = place(child, x + dir * 284, bottom, dir);
    bottom = Math.max(bottom, top + 126);
    placed.set(id, { ...c, x, y: (top + bottom) / 2 - 63 });
    return bottom;
  }
  let cursor = 0;
  for (const root of m.cards.filter((c) => !nonRoots.has(c.id))) {
    const kids = groups.get(root.id) || [];
    const sides = [
      kids.filter((k) => byId.get(k)!.x < root.x),
      kids.filter((k) => byId.get(k)!.x >= root.x),
    ];
    let depth = 126;
    for (const [i, ids] of sides.entries()) {
      const dir = i === 0 ? -1 : 1;
      let top = cursor;
      for (const id of ids) top = place(id, 284 * dir, top, dir);
      depth = Math.max(depth, top - cursor);
    }
    placed.set(root.id, { ...root, x: 0, y: cursor + depth / 2 - 63 });
    cursor += depth + 62;
  }
  return { ...m, cards: m.cards.map((c) => placed.get(c.id)!) };
}
export function unoccupied(m: MindMap, x: number, y: number) {
  let j = 0;
  while (
    m.cards.some(
      (c) =>
        Math.abs(c.x - x) < W + 16 && Math.abs(c.y - (y + j * 114)) < H + 22,
    )
  )
    j = j > 0 ? -j : 1 - j;
  return { x: Math.round(x), y: Math.round(y + j * 114) };
}
