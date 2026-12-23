import { useLocation } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import {
  layoutShape,
  pageLayout,
  routeShape,
  type Layout,
} from "./loadingLayout";

function render(shape: ReturnType<typeof layoutShape>, index = 0): JSX.Element {
  return (
    <div key={index} className={shape.name}>
      {shape.children.map(render)}
    </div>
  );
}
export function RouteLoading({ full = false }: { full?: boolean }) {
  const { pathname, search } = useLocation();
  const { t } = useI18n();
  const layout = pageLayout(pathname, search);
  return (
    <div
      className={"pulse-loading sk-root" + (full ? " sk-full" : "")}
      data-layout={layout}
      role="status"
      aria-label={t("Loading…")}
    >
      {render(routeShape(layout, full))}
    </div>
  );
}

export function Loading({
  label = "Loading…",
  layout = "compact",
  count,
}: {
  label?: string;
  layout?: Layout;
  count?: number;
}) {
  const { t } = useI18n();
  return (
    <div
      className="pulse-loading sk-root"
      data-layout={layout}
      role="status"
      aria-label={t(label)}
    >
      {render(layoutShape(layout, count))}
    </div>
  );
}
