import { request } from "../../lib/api";
import type { User } from "../../lib/types";
import type { MarketingData } from "./marketingModel";
import { today, type Report } from "./model";

export const reportScope = (user: User) =>
  JSON.stringify([
    user.id,
    user.role,
    user.hr_preview_sections?.includes("recruitment"),
  ]);

export function reportQuery(
  userId: string,
  query: string,
  preview: boolean,
  refresh?: { current: boolean },
) {
  return {
    queryKey: ["crm", userId, query, preview],
    queryFn: ({ signal }: { signal: AbortSignal }) => {
      const suffix = refresh?.current ? "&refresh=true" : "";
      if (refresh) refresh.current = false;
      return request<Report>(
        "/crm-reports?" + query + suffix,
        { signal, cache: "no-store" },
        90000,
      );
    },
    staleTime: 8000,
  };
}

export function defaultReport(userId: string) {
  const day = today();
  return reportQuery(
    userId,
    new URLSearchParams({ first: day, last: day, pipeline: "" }).toString(),
    true,
  );
}

export function marketingQuery(
  userId: string,
  query: string,
  refresh?: { current: boolean },
) {
  return {
    queryKey: ["crm-marketing", userId, query],
    queryFn: ({ signal }: { signal: AbortSignal }) => {
      const suffix = refresh?.current ? "&refresh=true" : "";
      if (refresh) refresh.current = false;
      return request<MarketingData>(
        "/crm-reports/marketing?" + query + suffix,
        { signal, cache: "no-store" },
        90000,
      );
    },
    staleTime: 15000,
  };
}
export function marketingPeriod(first = today(), last = first) {
  return new URLSearchParams({ first, last, pipeline: "" }).toString();
}
