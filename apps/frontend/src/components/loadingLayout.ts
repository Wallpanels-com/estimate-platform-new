// This description is shared by the pre-React paint, router and data queries.
// Only fixed class names and empty shapes ever reach the DOM.
type Shape = { name: string; children: Shape[] };
const box = (name: string, ...children: Shape[]): Shape => ({ name, children });
const mark = (name = "") => box("sk-mark " + name);
const copies = (count: number, shape: Shape) => Array<Shape>(count).fill(shape);
const line = (...children: Shape[]) => box("sk-line", ...children);
const pair = (...children: Shape[]) => box("sk-pair", ...children);
const stack = (...children: Shape[]) => box("sk-stack", ...children);
const panel = (...children: Shape[]) => box("sk-panel", ...children);
const title = () => mark("sk-title");
const toolbar = () =>
  line(mark("sk-field sk-grow"), mark("sk-field"), mark("sk-field"));
const tabs = () => box("sk-tabs", ...copies(4, mark("sk-chip")));
const person = () => line(mark("sk-circle"), box("sk-caption", mark(), mark()));
const field = () => stack(mark("sk-short"), mark("sk-field sk-wide"));
const rows = (n = 5) =>
  box("sk-rows", ...copies(n, line(person(), mark("sk-trailing"))));
const cards = (n: number) =>
  box(
    "sk-cards sk-n" + n,
    ...copies(
      n,
      panel(line(mark("sk-number"), mark("sk-symbol")), mark("sk-label")),
    ),
  );
const table = (n = 5, avatar = false) => {
  const cells = (head: boolean) =>
    box(
      "sk-cells sk-n" + n + (head ? " sk-th" : ""),
      head ? mark() : avatar ? person() : box("sk-caption", mark(), mark()),
      ...copies(n - 2, mark()),
      mark("sk-trailing"),
    );
  return box("sk-table", cells(true), ...copies(7, cells(false)));
};
const board = () =>
  box(
    "sk-board",
    ...copies(
      3,
      box(
        "sk-lane",
        title(),
        ...copies(3, panel(mark(), mark("sk-label"), person())),
      ),
    ),
  );
const forms = () => panel(title(), ...copies(3, pair(field(), field())));
const interviews = () =>
  box(
    "sk-board",
    ...copies(
      3,
      panel(
        line(mark("sk-circle"), mark("sk-chip")),
        title(),
        mark(),
        line(mark("sk-field"), mark("sk-symbol")),
      ),
    ),
  );
const contactSheet = () =>
  box(
    "sk-entry",
    box("sk-wall", mark("sk-logo")),
    box("sk-narrow", title(), field(), field(), mark("sk-field sk-wide")),
  );
const checklist = () =>
  panel(
    title(),
    mark("sk-wide"),
    ...copies(6, line(mark("sk-symbol"), mark("sk-grow"), mark("sk-trailing"))),
  );
const chat = () => box("sk-chat", ...copies(3, stack(mark(), mark())));
const calendar = () =>
  stack(
    toolbar(),
    panel(
      line(title(), mark("sk-field")),
      box("sk-calendar", ...copies(35, mark())),
    ),
  );
const report = (count = 6) =>
  stack(
    cards(count),
    pair(
      panel(title(), box("pulse-ghost pulse-bars")),
      panel(title(), box("pulse-ghost pulse-ring")),
    ),
  );
const register = (trash = false) =>
  stack(
    ...(trash ? [] : [cards(3)]),
    box(
      "sk-register",
      box(
        "sk-tools",
        mark("sk-field sk-search"),
        ...(trash
          ? []
          : [
              box(
                "sk-managers",
                mark("sk-chip"),
                ...copies(6, mark("sk-circle")),
              ),
            ]),
      ),
      table(6),
    ),
  );
const activity = () =>
  box(
    "sk-board",
    ...copies(6, panel(person(), mark("sk-wide"), mark("sk-label"))),
  );
const plot = () => panel(box("pulse-ghost pulse-bars"));
const history = (count = 4) =>
  box(
    "sk-rows",
    ...copies(count, line(box("sk-caption", mark(), mark()), mark("sk-trailing"))),
  );
