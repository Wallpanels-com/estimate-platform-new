import pdfMake from "pdfmake/build/pdfmake";
import fonts from "pdfmake/build/vfs_fonts";
import type { ReportView } from "./Share";
pdfMake.addVirtualFileSystem(fonts);
const ink = "#252421",
  muted = "#696560",
  soft = "#F6F4F1",
  accent = "#984823";
const flat = {
  hLineWidth: () => 0,
  vLineWidth: () => 0,
  paddingLeft: () => 6,
  paddingRight: () => 6,
  paddingTop: () => 8,
  paddingBottom: () => 8,
};
export async function pdf(d: ReportView): Promise<Blob> {
  const block = (text: string) => ({
    text,
    fontSize: 13,
    bold: true,
    margin: [0, 15, 0, 7],
  });
  const group = (index: number) => {
    const g = d.groups[index];
    return {
      unbreakable: true,
      stack: [
        block(g.title),
        ...g.items.map(([name, v]) => ({
          columns: [
            { text: name, color: muted },
            { text: d.format(v), alignment: "right", bold: true, width: 46 },
          ],
          margin: [0, 3, 0, 3],
        })),
      ],
    };
  };
  const rows = [d.columns, ...d.printed];
  const definition = {
    info: { title: d.title + " — " + d.period, author: "WallPanels" },
    pageSize: "A4",
    pageMargins: [32, 35, 32, 52],
    defaultStyle: { font: "Roboto", fontSize: 10, color: ink },
    footer: (n: number, count: number) => ({
      columns: [
        { text: "WallPanels    /    " + d.timezone },
        { text: n + "   /   " + count, alignment: "right" },
      ],
      color: muted,
      fontSize: 9,
      margin: [32, 12, 32, 0],
    }),
    content: [
      {
        columns: [
          { text: d.title, bold: true, fontSize: 24 },
          {
            text: "WallPanels",
            alignment: "right",
            fontSize: 16,
            bold: true,
            color: accent,
            margin: [0, 6, 0, 0],
          },
        ],
      },
      { text: d.period, fontSize: 13, bold: true, margin: [0, 8, 0, 4] },
      { text: d.scope, fontSize: 10, margin: [0, 0, 0, 17], color: muted },
      {
        layout: {
          ...flat,
          paddingTop: () => 12,
          paddingBottom: () => 12,
          paddingLeft: () => 10,
          paddingRight: () => 10,
        },
        table: {
          widths: ["*", "*", "*", "*"],
          body: [
            d.highlights.map(([label, value], i) => ({
              fillColor: i === 3 ? ink : soft,
              stack: [
                {
                  text: label,
                  fontSize: 9,
                  color: i === 3 ? "#EEEAE6" : muted,
                },
                {
                  text: value,
                  fontSize: 19,
                  bold: true,
                  color: i === 3 ? "white" : ink,
                  margin: [0, 5, 0, 0],
                },
              ],
            })),
          ],
        },
      },
      block(d.heading),
      {
        layout: { ...flat, paddingLeft: () => 4, paddingRight: () => 4 },
        table: {
          headerRows: 1,
          dontBreakRows: true,
          keepWithHeaderRows: 1,
          widths: ["*", 38, 43, 63, 58, 53, 38, 52],
          body: rows.map((r, i) =>
            r.map((v, j) => ({
              text: v,
              fontSize: i ? 9 : 8,
              bold: i === 0 || i === rows.length - 1 || !j,
              alignment: j ? "right" : "left",
              color: i === 0 ? "white" : ink,
              fillColor: !i
                ? ink
                : i === rows.length - 1
                  ? "#F7E7DA"
                  : i % 2
                    ? "white"
                    : soft,
            })),
          ),
        },
      },
      { columns: [group(0), group(1)], columnGap: 30 },
      { columns: [group(2), group(3)], columnGap: 30 },
      {
        stack: d.notes.map((text) => ({ text, margin: [0, 3, 0, 0] })),
        fontSize: 8.5,
        color: muted,
        margin: [0, 16, 0, 0],
      },
    ],
  };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("PDF timeout")), 30000);
    try {
      pdfMake.createPdf(definition).getBlob((blob: Blob) => {
        clearTimeout(timer);
        resolve(blob);
      });
    } catch (e) {
      clearTimeout(timer);
      reject(e);
    }
  });
}
