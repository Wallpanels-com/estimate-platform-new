import { request } from "./api";
import type { HRPreviewData, HRPreviewSection } from "./hrPreview";
import type { User } from "./types";
import type { QueryClient } from "@tanstack/react-query";
import { mayWarm } from "./pageIntent";

// The list, portrait picker and prefetch share the same in-flight request.
export function hrQuery(id: string | undefined, section: HRPreviewSection) {
  return {
    queryKey: ["hr-preview", id, section] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      request<HRPreviewData>(`/hr-preview/${section}`, { signal }),
    staleTime: 60_000,
    retry: 1,
  };
}
export function warmSection(
  client: QueryClient,
  user: User | undefined,
  section: HRPreviewSection,
) {
  if (
    !user?.is_active ||
    !user.employee_pilot_enabled ||
    !user.hr_preview_sections?.includes(section) ||
    !mayWarm()
  )
    return;
  const options = hrQuery(user.id, section);
  if (client.isFetching({ queryKey: options.queryKey, exact: true })) return;
  void client.prefetchQuery({ ...options, retry: false });
}
