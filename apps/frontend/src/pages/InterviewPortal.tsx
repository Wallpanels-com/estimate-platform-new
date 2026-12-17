import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { CheckCircle } from "lucide-react";
import { API_ORIGIN } from "../lib/api";
import { LanguageSwitch, useI18n } from "../lib/i18n";
import { Button, ErrorNotice, Loading } from "../components/ui";
import { VideoRecorder } from "../components/VideoRecorder";
import { InterviewPlayer, Recording } from "../components/InterviewPlayer";

type Session = {
  consent_required?: boolean;
  role: "invite" | "viewer";
  name?: string;
  vacancy: string;
  questions: string[];
  answered: number;
  title?: string;
  description?: string;
  instructions?: string;
  videos?: boolean[];
  preview?: boolean;
};

async function query(
  token: string,
  signal: AbortSignal,
  answer?: { index: number; clip: Blob },
): Promise<Session> {
  const url =
    API_ORIGIN + "/api/v1/interviews" + (answer ? "/" + answer.index : "");
  const res = await fetch(url, {
    method: answer ? "POST" : "GET",
    headers: { "X-Interview": token },
    credentials: "omit",
    cache: "no-store",
    signal,
    body: answer?.clip,
  });
  if (!res.ok) throw res.status;
  return res.json();
}

export default function InterviewPortal() {
  const { hash } = useLocation();
  return <SessionPage key={hash} token={hash.slice(1)} />;
}

