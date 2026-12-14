import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { request } from "./api";
import type { HRPreviewSection, HRPreviewData } from "./hrPreview";
import { useAuth } from "./auth";

type Progress = {
  version: string;
  readings?: Record<string, string>;
  running: boolean;
  checked_at?: string | null;
};
type ApiName = "hr-preview" | "hr-design";

export function useHRSync(
  family: ApiName,
  section: HRPreviewSection,
  data?: HRPreviewData,
) {
  const { user } = useAuth();
  const id = user?.id;
  const active =
    !!id &&
    !!user?.employee_pilot_enabled &&
    !user.hr_preview_team_enabled &&
    !!data?.sources.length;
  const client = useQueryClient();
  const [progress, setProgress] = useState<Progress>();
  const [failed, setFailed] = useState(false);
  const run = useRef<(() => void) | null>(null);
  useEffect(() => {
    setProgress(undefined);
    setFailed(false);
    if (!active) return;
    let stopped = false;
    let timer: number | undefined;
    let busy = false;
    let nextCheck = 0;
    const controller = new AbortController();
    const key = [family, id, section];
    const check = async (checkOnly = false) => {
      if (stopped || busy || document.hidden || !navigator.onLine) return;
      window.clearTimeout(timer);
      busy = true;
      if (!checkOnly) nextCheck = Date.now() + 20000;
      let running = false;
      try {
        const status = await request<Progress>(
          "/operations/hr-preview-check",
          {
            method: "POST",
            signal: controller.signal,
            body: JSON.stringify({ section, checkOnly }),
          },
          12000,
        );
        if (stopped) return;
        setProgress(status);
        setFailed(false);
        running = status.running;
        const cached = client.getQueryData<HRPreviewData>(key);
        if (status.version && cached?.version !== status.version) {
          await client.invalidateQueries(
            { queryKey: key, exact: true },
            { cancelRefetch: false },
          );
        }
      } catch {
        if (!stopped) {
          setFailed(true);
          setProgress(undefined);
        }
      } finally {
        busy = false;
        if (!stopped && !document.hidden)
          timer = window.setTimeout(
            () => void check(running),
            running ? 3000 : Math.max(1000, nextCheck - Date.now()),
          );
      }
    };
    const wake = () => void check();
    run.current = wake;
    wake();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    return () => {
      stopped = true;
      controller.abort();
      run.current = null;
      window.clearTimeout(timer);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [active, client, id, family, section]);
  return {
    progress: active ? progress : undefined,
    failed: active && failed,
    refresh: () => run.current?.(),
  };
}
