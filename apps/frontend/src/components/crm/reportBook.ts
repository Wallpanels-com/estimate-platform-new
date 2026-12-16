import writeExcelFile, { type CellObject } from "write-excel-file/browser";
import type { ReportView } from "./Share";
export async function workbook(d: ReportView) {
  const data: (CellObject | null)[][] = [];
  function row(y: number) {
    while (data.length < y) data.push(Array(8).fill(null));
    return data[y - 1];
  }
  function height(y: number, h: number) {
    const first = row(y)[0];
    if (first) first.height = Math.max(24, h);
  }
  const ink = "FF252421",
    white = "FFFFFFFF",
    soft = "FFF6F4F1",
    copper = "FFF7E7DA",
    mute = "FF615A55";
  function cell(
    y: number,
    x: number,
    to: number,
    value: string | number | null,
    opts: {
      bg?: string;
      fg?: string;
      bold?: boolean;
      size?: number;
      pct?: boolean;
    } = {},
  ) {
    const style = {
      columnSpan: to - x + 1,
      backgroundColor: "#" + (opts.bg || white).slice(2),
      textColor: "#" + (opts.fg || ink).slice(2),
      alignVertical: "center",
      indent: 1,
      wrap: true,
      height: 24,
      fontSize: opts.size || 11,
      fontWeight: opts.bold ? "bold" : undefined,
    } as const;
    row(y)[x - 1] =
      typeof value === "number"
        ? {
            ...style,
            type: Number,
            value,
            align: "right",
            format: opts.pct ? "0.0%" : "#,##0",
          }
        : { ...style, type: String, value: value ?? "—", align: "left" };
  }
  cell(1, 1, 6, d.title, { bg: ink, fg: white, bold: true, size: 19 });
  cell(1, 7, 8, "WallPanels", { bg: ink, fg: white, bold: true, size: 14 });
  height(1, 38);
  cell(2, 1, 6, d.period, { bold: true, size: 12 });
  cell(2, 7, 8, d.timezone, { fg: mute });
  cell(3, 1, 8, d.scope, { fg: mute });
  height(3, 22 * Math.ceil(d.scope.length / 99));
  d.cards.forEach(([k, v], i) => {
    cell(5, 1 + i * 2, 2 + i * 2, k, { fg: mute, bg: i === 3 ? copper : soft });
    cell(6, 1 + i * 2, 2 + i * 2, v, {
      size: 16,
      bold: true,
      pct: i === 3,
      bg: i === 3 ? copper : soft,
    });
  });
  height(6, 30);
  cell(7, 1, 8, d.heading, { bold: true, size: 13 });
  height(7, 34);
  d.columns.forEach((v, i) =>
    cell(8, i + 1, i + 1, v, { bg: ink, fg: white, bold: true, size: 10 }),
  );
  height(8, 34);
  const last = d.rows.length + 9;
  [...d.rows, d.total].forEach((r, j) => {
    r.forEach((v, i) =>
      cell(j + 9, i + 1, i + 1, v, {
        bg: j + 9 === last ? copper : j % 2 ? soft : white,
        bold: j + 9 === last || i === 0,
        pct: i === 5,
      }),
    );
    height(j + 9, 24 * Math.ceil(String(r[0]).length / 23));
  });
  d.groups.forEach((g, i) => {
    const base = last + 2 + Math.floor(i / 2) * 5,
      x = 1 + (i % 2) * 4;
    cell(base, x, x + 3, g.title, { bg: soft, bold: true, size: 12 });
    g.items.forEach(([k, v], j) => {
      cell(base + j + 1, x, x + 2, k, { fg: mute });
      cell(base + j + 1, x + 3, x + 3, v ?? null, { bold: true });
    });
  });
  d.notes.forEach((v, i) => {
    cell(last + 12 + i, 1, 8, v, { fg: mute, size: 10 });
    height(last + 12 + i, 32);
  });
  return writeExcelFile(
    data,
    {
      sheet: d.title,
      columns: [29, 15, 18, 22, 26, 19, 17, 20].map((width) => ({ width })),
      stickyRowsCount: 8,
      showGridLines: false,
      orientation: "landscape",
    },
    { fontFamily: "Calibri", fontSize: 11 },
  ).toBlob();
}
