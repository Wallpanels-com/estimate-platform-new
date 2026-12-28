import writeExcelFile, { type CellObject } from "write-excel-file/browser";
import {
  metrics,
  groups,
  totals,
  checkTitles,
  titles,
  budgetLabel,
  lostLabel,
  type BreakdownMode,
  type BreakdownRow,
  type Summary,
  display,
  type MarketingData,
  type Deal,
} from "./marketingModel";
import { type Text } from "./model";
import { ghlLink } from "../sales/GhlLinks";

export async function saveMarketing(
  rows: Deal[],
  data: MarketingData,
  scope: string,
  s: Text,
  list: BreakdownRow[],
  mode: BreakdownMode,
) {
  const title = titles(s);
  const checks = checkTitles(s);
  const sheet: (CellObject | null)[][] = [];
  function line(values: (string | number | null)[], header = false) {
    const style = {
      height: 30,
      wrap: true,
      alignVertical: "center",
      ...(header
        ? {
            backgroundColor: "#262622",
            textColor: "#FFFFFF",
            fontWeight: "bold" as const,
          }
        : {}),
    } as const;
    sheet.push(
      values.map((value) =>
        value == null
          ? null
          : typeof value === "string"
            ? { ...style, type: String, value }
            : { ...style, type: Number, value },
      ),
    );
  }
  const keys =
    mode === "both"
      ? ["Lead Source", "UTM Campaign"]
      : [mode === "source" ? "Lead Source" : "UTM Campaign"];
  line([s("Маркетинг", "Marketing"), scope], true);
  sheet[0][1]!.columnSpan = 10;
  sheet[0][1]!.height = 36;
  line(
    [
      ...keys,
      ...metrics.map((k) => title[k]),
      "Design Budget ($)",
      "Project Total Amount ($)",
      s("Без суммы дизайна", "Missing design amount"),
      s("Без суммы проекта", "Missing project amount"),
    ],
    true,
  );
  function writeSummary(names: string[], { counts, amounts, gaps }: Summary) {
    const amount = (k: "design" | "project") =>
      counts[k] > gaps[k] ? amounts[k] / 100 : null;
    line([
      ...names,
      ...metrics.map((k) => counts[k]),
      amount("design"),
      amount("project"),
      gaps.design,
      gaps.project,
    ]);
  }
  writeSummary(
    keys.map((_, i) => (i ? "" : s("Всего", "Total"))),
    totals(rows),
  );
  for (const { name, sub, summary } of list)
    writeSummary(mode === "both" ? [name, sub] : [name], summary);
  for (const [label, part, key] of [
    ["Budget", rows.filter((d) => d.events.includes("qualified")), budgetLabel],
    ["Lost reason", rows.filter((d) => d.events.includes("lost")), lostLabel],
  ] as const) {
    line([label, s("Сделки", "Deals"), "%"], true);
    for (const g of groups(part, (d) => key(d, s)))
      line([
        g.label,
        g.items.length,
        Math.round((1000 * g.items.length) / part.length) / 10,
      ]);
  }
  line(
    [
      s("Проверка карточек", "Card checks"),
      s("Сделка", "Deal"),
      title.owner,
      title.pipeline,
      "Lead Source",
      "UTM Source",
      "UTM Campaign",
      "UTM Content",
      "GHL",
    ],
    true,
  );
  for (const d of rows)
    for (const issue of d.missing) {
      line([
        checks[issue as keyof typeof checks],
        d.name,
        display(data, "owner", d.owner, s),
        d.pipeline,
        d.source,
        d.utm,
        d.campaign,
        d.content,
        ghlLink(data.location, "opportunity", d.id),
      ]);
    }
  await writeExcelFile(sheet, {
    sheet: s("Маркетинг", "Marketing"),
    columns: [39, 46, 23, 23, 22, 22, 25, 25, 38, 26, 20, 20].map((width) => ({
      width,
    })),
    stickyRowsCount: 2,
    orientation: "landscape",
  }).toFile(s("Маркетинг.xlsx", "Marketing.xlsx"));
}
