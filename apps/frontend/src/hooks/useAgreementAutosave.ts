import { useEffect, useMemo, useRef, useState } from "react";
import { request } from "../lib/api";
import { AgreementSaveQueue } from "../lib/agreementSaveQueue";

export default function useAgreementAutosave<
  D,
  S extends { document: D; revision: string },
>({
  path,
  document,
  data,
  paused,
  receive,
  failed,
}: {
  path: string;
  document: D | null;
  data: S | null;
  paused: boolean;
  receive: (result: S, sent: D) => void;
  failed: (error: unknown) => void;
}) {
  const callbacks = useRef({ receive, failed });
  callbacks.current = { receive, failed };
  const [saving, setSaving] = useState(false);
  const queue = useMemo(
    () =>
      new AgreementSaveQueue<D, S>(
        (action, document, revision) =>
          request<S>(
            path,
            {
              method: "PUT",
              headers: { "If-Match": revision },
              body: JSON.stringify({ action, document }),
            },
            180000,
          ),
        (result, sent) => callbacks.current.receive(result, sent),
        (error) => callbacks.current.failed(error),
        setSaving,
      ),
    [path],
  );
  if (!queue.data && data) queue.data = data;
  queue.document = document;
  const key = JSON.stringify(document);
  useEffect(() => {
    if (paused || !queue.dirty) return;
    const timer = setTimeout(() => void queue.flush(), 700);
    return () => clearTimeout(timer);
  }, [key, paused, queue]);
  useEffect(() => {
    const online = () => {
      if (!paused) void queue.flush();
    };
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [queue, paused]);
  return { queue, saving };
}