function SessionPage({ token }: { token: string }) {
  const { language } = useI18n();
  const ru = language === "ru";
  const [data, setData] = useState<Session>();
  const [failure, setFailure] = useState<number>();
  const [accepted, accept] = useState(false);
  const [checked, check] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(false);
  async function consent() {
    setSubmitting(true);
    setError(false);
    try {
      const res = await fetch(API_ORIGIN + "/api/v1/interviews/consent", {
        method: "POST",
        credentials: "omit",
        headers: { "X-Interview": token, "X-Interview-Consent": "video-v1" },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw Error();
      accept(true);
    } catch {
      setError(true);
    } finally {
      setSubmitting(false);
    }
  }
  const [attempt, refresh] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setFailure(undefined);
    query(token, abort.signal)
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setFailure(typeof e === "number" ? e : 500);
      });
    return () => abort.abort();
  }, [attempt, token]);
  const reload = () => {
    setData(undefined);
    refresh((v) => v + 1);
  };
  const i = data?.answered ?? 0;
  const hasVideo = !!(
    data?.role === "invite" &&
    data.videos?.[i] &&
    (!data.consent_required || accepted)
  );
  useEffect(() => {
    if (!hasVideo) return;
    const controller = new AbortController();
    let loading = false;
    const refreshVideo = async () => {
      if (document.hidden || loading) return;
      loading = true;
      try {
        const latest = await query(token, controller.signal);
        // Never reset recording state or advance the question because of a background refresh.
        if (!controller.signal.aborted && !latest.videos?.[i])
          setData((previous) =>
            previous && previous.answered === i
              ? { ...previous, videos: latest.videos }
              : previous,
          );
      } catch {
      } finally {
        loading = false;
      }
    };
    const timer = window.setInterval(refreshVideo, 10000);
    document.addEventListener("visibilitychange", refreshVideo);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVideo);
    };
  }, [i, token, hasVideo]);
  return (
    <main
      className={data?.consent_required ? "iv-portal iv-pilot" : "iv-portal"}
    >
      <header>
        <strong>WALLPANELS.COM</strong>
        <LanguageSwitch />
      </header>
      <article>
        {failure === 404 ? (
          <h2>
            {ru
              ? "Ссылка недействительна. Запросите новую у рекрутера."
              : "This link is no longer valid. Ask your recruiter for a new link."}
          </h2>
        ) : failure ? (
          <ErrorNotice retry={reload}>
            {ru
              ? "Не удалось открыть интервью."
              : "Could not open this interview."}
          </ErrorNotice>
        ) : !data ? (
          <Loading />
        ) : data.role === "viewer" ? (
          <>
            <h1>{data.name}</h1>
            <p className="iv-muted">{data.vacancy}</p>
            <InterviewPlayer
              questions={data.questions}
              answered={data.answered}
              path="/interviews"
              link={token}
            />
          </>
        ) : data.answered === data.questions.length ? (
          <div className="iv-complete" role="status">
            <CheckCircle size={36} />
            <h1>{ru ? "Спасибо за интервью!" : "Thank you!"}</h1>
            <p>
              {ru
                ? "Все ответы отправлены. Окно можно закрыть."
                : "All answers submitted. You can close this window."}
            </p>
          </div>
        ) : data.consent_required && !accepted ? (
          <>
            <p className="iv-muted">{data.vacancy}</p>
            <h1>{data.title || (ru ? "Видеоинтервью" : "Video interview")}</h1>
            {data.description && <p>{data.description}</p>}
            {data.instructions && (
              <p className="iv-instructions">{data.instructions}</p>
            )}
            <p>
              {ru ? "Вопросов осталось" : "Questions left"}{" "}
              {data.questions.length - i} / {data.questions.length}.{" "}
              {ru
                ? "На каждый ответ до двух минут. Можно переснять до отправки."
                : "Take up to two minutes per answer. You can retake before submitting."}
            </p>
            <div className="iv-policy">
              <h2>
                {ru ? "Как используются записи" : "How recordings are used"}
              </h2>
              <p>
                {ru
                  ? "WallPanels хранит видео в закрытом хранилище для подбора персонала. Ответы доступны команде подбора и тем, кому она выдаст временную ссылку. Аудио и текст могут обрабатываться сервисом Groq для расшифровки и краткого разбора. Решение принимает человек."
                  : "WallPanels stores videos privately for recruitment. The hiring team and anyone they give a temporary viewing link to can watch your answers. Groq may process audio and text for transcription and summaries. Hiring decisions are made by people."}
              </p>
              <p>
                {ru
                  ? "Чтобы отказаться, запросить удаление или другой формат, ответьте на письмо рекрутера. Не передавайте персональную ссылку."
                  : "To decline, request deletion or ask for another format, reply to your recruiter. Keep your personal link private."}
              </p>
            </div>
            <label className="iv-consent">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => check(e.target.checked)}
              />
              {ru
                ? "Согласен на запись видео и обработку данных на этих условиях"
                : "I agree to recording and processing on these terms"}
            </label>
            {error && (
              <ErrorNotice>
                {ru
                  ? "Проверьте соединение и срок действия ссылки."
                  : "Check your connection and link expiration."}
              </ErrorNotice>
            )}
            <Button
              variant="primary"
              disabled={!checked}
              busy={submitting}
              onClick={() => void consent()}
            >
              {ru ? "Перейти к вопросам" : "Continue to questions"}
            </Button>
          </>
        ) : (
          <>
            <div className="iv-line">
              <strong>{data.vacancy}</strong>
              <span>
                {i + 1} / {data.questions.length}
              </span>
            </div>
            <h1>{data.questions[i]}</h1>
            {data.videos?.[i] && (
              <Recording
                key={i}
                path={"/interviews/questions/" + i}
                link={token}
              />
            )}
            <VideoRecorder
              key={"answer" + i}
              canPreview={data.preview}
              save={async (clip) => {
                try {
                  const next = await query(token, AbortSignal.timeout(160000), {
                    index: i,
                    clip,
                  });
                  setData(next);
                  window.scrollTo(0, 0);
                } catch (e) {
                  if (e === 409 || e === 404) {
                    reload();
                    return;
                  }
                  throw e;
                }
              }}
            />
          </>
        )}
      </article>
    </main>
  );
}
