import { useState } from "react";
import { CircleAlert, CircleCheck, ExternalLink } from "lucide-react";
import { post, errorMessage } from "../lib/api";
import type { HRPreviewData } from "../lib/hrPreview";
import { useI18n } from "../lib/i18n";

export function RosterSync({
  sync,
  failed,
}: {
  sync: NonNullable<HRPreviewData["roster_sync"]>;
  failed: boolean;
}) {
  const ru = useI18n().language === "ru";
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fresh = sync.fresh && !failed;
  const reasons: Record<string, string> = ru
    ? {
        access: "Нет доступа к реестру",
        reconnect: "Войдите в Google снова",
        network: "Нет связи с Google",
        rate_limit: "Лимит Google",
        changed_tabs: "Изменилась структура таблицы",
        empty_export: "Пустая таблица",
      }
    : {
        access: "No access to register",
        reconnect: "Sign in to Google again",
        network: "Google unavailable",
        rate_limit: "Google rate limit",
        changed_tabs: "Sheet structure changed",
        empty_export: "Empty sheet",
      };
  const label = fresh
    ? ru
      ? "Обновлено"
      : "Updated"
    : failed
      ? ru
        ? "Нет связи с Estimate"
        : "Estimate unavailable"
      : !sync.available
        ? ru
          ? "Синхронизация не настроена"
          : "Sync not configured"
        : !sync.connected
          ? ru
            ? "Google Sheets не подключены"
            : "Google Sheets not connected"
          : reasons[sync.reason || ""] ||
            (ru ? "Google Sheets подключены, обновление ожидается" : "Google Sheets connected, update pending");
  const stamp =
    sync.last &&
    new Intl.DateTimeFormat(ru ? "ru" : "en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Kyiv",
    }).format(new Date(sync.last));

  async function connect() {
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      setError(ru ? "Разрешите открыть окно Google" : "Allow Google pop-ups");
      return;
    }
    popup.opener = null;
    setBusy(true);
    setError("");
    try {
      const { url } = await post<{ url: string }>(
        "/hr-preview/employees/connect",
      );
      if (new URL(url).origin !== "https://accounts.google.com")
        throw new Error();
      popup.location.replace(url);
    } catch (cause) {
      popup.close();
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="roster-sync" data-fresh={fresh}>
      {fresh ? <CircleCheck size={16} /> : <CircleAlert size={16} />}
      <div role="status">
        <strong>{label}</strong>
        {stamp && (
          <time dateTime={sync.last!}>
            {!fresh && (ru ? "Данные от " : "As of ")}
            {stamp}
          </time>
        )}
        {!fresh && sync.available && !failed && (!sync.connected || ["access", "reconnect"].includes(sync.reason || "")) && (
          <span style={{ display: "block" }}>{ru ? "Аккаунт Google" : "Google account"} <strong>hr@wallpanels.com</strong></span>
        )}
        {error && <span role="alert">{error}</span>}
      </div>
      {!fresh &&
        sync.available &&
        (!sync.connected ||
          ["access", "reconnect"].includes(sync.reason || "")) && (
          <button type="button" disabled={busy} onClick={connect}>
            {ru ? "Подключить Google Sheets" : "Connect Google Sheets"}{" "}
            <ExternalLink size={13} />
          </button>
        )}
    </div>
  );
}
