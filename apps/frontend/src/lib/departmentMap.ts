import { previewText, type PreviewRow } from "./hrPreview";
import { locationName } from "./staffProfile";

export type Department = { name: string; members: PreviewRow[] };
export type Place = { label: string; code?: string };

const regions = new Map<string, Place>([
  ["Ukraine", { label: "Украина", code: "UA" }],
  ["USA", { label: "США", code: "US" }],
  ["Poland", { label: "Польша", code: "PL" }],
  ["Türkiye", { label: "Турция", code: "TR" }],
  ["Europe", { label: "Европа" }],
]);
const aliases = new Map([
  ["польша", "Poland"],
  ["польща", "Poland"],
  ["турция", "Türkiye"],
  ["туреччина", "Türkiye"],
]);

// Keep regions as regions. A city, language or Telegram handle never implies a country.
export function mapPlace(row: PreviewRow): Place | null {
  const raw =
    previewText(row.country).trim() || previewText(row.location).trim();
  const city = previewText(row.city).trim();
  const value = locationName(raw);
  if (!value || value === "Other" || /^[-—]$/.test(value))
    return city ? { label: city } : null;
  const [prefix, ...tail] = value.split(/\s*[,/]\s*/);
  const key = aliases.get(prefix.toLowerCase()) ?? locationName(prefix);
  const region = regions.get(key);
  const description = region ? [region.label, ...tail].join(", ") : raw;
  return {
    label:
      city && !description.toLowerCase().includes(city.toLowerCase())
        ? description + ", " + city
        : description,
    code: region?.code,
  };
}

export function departmentPlaces(rows: PreviewRow[]) {
  const places = new Map<string, { place: Place; count: number }>();
  for (const row of rows) {
    const place = mapPlace(row);
    if (!place) continue;
    const key = place.code ?? place.label;
    const item = places.get(key);
    if (item) item.count++;
    else
      places.set(key, {
        place: place.code
          ? { code: place.code, label: place.label.split(",")[0] }
          : place,
        count: 1,
      });
  }
  return [...places.values()].sort((a, b) => b.count - a.count);
}

export function departments(rows: PreviewRow[]): Department[] {
  const groups = new Map<string, Department>();
  for (const row of rows) {
    const name =
      previewText(row.department).trim().replace(/\s+/g, " ") || "Без отдела";
    const key = name.toLowerCase();
    const group = groups.get(key);
    if (group) group.members.push(row);
    else groups.set(key, { name, members: [row] });
  }
  return [...groups.values()].sort(
    (a, b) =>
      b.members.length - a.members.length || a.name.localeCompare(b.name, "ru"),
  );
}

// Fixed, balanced branches keep the two columns readable even on the last page.
export const mapPageSize = 8;
export function mapMetrics(compact: boolean) {
  return {
    hub: { width: compact ? 144 : 178, height: 118 },
    leaf: { width: compact ? 214 : 260, height: 106 },
    gap: compact ? 48 : 76,
  };
}
export function branchLayout(count: number, compact = false) {
  const { hub: hubSize, leaf: leafSize, gap } = mapMetrics(compact);
  return Array.from({ length: count }, (_, index) => {
    const left = count > 1 && index % 2 === 0;
    const level = Math.floor(index / 2);
    const levels = left
      ? Math.ceil(count / 2)
      : Math.max(1, Math.floor(count / 2));
    return {
      side: left ? ("left" as const) : ("right" as const),
      position: {
        x: left ? -leafSize.width - gap : hubSize.width + gap,
        y:
          (hubSize.height - leafSize.height) / 2 +
          (level - (levels - 1) / 2) * (leafSize.height + 22),
      },
    };
  });
}
