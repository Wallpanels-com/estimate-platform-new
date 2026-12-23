import { pageLayout, routeShape } from "./components/loadingLayout";

// Render the requested page even while the main bundle is still in flight.
const root = document.getElementById("root")!;
const layout = pageLayout(location.pathname, location.search);
function paint(shape: ReturnType<typeof routeShape>): HTMLElement {
  const node = document.createElement("div");
  node.className = shape.name;
  node.append(...shape.children.map(paint));
  return node;
}
const frame = document.createElement("div");
frame.className = "pulse-loading sk-root sk-full";
frame.dataset.layout = layout;
frame.setAttribute("role", "status");
frame.setAttribute("aria-label", "Loading…");
frame.append(paint(routeShape(layout, true)));
root.append(frame);
