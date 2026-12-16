import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import { errorMessage, post, request } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { Button, ErrorNotice, Loading, Modal, useNotice } from "./ui";

type Status = {
  oauth_ready: boolean;
  google_connected: boolean;
  inbox: boolean;
  connection_id: string | null;
};
const path = "/hr/recruitment/google";

function Connect() {
  const { language } = useI18n(),
    ru = language === "ru";
  const { user } = useAuth();
  const notify = useNotice(),
    client = useQueryClient();
  const [pending, setPending] = useState<{
    expires: number;
    prior: string | null;
    copied: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState("");
  const status = useQuery({
    queryKey: ["hr-google", user?.id],
    queryFn: () => request<Status>(path),
    refetchInterval: pending ? 4000 : false,
    refetchOnWindowFocus: true,
    gcTime: 0,
  });
  const data = status.data;
  useEffect(() => {
    if (!pending) return;
    if (data?.connection_id && pending.prior !== data.connection_id) {
      setPending(null);
      setProblem("");
      void client.invalidateQueries({ queryKey: ["hr-mail"] });
      notify(ru ? "Почта подключена" : "Mailbox connected");
      return;
    }
    const timer = window.setTimeout(
      () => {
        setPending(null);
        setProblem(
          ru
            ? "Время ожидания истекло. Повторите подключение."
            : "The link expired. Please try again.",
        );
      },
      Math.max(0, pending.expires - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [pending, data?.connection_id, client, ru, notify]);
  if (!data)
    return status.isError ? (
      <ErrorNotice retry={() => void status.refetch()}>
        {errorMessage(status.error)}
      </ErrorNotice>
    ) : (
      <Loading />
    );
  if (!data.oauth_ready)
    return (
      <p>
        {ru
          ? "Google OAuth ещё не настроен на сервере."
          : "Google OAuth is not configured yet."}
      </p>
    );
  const linked = data.google_connected;
  async function connect(copy: boolean) {
    if (busy) return;
    setProblem("");
    setBusy(true);
    const popup = copy ? null : window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    try {
      if (!copy && !popup) {
        setProblem(
          ru
            ? "Разрешите открытие вкладки или скопируйте ссылку."
            : "Allow popups or copy the link.",
        );
        return;
      }
      const { url, ttl } = await post<{ url: string; ttl: number }>(
        path + "?inbox=true",
      );
      if (new URL(url).origin !== "https://accounts.google.com")
        throw new Error("Invalid Google URL");
      if (copy) await navigator.clipboard.writeText(url);
      else popup!.location.replace(url);
      setPending({
        prior: data!.connection_id,
        expires: Date.now() + ttl * 1000,
        copied: copy,
      });
    } catch (e) {
      popup?.close();
      setProblem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rc-google">
      <div className="rc-row">
        <strong>hr@wallpanels.com</strong>
        {linked && (
          <span>
            <Check size={16} />
            {ru ? "Подключено" : "Connected"}
          </span>
        )}
      </div>
      <p>
        {data.inbox
          ? ru
            ? "Отправка и ответы кандидатов подключены."
            : "Sending and replies enabled."
          : ru
            ? "Для получения ответов разрешите Google доступ на чтение почты. В карточку попадут только ответы на письма из Estimate."
            : "Allow Gmail read access to sync candidate replies to Estimate emails."}
      </p>
      <div className="rc-row">
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => void connect(false)}
        >
          {linked
            ? ru
              ? data.inbox
                ? "Переподключить Google"
                : "Подключить ответы"
              : "Reconnect Google"
            : ru
              ? "Подключить через Google"
              : "Connect with Google"}
          <ArrowUpRight size={15} />
        </Button>
        <Button disabled={busy} onClick={() => void connect(true)}>
          <Copy size={15} />
          {ru
            ? "Скопировать ссылку для подключения в другом профиле Chrome"
            : "Copy link for another profile"}
        </Button>
      </div>
      {pending && (
        <p role="status">
          {pending.copied
            ? ru
              ? "Ссылка скопирована. Откройте её в профиле HR в течение 10 минут."
              : "Link copied. Open it in the HR profile within 10 minutes."
            : ru
              ? "Подтвердите доступ в открывшейся вкладке Google."
              : "Confirm access in the Google tab."}
        </p>
      )}
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}

export default function GmailConnect({ inline = false }: { inline?: boolean }) {
  const { user } = useAuth();
  const { language } = useI18n(),
    ru = language === "ru";
  const [open, setOpen] = useState(false);
  if (!user?.can_manage_access) return null;
  if (inline) return <Connect />;
  return (
    <>
      <button
        type="button"
        className="hrp-text-button"
        onClick={() => setOpen(true)}
      >
        {ru ? "Почта HR" : "HR email"}
      </button>
      {open && (
        <Modal
          title={ru ? "Почта HR" : "HR email"}
          onClose={() => setOpen(false)}
          className="rc-google-dialog"
        >
          <div className="modal-body">
            <Connect />
          </div>
        </Modal>
      )}
    </>
  );
}
