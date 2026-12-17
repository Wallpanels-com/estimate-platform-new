// Capture the rendered chart in its own layout context. Neither resizing the
// live page nor reconstructing a second chart from the query is necessary.
const MAX_WIDTH = 1560;

function fitColumns(content: HTMLElement, width: number) {
  const ranking = content.querySelector<HTMLElement>(".cr-ranking");
  if (ranking) {
    content.style.width =
      Math.max(width, Math.min(MAX_WIDTH, ranking.scrollWidth + 2)) + "px";
    ranking.style.flexWrap = "wrap";
    ranking.style.rowGap = "40px";
    ranking.style.overflow = "visible";
    // Wrapped rows share the original scale. Trim only the empty space
    // above the tallest bar of each row, even if one value is an outlier.
    const rows = new Map<number, HTMLElement[]>();
    for (const rep of ranking.querySelectorAll<HTMLElement>(".cr-rep")) {
      const top = rep.offsetTop;
      const row = rows.get(top) ?? [];
      row.push(rep);
      rows.set(top, row);
    }
    if (rows.size > 1) {
      const offsets = [...rows.values()].map((row) => {
        const tops = row.flatMap((rep) =>
          Array.from(rep.querySelectorAll(".cr-volume b"), (b) =>
            b.getBoundingClientRect().top - rep.getBoundingClientRect().top,
          ),
        );
        return { row, space: Math.max(0, Math.min(...tops) - 4) };
      });
      for (const { row, space } of offsets) {
        for (const rep of row) {
          rep.querySelector<HTMLElement>(".cr-rep-bars")!.style.marginTop = -space + "px";
        }
      }
    }
  }
  const times = content.querySelector<HTMLElement>(".cr-times");
  const chart = times?.querySelector<HTMLElement>(".cr-chart");
  const scroller = times?.querySelector<HTMLElement>(".cr-time-scroll");
  if (!times || !chart || !scroller) return;
  const extra = times.offsetWidth - scroller.clientWidth + 24;
  const columns = Array.from(chart.querySelectorAll<HTMLElement>(".cr-column"));
  const min = parseFloat(chart.style.minWidth) / columns.length;
  if (!min || !columns.length) return;
  // For long ranges repeat the same vertical scale on each row of buckets.
  const perRow = Math.max(1, Math.floor((MAX_WIDTH - extra) / min));
  const rows = Math.ceil(columns.length / perRow);
  const size = Math.ceil(columns.length / rows);
  content.style.width = Math.max(width, size * min + extra) + "px";
  const parts = [];
  const skeleton = times.cloneNode(true) as HTMLElement;
  skeleton.querySelectorAll(".cr-column").forEach((el) => el.remove());
  for (let i = 0; i < columns.length; i += size) {
    const part = skeleton.cloneNode(true) as HTMLElement;
    const plot = part.querySelector<HTMLElement>(".cr-chart")!;
    plot.style.minWidth = "0";
    plot.append(...columns.slice(i, i + size));
    parts.push(part);
  }
  times.replaceWith(...parts);
}

export async function reportImage(
  node: HTMLElement,
  title: string,
  period: string,
) {
  const content = node.cloneNode(true) as HTMLElement;
  const width = Math.ceil(node.getBoundingClientRect().width);
  const host = document.createElement("div");
  host.inert = true;
  host.setAttribute("aria-hidden", "true");
  host.style.cssText =
    "position:fixed;top:0;left:-100000px;pointer-events:none;width:max-content";
  const page = document.createElement("div");
  page.className = "chart-sheet";
  const heading = document.createElement("div");
  heading.className = "chart-heading";
  heading.textContent = title;
  const sub = document.createElement("div");
  sub.className = "chart-period";
  sub.textContent = period;
  content
    .querySelectorAll(
      '[data-copy-control],[data-copy-title],[role="tooltip"],.hrr-hits',
    )
    .forEach((el) => el.remove());
  content
    .querySelectorAll("[data-copy-name]")
    .forEach((el) => (el.textContent = el.getAttribute("data-copy-name")));
  content.style.cssText =
    "width:" +
    width +
    "px;max-height:none;overflow:visible;padding:0;margin:0;flex:none";
  page.append(heading, sub, content);
  host.append(page);
  node.after(host);
  try {
    fitColumns(content, width);
    const { toCanvas } = await import("html-to-image");
    await document.fonts.ready;
    const w = page.offsetWidth,
      h = page.offsetHeight;
    // Bound canvas RAM and dimensions even for an expanded list of vacancies.
    const pixelRatio = Math.min(
      3,
      8000 / Math.max(w, h),
      Math.sqrt(16000000 / (w * h)),
    );
    const canvas = await toCanvas(page, {
      width: w,
      height: h,
      backgroundColor: "#fff",
      pixelRatio,
    });
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(Error("PNG"))),
        "image/png",
      ),
    );
  } finally {
    host.remove();
  }
}
