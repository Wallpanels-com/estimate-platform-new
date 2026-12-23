import { queryOptions } from "@tanstack/react-query";
import { request } from "./api";
import type { EstimateSummary } from "./types";

export const registerQuery = (trash: boolean) =>
  queryOptions({
    queryKey: ["estimates", trash],
    queryFn: ({ signal }) =>
      request<EstimateSummary[]>(trash ? "/estimates/trash" : "/estimates", {
        signal,
      }),
    refetchInterval: 8000,
  });

export const managersQuery = (userId?: string) =>
  queryOptions({
    queryKey: ["estimate-managers", userId],
    queryFn: ({ signal }) =>
      request<{ id: string; name: string }[]>("/estimates/managers", {
        signal,
      }),
    staleTime: 15000,
    refetchInterval: 60000,
  });
