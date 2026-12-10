import { request } from "./api";
import type { PaymentsData } from "./payments";

// Account-scoped, memory-only cache, cleared on sign-out by AuthProvider.
// Keep background refresh and explicit Refresh available on the Payments page.
export const paymentsQuery = (userId: string) => ({
  queryKey: ["payments-live", userId],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    request<PaymentsData>("/payments", { signal }),
  staleTime: 15_000,
  gcTime: 10 * 60_000,
});
