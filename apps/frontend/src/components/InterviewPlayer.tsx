import { useEffect, useState } from "react";
import { PlayCircle } from "lucide-react";
import { API_ORIGIN, TOKEN_KEY } from "../lib/api";
import { tokenStorage } from "../lib/portal";
import { useI18n } from "../lib/i18n";
import { Button, ErrorNotice, Loading } from "./ui";
import "./interview.css";

type Playback = {
  questions: string[];
  answered: number;
  path: string;
  link?: string;
};

export function InterviewPlayer({ questions, answered, path, link }: Playback) {
  const { language } = useI18n();
  const ru = language === "ru";
  const [active, setActive] = useState<number | null>(null);
  return (
    <div className="iv-answers">
      {questions.map((question, i) => (
        <div className="iv-answer" key={i}>
          <div className="iv-line">
            <span className="iv-number">{i + 1}</span>
            <strong>{question}</strong>
            {i < answered ? (
              <Button
                aria-expanded={active === i}
                onClick={() => setActive(active === i ? null : i)}
              >
                <PlayCircle size={16} />
                {active === i
                  ? ru
                    ? "Свернуть"
                    : "Close"
                  : ru
                    ? "Смотреть"
                    : "Watch"}
              </Button>
            ) : (
              <span className="iv-muted">{ru ? "Нет ответа" : "Pending"}</span>
            )}
          </div>
          {active === i && (
            <Recording key={path + i} path={path + "/" + i} link={link} />
          )}
        </div>
      ))}
    </div>
  );
}

function Recording({ path, link }: { path: string; link?: string }) {
  const { language } = useI18n();
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [retry, tryAgain] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    let src = "";
    setUrl("");
    setFailed(false);
    async function load() {
      try {
        const headers = new Headers();
        if (link) headers.set("X-Interview", link);
        else
          headers.set(
            "Authorization",
            "Bearer " + tokenStorage.getItem(TOKEN_KEY),
          );
        const res = await fetch(API_ORIGIN + "/api/v1" + path, {
          headers,
          signal: abort.signal,
          cache: "no-store",
          credentials: "omit",
        });
        if (!res.ok) throw Error();
        const video = await res.blob();
        if (!abort.signal.aborted) {
          src = URL.createObjectURL(video);
          setUrl(src);
        }
      } catch {
        if (!abort.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => {
      abort.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [path, link, retry]);
  if (failed)
    return (
      <ErrorNotice retry={() => tryAgain((v) => v + 1)}>
        {language === "ru"
          ? "Не удалось воспроизвести ответ. Проверьте ссылку и соединение."
          : "Could not play this answer. Check the link and connection."}
      </ErrorNotice>
    );
  return url ? (
    <video
      className="iv-video"
      src={url}
      controls
      playsInline
      autoPlay
      onError={() => setFailed(true)}
    />
  ) : (
    <Loading />
  );
}
