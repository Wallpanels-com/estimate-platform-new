// Export from the actual report values. Screen size, scroll position and
// transient hover labels must never change what gets sent to the clipboard.
export type ReportImage = {
  heading: string;
  dimension: string;
  series: { label: string; color: string; total?: number }[];
  rows: { name: string; values: number[] }[];
};

export function reportImage(data: ReportImage, period: string, ru: boolean) {
  const canvas = document.createElement("canvas");
  const c = canvas.getContext("2d")!;
  const { series, rows } = data;
  const fmt = (v: number) => v.toLocaleString(ru ? "ru-RU" : "en-US");
  const font = (size: number, weight = 500) => {
    c.font = weight + " " + size + 'px "Onest Variable", Arial, sans-serif';
  };
  function wrap(label: string, max: number) {
    const lines: string[] = [];
    let current = "";
    for (const word of label.split(/\s+/)) {
      if (current && c.measureText(current + " " + word).width > max) {
        lines.push(current);
        current = "";
      }
      if (current) current += " ";
      for (const ch of word) {
        if (c.measureText(current + ch).width > max) {
          lines.push(current);
          current = "";
        }
        current += ch;
      }
    }
    return [...lines, current];
  }
  const pad = 36,
    names = 236;
  const col = Math.max(145, Math.ceil(670 / series.length));
  const width = pad * 2 + names + series.length * col;
  font(15);
  const context = wrap(period, width - 2 * pad);
  font(14, 550);
  const labels = series.map((m) => wrap(m.label, col - 22));
  const header = 92 + context.length * 21,
    totals = header + Math.max(...labels.map((l) => l.length)) * 18 + 20;
  const top = totals + (series.some((m) => m.total != null) ? 48 : 8);
  font(16, 550);
  const lines = rows.map((row) => wrap(row.name, names - 20));
  const heights = lines.map((l) => Math.max(55, 24 + l.length * 21));
  const height =
    top +
    Math.max(
      64,
      heights.reduce((a, b) => a + b, 0),
    ) +
    22;
  const scale = Math.min(
    2.5,
    8100 / Math.max(width, height),
    Math.sqrt(15000000 / (width * height)),
  );
  canvas.width = Math.ceil(scale * width);
  canvas.height = Math.ceil(scale * height);
  c.scale(scale, scale);
  c.fillStyle = "#fff";
  c.fillRect(0, 0, width + 1, height + 1);
  function text(
    s: string,
    x: number,
    y: number,
    color = "#242321",
    align: CanvasTextAlign = "left",
  ) {
    c.fillStyle = color;
    c.textAlign = align;
    c.fillText(s, x, y);
  }
  function bar(x: number, y: number, w: number, h: number, color: string) {
    c.beginPath();
    c.roundRect(x, y, w, h, Math.min(5, w / 2));
    c.fillStyle = color;
    c.fill();
  }
  font(26, 650);
  text(data.heading, pad, 46);
  font(15);
  context.forEach((s, i) => text(s, pad, 74 + i * 21, "#69615a"));
  bar(
    pad - 12,
    header - 14,
    width - pad * 2 + 24,
    top - header + 10,
    "#f7f5f2",
  );
  font(14, 550);
  text(data.dimension, pad, header + 9, "#716960");
  if (series.some((m) => m.total != null)) {
    font(16, 600);
    text(ru ? "Всего" : "Total", pad, totals + 18);
  }
  const start = (i: number) => pad + names + col * i;
  series.forEach((m, i) => {
    font(14, 550);
    labels[i].forEach((s, k) =>
      text(s, start(i) + col - 8, header + 9 + k * 18, "#544d47", "right"),
    );
    if (m.total != null) {
      font(21, 650);
      text(fmt(m.total), start(i) + col - 8, totals + 18, "#242321", "right");
    }
  });
  const peaks = series.map((_, i) =>
    Math.max(1, ...rows.map((r) => r.values[i])),
  );
  let y = top;
  if (!rows.length) {
    font(16);
    text(
      ru ? "Нет событий за этот период" : "No activity in this period",
      pad,
      y + 38,
    );
  }
  rows.forEach((r, k) => {
    const center = y + heights[k] / 2;
    if (k) bar(pad, y, width - pad * 2, 1, "#edeae6");
    font(16, 550);
    lines[k].forEach((s, j) =>
      text(s, pad, center + 5 + (j - (lines[k].length - 1) / 2) * 21),
    );
    r.values.forEach((value, i) => {
      const x = start(i) + 14;
      font(16, 600);
      const space = Math.max(48, c.measureText(fmt(peaks[i])).width + 16);
      const len = col - 22 - space;
      if (len > 12) {
        bar(x, center - 5, len, 10, "#f1efec");
        if (value)
          bar(
            x,
            center - 5,
            Math.max(2, (len * value) / peaks[i]),
            10,
            series[i].color,
          );
      }
      text(
        fmt(value),
        start(i) + col - 8,
        center + 5,
        value ? "#252321" : "#867d75",
        "right",
      );
    });
    y += heights[k];
  });
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("PNG"))),
      "image/png",
    ),
  );
}
