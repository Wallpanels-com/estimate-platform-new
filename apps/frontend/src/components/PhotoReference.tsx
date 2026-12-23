import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { API_ORIGIN, TOKEN_KEY, ApiError } from "../lib/api";
import { tokenStorage } from "../lib/portal";
import { useI18n } from "../lib/i18n";

export default function PhotoReference({
  path,
  label,
  disabled,
  onSelect,
}: {
  path: string;
  label: string;
  disabled: boolean;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null>();
  const query = useQuery({
    queryKey: ["reference-photo", path],
    staleTime: 300_000,
    gcTime: 60_000,
    queryFn: async ({ signal }) => {
      const response = await fetch(`${API_ORIGIN}/api/v1${path}`, {
        headers: {
          Authorization: `Bearer ${tokenStorage.getItem(TOKEN_KEY) || ""}`,
        },
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      });
      if (!response.ok) {
        if (response.status === 401)
          window.dispatchEvent(new Event("wallpanels:unauthorized"));
        throw new ApiError(response.status, "Photo unavailable");
      }
      return response.blob();
    },
    retry: false,
  });
  useEffect(() => {
    if (!query.data) {
      setUrl(undefined);
      return;
    }
    const blob = URL.createObjectURL(query.data);
    setUrl(blob);
    return () => URL.revokeObjectURL(blob);
  }, [query.data]);
  return (
    <button
      type="button"
      className="reference-photo"
      disabled={disabled || !url || query.isError}
      onClick={onSelect}
      aria-label={t("Use reference: {0}", label)}
    >
      {url && !query.isError ? (
        <img
          src={url}
          alt={label}
          width={480}
          height={360}
          loading="lazy"
          onError={() => setUrl(null)}
        />
      ) : query.isError || url === null ? (
        <span className="reference-placeholder">{t("Photo unavailable")}</span>
      ) : (
        <span
          className="reference-placeholder sk-media"
          role="status"
          aria-label={t("Loading…")}
        />
      )}
      <span className="reference-caption" title={label}>
        {label}
      </span>
    </button>
  );
}
