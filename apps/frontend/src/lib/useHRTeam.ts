import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { request, errorMessage, retryHRRead } from "./api";
import {
  needsReview,
  type EmployeeRequest,
  type EmployeeTask,
  type EmployeeDocument,
} from "./employeePilot";
import type { EmployeeAct } from "./useEmployeePilot";

export type TeamPerson = {
  id: string;
  name: string;
  handle?: string;
  steps?: Pick<EmployeeTask, "id" | "title" | "completed" | "completed_at">[];
  documents?: Pick<EmployeeDocument, "id" | "title" | "acknowledged_at">[];
};
export type TeamState = {
  requests: EmployeeRequest[];
  people: TeamPerson[];
  active_count: number;
};

export function useHRTeam(watch = false, badgeOnly = false) {
  const { user } = useAuth();
  const client = useQueryClient();
  const sections = user?.hr_preview_sections || [];
  const allowed =
    !!user?.id &&
    (badgeOnly
      ? sections.includes("leave")
      : sections.some((s) => ["leave", "documents", "onboarding"].includes(s)));
  const id = user?.id;
  const query = useQuery({
    queryKey: badgeOnly
      ? ["hr-team", id, sections, "badge"]
      : ["hr-team", id, sections],
    queryFn: async ({
      signal,
    }): Promise<TeamState & { pending_count?: number }> => {
      if (!badgeOnly)
        return request<TeamState>("/employee-pilot/team", { signal });
      const { pending_count } = await request<{ pending_count: number }>(
        "/employee-pilot/team?pending_only=true",
        { signal },
      );
      return { pending_count, requests: [], people: [], active_count: 0 };
    },
    enabled: allowed,
    staleTime: 10_000,
    refetchInterval: watch ? 20_000 : false,
    refetchOnWindowFocus: watch ? "always" : false,
    retry: retryHRRead,
  });
  const enabled = allowed && !query.isError;
  const state = enabled ? query.data : undefined;
  useEffect(() => {
    if (!watch || !allowed || !window.BroadcastChannel) return;
    const bus = new window.BroadcastChannel("estimate:employee-pilot:" + id);
    bus.onmessage = () => {
      if (user?.owner_preview || user?.hr_preview_pilot)
        void client.invalidateQueries({ queryKey: ["leave-policy", id] });
      void client.invalidateQueries({ queryKey: ["hr-team", id] });
    };
    return () => bus.close();
  }, [allowed, watch, client, id, user?.owner_preview, user?.hr_preview_pilot]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const act: EmployeeAct = async (action) => {
    if (
      !enabled ||
      sending.current ||
      !["change_review", "request_review", "revoke"].includes(action.action) ||
      !("request_id" in action)
    )
      return false;
    const item = state?.requests.find((r) => r.id === action.request_id);
    if (!item?.person || !item.can_review) return false;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      await request("/employee-pilot/team/" + item.person.id, {
        method: "POST",
        body: JSON.stringify({ ...action, revision: item.revision }),
      });
      if (window.BroadcastChannel) {
        const channel = new window.BroadcastChannel(
          "estimate:employee-pilot:" + id,
        );
        channel.postMessage((item.revision ?? 0) + 1);
        channel.close();
      }
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      await Promise.all(
        ["hr-team", "employee-pilot", "leave-policy"].map((key) =>
          client.invalidateQueries({ queryKey: [key, id] }),
        ),
      );
      sending.current = false;
      setBusy(false);
    }
  };
  return {
    enabled: allowed,
    query,
    state,
    pendingCount:
      state?.pending_count ??
      state?.requests.filter((r) => needsReview(r) && r.can_review !== false)
        .length ??
      0,
    act,
    busy,
    error,
    setError,
  };
}
