import { useLayoutEffect, useRef } from "react";
import { useStudio } from "./studioContext";

const duration = 460;

// The actual label stays in the DOM at its final width. Only the decorative
// layer changes, so copying, screen readers and React never see interim counts.
export default function CountUp({
  value,
  format = String,
}: {
  value: number | string;
  format?: (n: number) => string;
}) {
  const studio = useStudio();
  const node = useRef<HTMLDataElement>(null);
  const shown = useRef(0);
  const count =
    typeof value === "number" || /^\d+$/.test(value) ? Number(value) : NaN;
  const valid = Number.isSafeInteger(count) && count >= 0;
  const label = valid ? format(count) : String(value);

  useLayoutEffect(() => {
    const el = node.current;
    if (!el) return;
    // A shorter total (e.g. after filtering) must not paint over its neighbour.
    const from =
      format(shown.current).length > label.length ? 0 : shown.current;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (from === count || reduce.matches || document.hidden) {
      shown.current = count;
      return;
    }
    let frame: number;
    const start = performance.now();
    const draw = (now: number) => {
      const progress = Math.min(1, Math.max(0, now - start) / duration);
      const next = count + (from - count) * (1 - progress) ** 3;
      shown.current = Math.round(next);
      if (shown.current === count || reduce.matches || document.hidden) {
        shown.current = count;
        delete el.dataset.frame;
        return;
      }
      const text = format(shown.current);
      if (el.dataset.frame !== text) el.dataset.frame = text;
      frame = requestAnimationFrame(draw);
    };
    draw(start);
    return () => {
      cancelAnimationFrame(frame);
      delete el.dataset.frame;
    };
  }, [studio, count, format, label]);

  return studio && valid ? (
    <data
      ref={node}
      className="studio-kpi-count"
      value={count}
      // Allow for fallback digits before Onest finishes loading.
      style={{ minInlineSize: `${label.length * 0.65}em` }}
    >
      {label}
    </data>
  ) : (
    <>{label}</>
  );
}
