import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { ApiError, errorMessage, request } from "./api";
import {
  needsReview,
  type EmployeeAction,
  type EmployeeState,
  type TaskAssignments,
} from "./employeePilot";

export type EmployeeAct = (
  action: EmployeeAction,
  message?: string,
) => Promise<boolean>;

function denied(error: unknown) {
  return error instanceof ApiError && [401, 403].includes(error.status);
}

// Self-service state is scoped to the account and granted sections. Only revision
// numbers travel between tabs; each tab authenticates its own read.
export function useEmployeePilot({
  watch = false,
  includeAssignments = false,
} = {}) {
  const { user } = useAuth();
  const id = user?.id;
  const client = useQueryClient();
  const allowed = !!id && user?.employee_pilot_enabled === true;
  const queryKey = ["employee-pilot", id, user?.employee_sections];
  const query = useQuery({
    queryKey,
    enabled: allowed,
    queryFn: async ({ signal }) => {
      const next = await request<EmployeeState>("/employee-pilot", { signal });
      const current = client.getQueryData<EmployeeState>(queryKey);
      // A read that started before an approval must never undo that approval.
      return current && current.revision > next.revision ? current : next;
    },
    staleTime: 15_000,
    refetchOnWindowFocus: watch ? "always" : false,
    refetchInterval: watch ? 30_000 : false,
    retry: (attempt, error) => !denied(error) && attempt < 1,
  });
  const enabled = allowed && !denied(query.error);
  useEffect(() => {
    if (!watch || !enabled || !window.BroadcastChannel) return;
    const bus = new window.BroadcastChannel("estimate:employee-pilot:" + id);
    bus.onmessage = ({ data }) => {
      const key = ["employee-pilot", id, user?.employee_sections];
      const cached = client.getQueryData<EmployeeState>(key);
      if (!Number.isSafeInteger(data) || (cached && cached.revision >= data))
        return;
      if (user?.owner_preview)
        void client.invalidateQueries({ queryKey: ["leave-policy", id] });
      void client.invalidateQueries({ queryKey: key, exact: true });
    };
    return () => bus.close();
  }, [
    client,
    enabled,
    id,
    watch,
    user?.employee_sections,
    user?.owner_preview,
  ]);
  const state = enabled ? query.data : undefined;
  const pendingCount = state?.requests.filter(needsReview).length ?? 0;

  const assignmentKey = ["employee-assignments", id, user?.employee_sections];
  const sharedEnabled =
    !!id &&
    includeAssignments &&
    (user?.assignments_enabled === true ||
      (enabled && !!user?.employee_sections?.includes("tasks")));
  const assignments = useQuery({
    queryKey: assignmentKey,
    enabled: sharedEnabled,
    queryFn: ({ signal }) =>
      request<TaskAssignments>("/employee-pilot/assignments", { signal }),
    staleTime: 0,
    refetchInterval: 4000,
    refetchOnWindowFocus: "always",
    retry: (attempt, error) => !denied(error) && attempt < 1,
  });
  const saveAssignment = useMutation({
    mutationFn: (action: EmployeeAction) =>
      request<TaskAssignments>("/employee-pilot/assignments", {
        method: "POST",
        body: JSON.stringify(action),
      }),
    onSuccess: async (next) => {
      await client.cancelQueries({ queryKey: assignmentKey, exact: true });
      client.setQueryData(assignmentKey, next);
    },
  });
  const mutation = useMutation({
    mutationFn: (action: EmployeeAction) => {
      const current = client.getQueryData<EmployeeState>(queryKey);
      if (!enabled || !current) throw new Error("Загрузите кабинет ещё раз");
      return request<EmployeeState>("/employee-pilot/actions", {
        method: "POST",
        body: JSON.stringify({ revision: current.revision, ...action }),
      });
    },
    onSuccess: (next, action) => {
      if (
        action.action.startsWith("request") ||
        action.action.startsWith("change")
      )
        void client.invalidateQueries({ queryKey: ["leave-policy", id] });
      void client.invalidateQueries({ queryKey: ["hr-team", id] });
      client.setQueryData<EmployeeState>(queryKey, (current) =>
        current && current.revision > next.revision ? current : next,
      );
      if (window.BroadcastChannel) {
        const channel = new window.BroadcastChannel(
          "estimate:employee-pilot:" + id,
        );
        channel.postMessage(next.revision);
        channel.close();
      }
    },
  });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const submitting = useRef(false);
  const act: EmployeeAct = async (action, message = "Сохранено") => {
    if (submitting.current) return false;
    const shared =
      action.action === "assignment_delete" ||
      action.action === "assignment_save" ||
      action.action === "assignment_set";
    if (shared ? !sharedEnabled : !enabled) return false;
    submitting.current = true;
    setError("");
    setNotice("");
    try {
      if (shared) await saveAssignment.mutateAsync(action);
      else await mutation.mutateAsync(action);
      setNotice(message);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        if (shared) await assignments.refetch();
        else await query.refetch();
      }
      setError(errorMessage(e));
      return false;
    } finally {
      submitting.current = false;
    }
  };
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  return {
    enabled,
    query,
    state,
    pendingCount,
    act,
    assignments:
      sharedEnabled && !denied(assignments.error)
        ? assignments.data
        : undefined,
    assignmentError: sharedEnabled && assignments.isError,
    retryAssignments: assignments.refetch,
    busy: mutation.isPending || saveAssignment.isPending,
    error,
    setError,
    notice,
  };
}
