import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2, Link2Off } from "lucide-react";
import { request, post, remove, errorMessage } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { Button, Confirm, Modal, useNotice } from "./ui";

type LinkInfo = { expires: string | null };

export default function CandidateLink({ id }: { id: string }) {
  const ru = useI18n().language === "ru";
  const notify = useNotice();
  const cache = useQueryClient();
  const path = "/hr/candidates/" + id + "/link";
  const queryKey = ["candidate-link", id];
  const info = useQuery({
    queryKey,
    queryFn: ({ signal }) => request<LinkInfo>(path, { signal }),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState("");
  const [confirm, setConfirm] = useState(false);
  const expires = info.data?.expires;
  const date = (iso: string) =>
    new Date(iso).toLocaleString(ru ? "ru" : "en", {
      dateStyle: "short",
      timeStyle: "short",
    });
  const description = ru
    ? "Скопировать ссылку на резюме и разбор ИИ. Без входа в Estimate"
    : "Copy link to CV and AI review. No sign-in required";
  const revoke = ru ? "Отозвать ссылку" : "Revoke link";
  async function copy() {
    if (busy) return;
    setBusy(true);
    try {
      const data = await post<{ key: string; expires: string }>(path);
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, { expires: data.expires });
      const url = new URL("/candidate-view", window.location.origin);
      url.hash = data.key;
      try {
        await navigator.clipboard.writeText(url.href);
        notify(
          ru
            ? "Ссылка скопирована. Доступ без входа до " + date(data.expires)
            : "Link copied. Guest access until " + date(data.expires),
        );
      } catch {
        setManual(url.href);
      }
    } catch (e) {
      notify(errorMessage(e), true);
    } finally {
      setBusy(false);
    }
  }
  async function disable() {
    setBusy(true);
    try {
      await remove(path);
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, { expires: null });
      setConfirm(false);
      notify(ru ? "Ссылка отозвана" : "Link revoked");
    } catch (e) {
      notify(errorMessage(e), true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <span style={{ display: "inline-flex", gap: 2 }}>
        <Button
          variant="ghost"
          className="hr-card-priority"
          aria-label={description}
          title={
            description +
            (expires
              ? (ru ? " до " : " until ") + date(expires)
              : ru
                ? " на 7 дней"
                : " for 7 days")
          }
          disabled={busy}
          onClick={copy}
        >
          <Link2 size={19} />
        </Button>
        {expires && (
          <Button
            variant="ghost"
            className="hr-card-priority"
            aria-label={revoke}
            title={revoke}
            disabled={busy}
            onClick={() => setConfirm(true)}
          >
            <Link2Off size={17} />
          </Button>
        )}
      </span>
      {confirm && (
        <Confirm
          title={revoke + "?"}
          action={revoke}
          onConfirm={disable}
          busy={busy}
          onClose={() => setConfirm(false)}
        >
          {ru
            ? "Все, кому отправили эту ссылку, потеряют доступ к резюме и разбору."
            : "Everyone with this link will lose access to the CV and review."}
        </Confirm>
      )}
      {manual && (
        <Modal
          title={ru ? "Скопируйте ссылку" : "Copy link"}
          onClose={() => setManual("")}
        >
          <div className="modal-body">
            <p>
              {ru
                ? "Браузер заблокировал копирование. По ссылке можно открыть резюме и разбор без входа."
                : "Clipboard access blocked. Anyone with the link can open the CV and review."}
            </p>
            <input
              autoFocus
              aria-label={ru ? "Ссылка" : "Link"}
              style={{ width: "100%" }}
              readOnly
              value={manual}
              onFocus={(e) => e.target.select()}
              onClick={(e) => e.currentTarget.select()}
            />
          </div>
        </Modal>
      )}
    </>
  );
}
