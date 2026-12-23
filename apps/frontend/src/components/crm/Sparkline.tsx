import { useState } from "react";
import type { Series } from "./Charts";
import { num, type Text } from "./model";

// Each point represents one complete report bucket, including quiet intervals.
export function Sparkline({
  series,
  metric,
  total,
  s,
}: {
  series: Series;
  metric: string;
  total: number;
  s: Text;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const values = series.map(({ values }) => values[metric] ?? 0);
  const count = values.length;
  // During a rolling upgrade an older snapshot may not include this metric.
  if (!count || values.reduce((sum, n) => sum + n, 0) !== total)
    return <span aria-hidden className="cr-spark" />;
  const top = Math.max(1, ...values);
  const step = 314 / Math.max(1, count - 1);
  const points = values.map((value, i) => ({
    x: count === 1 ? 160 : 3 + i * step,
    y: 29 - (26 * value) / top,
  }));
  const path = points
    .map(({ x, y }, i) => {
      if (!i) return `M${x} ${y}`;
      const mid = x - step / 2;
      return `C${mid} ${points[i - 1].y} ${mid} ${y} ${x} ${y}`;
    })
    .join(" ");
  const current = hover !== null ? series[hover] : null;
  const marker =
    count === 1 ? points[0] : hover === null ? null : points[hover];
  return (
    <span
      className="cr-spark"
      aria-hidden="true"
      onPointerLeave={() => setHover(null)}
      onPointerMove={(e) => {
        if (e.pointerType === "touch") return;
        const rect = e.currentTarget.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width) * 320;
        setHover(Math.min(count - 1, Math.max(0, Math.round((x - 3) / step))));
      }}
    >
      <svg viewBox="0 0 320 32" preserveAspectRatio="none" focusable="false">
        {count > 1 && (
          <>
            <path
              d={path + " L317 31 L3 31Z"}
              fill="currentColor"
              opacity=".1"
            />
            <path
              d={path}
              stroke="currentColor"
              fill="none"
              strokeWidth="1.8"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
      </svg>
      {marker && (
        <i
          style={{
            left: marker.x / 3.2 + "%",
            top: (marker.y / 32) * 100 + "%",
          }}
        />
      )}
      {current && (
        <b>
          {current.title}
          {current.bucket.includes("T") ? s(" НЙ", " NY") : ""} ·{" "}
          {num(current.values[metric] ?? 0)}
        </b>
      )}
    </span>
  );
}
