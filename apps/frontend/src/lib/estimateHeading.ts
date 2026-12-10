/** Remove only a generated type suffix; keep custom project names intact. */
export function estimateHeading(title: string | null | undefined) {
  return (title || "")
    .replace(
      /\s+[—–-]\s+(?:final(?:\s+estimate)?|pre[ -]?estimate|quick(?:\s+estimate)?)\s*$/i,
      "",
    )
    .trim();
}
export function estimateSubtitle(
  title: string,
  client?: string | null,
  project?: string | null,
) {
  const seen = new Set([title.trim().toLocaleLowerCase()]);
  return [client, project]
    .filter((value): value is string => {
      const key = value?.trim().toLocaleLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(" · ");
}
