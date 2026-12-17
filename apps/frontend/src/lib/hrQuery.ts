import { request } from "./api";
import type { HRPreviewData, HRPreviewSection } from "./hrPreview";
import type { User } from "./types";
import type { QueryClient } from "@tanstack/react-query";
import { mayWarm } from "./pageIntent";

// The list, portrait picker and prefetch share the same in-flight request.
export function hrQuery(
  id: string | undefined,
  section: HRPreviewSection,
  sections?: readonly string[],
  miami = false,
) {
  const miamiFiles = section === "documents" && miami;
  return {
    queryKey: miamiFiles
      ? (["hr-preview", id, section, "miami"] as const)
      : section === "overview" &&
          sections &&
          !["employees", "leave", "recruitment"].every((s) =>
            sections.includes(s),
          )
        ? (["hr-preview", id, section, sections] as const)
        : (["hr-preview", id, section] as const),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      request<HRPreviewData>(
        `/hr-preview/${section}${miamiFiles ? "?office=miami" : ""}`,
        { signal },
      ),
    staleTime: section === "employees" ? 30_000 : 60_000,
    retry: 1,
  };
}
export function warmSection(
  client: QueryClient,
  user: User | undefined,
  section: HRPreviewSection,
) {
  if (
    section === "recruitment" ||
    !user?.is_active ||
    !user.hr_preview_sections?.includes(section) ||
    !mayWarm()
  )
    return;
  const options = hrQuery(user.id, section, user.hr_preview_sections);
  if (client.isFetching({ queryKey: options.queryKey, exact: true })) return;
  void client.prefetchQuery({ ...options, retry: false });
}
