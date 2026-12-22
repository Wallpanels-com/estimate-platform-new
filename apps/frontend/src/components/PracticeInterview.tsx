import { useAuth } from "../lib/auth";
import { interviewLink, practicePreviewLink } from "../lib/interviewLink";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, CirclePlay } from "lucide-react";
import { errorMessage, post } from "../lib/api";
import { Button, ErrorNotice, Modal, ModalPresence } from "./ui";
import { useI18n } from "../lib/i18n";
import { libraryPath } from "./InterviewPlayer";

export default function PracticeInterview() {
  const ru = useI18n().language === "ru";
  const preview = useAuth().user?.owner_preview;
  const client = useQueryClient();
  const [open, show] = useState(false);
  const [link, setLink] = useState("");
  const [expires, setExpires] = useState("");
  const [busy, pending] = useState(false);
  const [error, fail] = useState("");
  const [copied, done] = useState(false);
  async function create() {
    if (busy) return;
    fail("");
    pending(true);
    try {
      const data = await post<{ invite: string; until: string }>(
        libraryPath + "/practice",
        {},
      );
      setExpires(
        new Date(data.until).toLocaleString(ru ? "ru-RU" : "en-US", {
          dateStyle: "medium",
          timeStyle: "short",
        }),
      );
      setLink(preview ? practicePreviewLink() : interviewLink(data.invite));
      void client.invalidateQueries({ queryKey: ["video-sessions"] });
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      pending(false);
    }
  }
  return (
    <>
      <Button
        onClick={() => {
          show(true);
          fail("");
          setLink("");
          done(false);
        }}
      >
        <CirclePlay size={16} />
        {ru ? "Пробное интервью" : "Practice interview"}
      </Button>
      <ModalPresence>
        {open && (
          <Modal
            title={ru ? "Пробное интервью" : "Practice interview"}
            dismissible={!busy}
            onClose={() => show(false)}
          >
            <div className="modal-body iv-practice">
              {link ? (
                <div className="practice-pass">
                  <label htmlFor="practice-address">
                    {preview
                      ? ru
                        ? "Ваш предпросмотр"
                        : "Your preview"
                      : ru
                        ? "Личная ссылка для ответа"
                        : "Your private response link"}
                  </label>
                  <input
                    id="practice-address"
                    readOnly
                    value={link}
                    onFocus={(e) => e.target.select()}
                  />
                  <small>
                    {preview &&
                      (ru
                        ? "Откройте в браузере, где вы вошли в Estimate. "
                        : "Open in the browser where you’re signed in to Estimate. ")}
                    {ru ? "Действует до " : "Expires "}
                    {expires}
                  </small>
                </div>
              ) : (
                <p>
                  {ru
                    ? "Один вопрос о вашем проекте. На ответ — до трёх минут."
                    : "One question about your project. Up to three minutes to answer."}
                </p>
              )}
              <p>
                {ru
                  ? "Ответ увидит команда подбора в разделе «Приглашения и ответы». В отчёты пробная запись не попадёт."
                  : "The recruiting team can see your response in Invites and answers. Practice is excluded from reports."}
              </p>
              {error && <ErrorNotice>{error}</ErrorNotice>}
            </div>
            <footer className="modal-footer">
              {link ? (
                <>
                  <Button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(link);
                        done(true);
                        fail("");
                      } catch {
                        fail(
                          ru
                            ? "Выделите и скопируйте ссылку из поля."
                            : "Select and copy the link above.",
                        );
                      }
                    }}
                  >
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                    {copied
                      ? ru
                        ? "Скопировано"
                        : "Copied"
                      : ru
                        ? "Скопировать"
                        : "Copy link"}
                  </Button>
                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="button primary"
                  >
                    {ru ? "Открыть интервью" : "Open interview"}
                  </a>
                </>
              ) : (
                <>
                  <Button disabled={busy} onClick={() => show(false)}>
                    {ru ? "Отмена" : "Cancel"}
                  </Button>
                  <Button
                    busy={busy}
                    variant="primary"
                    onClick={() => void create()}
                  >
                    {ru ? "Получить ссылку" : "Get link"}
                  </Button>
                </>
              )}
            </footer>
          </Modal>
        )}
      </ModalPresence>
    </>
  );
}