const excerpt = () => box("sk-excerpt", mark(), mark("sk-label"));
const editor = () =>
  stack(field(), box("sk-editor", toolbar(), ...copies(3, excerpt())));
const builder = () =>
  stack(
    toolbar(),
    box(
      "sk-builder",
      panel(title(), ...copies(3, mark("sk-photo"))),
      stack(panel(title(), field()), table(4)),
      panel(title(), ...copies(4, box("sk-zone", mark(), mark("sk-label")))),
    ),
  );
const progress = () =>
  stack(
    toolbar(),
    panel(
      title(),
      ...copies(5, line(person(), mark("sk-grow"), mark("sk-trailing"))),
    ),
  );
const shapes = {
  history,
  plot,
  editor,
  builder,
  progress,
  excerpt,
  questions: () =>
    stack(
      field(),
      ...copies(3, line(mark("sk-field sk-grow"), mark("sk-symbol"))),
    ),
  account: () => line(person(), mark("sk-field")),
  dialogues: () => box("sk-dialogues", rows(7), chat()),
  agreement: () => stack(toolbar(), box("sk-price", forms(), mark("sk-sheet"))),
  form: forms,
  paper: () => mark("sk-sheet"),
  items: () =>
    box(
      "sk-rows",
      ...copies(
        5,
        line(mark("sk-symbol"), mark("sk-grow"), mark("sk-trailing")),
      ),
    ),
  files: () => stack(toolbar(), table(4, true)),
  directory: () => table(4, true),

  estimates: () => register(),
  trash: () => register(true),
  crm: () => stack(tabs(), toolbar(), report()),
  marketing: () => stack(
    box("sk-tabs", ...copies(6, mark("sk-chip"))),
    mark("sk-field sk-period"),
    box("sk-marketing-fields", ...copies(6,field())),
    line(mark("sk-chip"),mark("sk-chip")),
    cards(6),
    panel(line(title(), mark("sk-field")), table(9)),
    box("sk-marketing-charts",...copies(3,panel(title(),rows(3)))),
  ),
  payments: () =>
    stack(
      panel(box("sk-filter-grid", ...copies(12, field())), toolbar()),
      title(),
      table(10),
    ),
  price: () => box("sk-price", panel(title(), ...copies(9, mark())), forms()),
  quick: () => box("sk-quick", forms(), panel(title(), rows(3))),

  viewer: () => panel(title(), rows(), mark("sk-trailing")),
  users: (n = 3) => table(n),
  staff: () => stack(cards(4), toolbar(), table(5, true)),
  sales: () => stack(tabs(), toolbar(), activity()),
  activity,
  summary: () => stack(cards(4), table()),
  recruitment: () => stack(toolbar(), toolbar(), table(6, true)),
  candidates: () => table(6, true),
  employees: () => stack(toolbar(), table(6, true)),
  mindMap: () => panel(toolbar(), box("sk-tree", person(), line(person(), person()), line(person(), person()))),
  map: () =>
    panel(
      toolbar(),
      box(
        "sk-tree",
        person(),
        line(person(), person()),
        line(person(), person(), person()),
      ),
    ),
  hrOverview: () =>
    stack(
      cards(5),
      pair(
        panel(title(), box("pulse-ghost pulse-bars")),
        panel(title(), rows(3)),
      ),
    ),
  hrReports: (n = 6) =>
    stack(cards(n), panel(title(), box("pulse-ghost pulse-bars"))),
  calendar,
  interviews,
  responses: () => rows(),
  overview: (n = 4) =>
    stack(
      ...(n ? [cards(n)] : []),
      pair(panel(title(), excerpt()), panel(title(), excerpt())),
    ),
  profile: () => stack(panel(person(), line(mark(), mark())), forms()),
  leave: () => stack(panel(line(title(), mark("sk-field")), mark("sk-wide")), cards(3), toolbar(), table()),
  documents: () => stack(tabs(), panel(rows())),
  library: () =>
    box("sk-price", panel(rows()), panel(title(), mark("sk-sheet"))),
  tasks: () => stack(toolbar(), board()),
  taskList: () => stack(toolbar(), tabs(), rows()),
  checklist,
  chat,
  board,
  interview: () =>
    box(
      "sk-welcome",
      panel(
        title(),
        mark(),
        mark("sk-sheet"),
        line(mark("sk-symbol"), mark("sk-grow")),
        mark("sk-field"),
      ),
    ),
  guide: () =>
    box("sk-board", ...copies(3, panel(mark("sk-symbol"), title(), excerpt()))),
  auth: contactSheet,
  list: () => table(4),
  compact: excerpt,
  video: () => mark("sk-video"),
};
export type Layout = keyof typeof shapes;
export function pageLayout(pathname: string, search: string): Layout {
  const path = pathname
    .replace(/\/+$/, "")
    .replace(/^\/hr-design(?=\/|$)/, "/hr-preview");
  const view = new URLSearchParams(search).get("view");
  switch (path) {
    case "":
      return "estimates";
    case "/trash":
      return "trash";
    case "/pricing-config":
    case "/price-book":
      return "price";
    case "/quick-estimate":
      return "quick";
    case "/users":
      return "users";
    case "/payments":
      return "payments";
    case "/sales-control":
      return "sales";
    case "/crm-reports":
      return new URLSearchParams(search).get("tab") === "marketing" ? "marketing" : "crm";
    case "/hr/staff":
      return view === "chart" ? "map" : "staff";
    case "/hr":
    case "/hr-preview/recruitment":
      return "recruitment";
    case "/hr-preview/employees":
      return view === "map" ? "map" : "employees";
    case "/hr-preview/leave":
      return "calendar";
    case "/hr-preview/documents/library":
      return "library";
    case "/hr-preview/documents":
      return view === "corporate" ? "library" : "files";
    case "/hr-preview/onboarding":
      return "progress";
    case "/hr-preview/reports":
      return "hrReports";
    case "/hr-preview/video-interviews":
      return "interviews";
    case "/hr-preview":
    case "/hr-preview/overview":
      return "hrOverview";
    case "/employee-pilot":
    case "/employee-pilot/overview":
      return "overview";
    case "/employee-pilot/board":
      return "mindMap";
    case "/employee-pilot/profile":
      return "profile";
    case "/employee-pilot/tasks":
      return "tasks";
    case "/employee-pilot/documents":
      return "documents";
    case "/employee-pilot/leave":
      return "leave";
    case "/employee-pilot/onboarding":
      return "checklist";
    case "/onboarding":
      return "guide";
    case "/login":
    case "/register":
      return "auth";
    case "/interview":
    case "/i":
      return "interview";
    default:
      return path.startsWith("/estimates/") ? "builder" : "compact";
  }
}
export function layoutShape(layout: Layout, count?: number) {
  return shapes[layout](count);
}
export function routeShape(layout: Layout, full: boolean) {
  const content = layoutShape(layout);
  if (layout === "auth" || layout === "interview" || layout === "builder")
    return content;
  const subpage = [
    "overview",
    "tasks",
    "profile",
    "mindMap",
    "documents",
    "leave",
    "checklist",
    "hrOverview",
    "hrReports",
    "employees",
    "files",
    "map",
    "library",
    "progress",
    "interviews",
    "calendar",
    "recruitment",
  ].includes(layout);
  const tools = [
    "hrOverview",
    "hrReports",
    "calendar",
    "interviews",
    "documents",
    "checklist",
    "profile",
    "mindMap",
    "files",
    "progress",
    "tasks",
  ].includes(layout)
    ? []
    : [line(mark("sk-circle"), mark("sk-field"), mark("sk-field"))];
  const header = box("sk-heading", title(), ...(layout === "overview"
    ? [line(...copies(3, mark("sk-field")))]
    : layout === "leave" ? [line(mark("sk-field"))] : tools));
  const chrome = full
    ? [box("sk-navigation", mark("sk-logo"), tabs(), mark("sk-account"))]
    : [];
  const controls = [
    "interviews",
    "hrReports",
    "calendar",
    "employees",
    "files",
    "map",
    "library",
  ].includes(layout)
    ? [toolbar()]
    : [];
  if (layout === "hrReports") controls.unshift(tabs());
  if (subpage) controls.unshift(box("sk-subnav", ...copies(6, mark())));
  return box("sk-page", ...chrome, header, ...controls, content);
}
