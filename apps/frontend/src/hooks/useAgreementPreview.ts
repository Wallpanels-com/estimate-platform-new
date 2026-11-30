import { useEffect, useRef, useState } from "react";
import { API_ORIGIN, TOKEN_KEY, errorMessage } from "../lib/api";
import { tokenStorage } from "../lib/portal";
import { agreementPreviewPdf } from "../lib/agreementPreviewPdf";

/** Prepare the exact current draft while editing; never publish an older response. */
export default function useAgreementPreview({
  path,
  document,
  snapshot,
  revision,
  mode,
  paused,
}: {
  path: string;
  document: unknown;
  snapshot?: string;
  revision?: string;
  mode: string;
  paused: boolean;
}) {
  const images = useRef(new Map<string, Uint8Array>());
  const body = JSON.stringify(document);
  const key = JSON.stringify([path, body, snapshot, revision, mode]);
  const [result, setResult] = useState<{ key: string; url: string } | null>(
    null,
  );
  const [failure, setFailure] = useState<{
    key: string;
    message: string;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const startPending = useRef<(() => void) | null>(null);
  const immediate = useRef(false);

  useEffect(() => {
    if (!document || !snapshot || paused || result?.key === key) return;
    const controller = new AbortController();
    let disposed = false,
      started = false;
    let timer: ReturnType<typeof setTimeout>;
    const start = () => {
      if (started || disposed) return;
      started = true;
      clearTimeout(timer);
      setFailure(null);
      void (async () => {
        try {
          const response = await fetch(
            `${API_ORIGIN}/api/v1${path}/preview?mode=${mode}`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${tokenStorage.getItem(TOKEN_KEY) || ""}`,
                "Content-Type": "application/json",
                "If-Match": revision || "",
              },
              body: JSON.stringify({
                document,
                known_pages: Array.from(images.current.keys()),
              }),
              signal: AbortSignal.any([
                controller.signal,
                AbortSignal.timeout(180000),
              ]),
            },
          );
          if (!response.ok) {
            const error = await response.json();
            throw new Error(
              typeof error.detail === "string"
                ? error.detail
                : "Could not prepare the agreement preview.",
            );
          }
          const payload = await response.json();
          if (!disposed) {
            const { blob, images: updated } = agreementPreviewPdf(
              payload,
              images.current,
            );
            images.current = updated;
            setResult({ key, url: URL.createObjectURL(blob) });
          }
        } catch (error) {
          if (!disposed) setFailure({ key, message: errorMessage(error) });
        }
      })();
    };
    startPending.current = start;
    timer = setTimeout(start, immediate.current ? 0 : 600);
    immediate.current = false;
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller.abort();
      if (startPending.current === start) startPending.current = null;
    };
    // The serialized key covers every draft field, mode and snapshot revision.
    // Result changes must not restart or cancel a request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, paused, attempt]);

  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );
  return {
    url: result?.url,
    current: !paused && result?.key === key,
    error: failure?.key === key ? failure.message : "",
    open: () => startPending.current?.(),
    retry: () => {
      immediate.current = true;
      setAttempt((n) => n + 1);
    },
  };
}
