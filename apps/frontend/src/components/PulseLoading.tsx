import { useI18n } from "../lib/i18n";

type Layout = "compact" | "list" | "overview" | "chart";

export function Loading({
  label = "Loading…",
  layout = "compact",
  count = 4,
  plot = true,
}: {
  label?: string;
  layout?: Layout;
  count?: number;
  plot?: boolean;
}) {
  const { t } = useI18n();
  const charts = layout === "chart";
  const metrics = charts || layout === "overview";
  return (
    <div
      className="pulse-loading"
      data-layout={layout}
      role="status"
      aria-label={t(label)}
    >
      {metrics && (
        <div
          className={charts ? "cr-strip" : "pulse-metrics"}
          aria-hidden="true"
        >
          {Array.from({ length: count }, (_, i) => (
            <div className="pulse-ghost pulse-metric" key={i} />
          ))}
        </div>
      )}
      {!charts || plot ? (
        <div className={charts ? "cr-pair" : "pulse-panels"} aria-hidden="true">
          <div className={charts ? "pulse-ghost pulse-bars" : "pulse-ghost"} />
          {metrics && (
            <div
              className={charts ? "pulse-ghost pulse-ring" : "pulse-ghost"}
            />
          )}
        </div>
      ) : (
        <div aria-hidden="true" className="pulse-ghost" />
      )}
    </div>
  );
}
