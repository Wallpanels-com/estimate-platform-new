import { lazy, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { CheckCircle } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../lib/auth";
import { API_ORIGIN, ApiError, request } from "../lib/api";
import { LanguageSwitch, useI18n } from "../lib/i18n";
import { Button, ErrorNotice, Loading } from "../components/ui";
import { VideoRecorder, type Devices } from "../components/VideoRecorder";
import { answerSeconds } from "../components/InterviewTime";
import {
  InterviewPlayer,
  Recording,
  libraryPath,
} from "../components/InterviewPlayer";

type Session = {
  consent_required?: boolean;
  recording_policy?: "video-v2-until-revoked";
  role: "invite" | "viewer";
  name?: string;
  vacancy: string;
  questions: string[];
  answered: number;
  skipped?: number[];
  title?: string;
  description?: string;
  instructions?: string;
  videos?: boolean[];
  welcome?: { name: string; text: string; video: boolean };
  blocks?: { name: string; text: string; answer_seconds?: number }[];
  preview?: boolean;
};

type Submission = { index: number; clip: Blob } | { index: number; skip: true };

async function query(
  token: string,
  signal: AbortSignal,
  answer?: Submission,
): Promise<Session> {
  const url =
    API_ORIGIN +
    "/api/v1/interviews" +
    (answer ? "/" + answer.index + ("skip" in answer ? "/skip" : "") : "");
  const res = await fetch(url, {
    method: answer ? "POST" : "GET",
    headers: { "X-Interview": token },
    credentials: "omit",
    cache: "no-store",
    signal,
    body: answer && "clip" in answer ? answer.clip : undefined,
  });
  if (!res.ok) throw res.status;
  return res.json();
}

export default function InterviewPortal() {
  const { hash } = useLocation();
  if (hash === "#demo") return <OwnerPracticePreview />;
  return <SessionPage key={hash} token={hash.slice(1)} />;
}

const PracticeWelcome = lazy(() => import("../components/PracticeWelcome"));

function OwnerPracticePreview() {
  const { user, loading } = useAuth();
  const ru = useI18n().language === "ru";
  const preview = useQuery({
    queryKey: ["practice-preview", user?.id],
    queryFn: ({ signal }) =>
      request<{ invite: string }>(libraryPath + "/practice/preview", {
        signal,
        cache: "no-store",
      }),
    enabled: !!user?.owner_preview,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (loading || preview.isLoading) return <Loading layout="interview" />;
  if (user?.owner_preview && preview.data)
    return (
      <SessionPage
        key={preview.data.invite}
        token={preview.data.invite}
        previewDesign
      />
    );
  return (
    <main className="iv-portal iv-pilot">
      <article>
        {!user?.owner_preview ? (
          <p>
            {ru
              ? "Откройте ссылку в браузере, где вы вошли в свой аккаунт Estimate."
              : "Open this link in the browser where you’re signed in to your Estimate account."}
          </p>
        ) : preview.error instanceof ApiError &&
          preview.error.status === 404 ? (
          <a href="/hr-preview/video-interviews">
            {ru
              ? "Получите новую ссылку в разделе «Пробное интервью»"
              : "Get a new link under Practice interview"}
          </a>
        ) : (
          <ErrorNotice retry={() => void preview.refetch()}>
            {ru
              ? "Не удалось открыть пробное интервью."
              : "Could not open the practice interview."}
          </ErrorNotice>
        )}
      </article>
    </main>
  );
}

function SessionPage({
  token,
  previewDesign,
}: {
  token: string;
  previewDesign?: boolean;
}) {
  const { language } = useI18n();
  const ru = language === "ru";
  const [data, setData] = useState<Session>();
  const [failure, setFailure] = useState<number>();
  const [devices, ready] = useState<Devices>();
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
        headers: {
          "X-Interview": token,
          "X-Interview-Consent": data?.recording_policy ?? "video-v1",
        },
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
  const seconds = answerSeconds(data?.blocks?.[i]?.answer_seconds);
  const skipped = data?.skipped?.length ?? 0;
  async function submit(answer: Submission) {
    try {
      const timeout = "skip" in answer ? 20_000 : 310_000;
      const next = await query(token, AbortSignal.timeout(timeout), answer);
      setData(next);
      window.scrollTo(0, 0);
    } catch (e) {
      if (e === 409 || e === 404) {
        reload();
        return;
      }
      throw e;
    }
  }
  const hasVideo = !!(
    data?.role === "invite" &&
    (accepted
      ? data.videos?.[i]
      : data.welcome?.video || (!data.consent_required && data.videos?.[i]))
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
        if (
          !controller.signal.aborted &&
          (!latest.videos?.[i] || !latest.welcome?.video)
        )
          setData((previous) =>
            previous && previous.answered === i
              ? { ...previous, videos: latest.videos, welcome: latest.welcome }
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
  if (
    previewDesign &&
    data?.role === "invite" &&
    data.consent_required &&
    !accepted &&
    i < data.questions.length
  )
    return (
      <PracticeWelcome
        minutes={seconds / 60}
        onContinue={consent}
        busy={submitting}
        error={error}
      >
        <RecordingPolicy ru={ru} extended={!!data.recording_policy} />
      </PracticeWelcome>
    );

  const content = (
    <main
      className={data?.consent_required ? "iv-portal iv-pilot" : "iv-portal"}
    >
      <header>
        {previewDesign ? (
          <img
            width="148"
            src="/brand/wallpanels-verona-transparent.png"
            alt="WallPanels.com by Verona Home"
          />
        ) : (
          <strong>WALLPANELS.COM</strong>
        )}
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
          <Loading layout="interview" />
        ) : data.role === "viewer" ? (
          <>
            <h1>{data.name}</h1>
            <p className="iv-muted">{data.vacancy}</p>
            <InterviewPlayer
              questions={data.questions}
              answered={data.answered}
              skipped={data.skipped}
              answerSeconds={data.blocks?.map((p) =>
                answerSeconds(p.answer_seconds),
              )}
              path="/interviews"
              link={token}
            />
          </>
        ) : data.answered === data.questions.length ? (
          <div className="iv-complete" role="status">
            <CheckCircle size={36} />
            <h1>{ru ? "Спасибо за интервью!" : "Thank you!"}</h1>
            <p>
              {skipped
                ? ru
                  ? `Ответов — ${data.answered - skipped}. Пропущено — ${skipped}. Окно можно закрыть.`
                  : `Answers submitted — ${data.answered - skipped}. Skipped — ${skipped}. You can close this window.`
                : ru
                  ? "Все ответы отправлены. Окно можно закрыть."
                  : "All answers submitted. You can close this window."}
            </p>
          </div>
        ) : data.consent_required && !accepted ? (
          <>
            <div className={data.welcome?.video ? "iv-stage" : "iv-text"}>
              {data.welcome?.video && (
                <Recording path="/interviews/questions/-1" link={token} />
              )}
              <div className="iv-text">
                {data.vacancy !== data.title && (
                  <p className="iv-muted">{data.vacancy}</p>
                )}
                <h1>
                  {data.title || (ru ? "Видеоинтервью" : "Video interview")}
                </h1>
                {data.welcome?.name && <h2>{data.welcome.name}</h2>}
                {data.welcome?.text && <p>{data.welcome.text}</p>}
                <p>
                  {ru ? "Вопросов осталось" : "Questions left"}{" "}
                  {data.questions.length - i} / {data.questions.length}.{" "}
                  {ru
                    ? "Лимит времени указан у каждого вопроса. Можно переснять ответ до отправки или пропустить вопрос."
                    : "Each question shows its time limit. You can retake your answer before submitting or skip a question."}
                </p>
              </div>
            </div>
            <div className="iv-policy">
              <h2>
                {ru ? "Как используются записи" : "How recordings are used"}
              </h2>
              <RecordingPolicy ru={ru} extended={!!data.recording_policy} />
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
              {data.blocks
                ? ru
                  ? "Продолжить"
                  : "Continue"
                : ru
                  ? "Перейти к вопросам"
                  : "Continue to questions"}
            </Button>
          </>
        ) : data.blocks && !devices ? (
          <div className="iv-stage">
            <div className="iv-text">
              <h1>
                {ru ? "Проверка камеры и звука" : "Check video and audio"}
              </h1>
              <p>
                {ru
                  ? "Проверьте изображение и звук или сразу откройте вопросы. Запись начнётся только после нажатия «Начать запись»."
                  : "Check your video and audio or go straight to the questions. Recording only begins after you select Start recording."}
              </p>
            </div>
            <VideoRecorder key="check" onTest={ready} save={async () => {}} />
          </div>
        ) : (
          <div className="iv-stage iv-response">
            <div className="iv-text">
              <div className="iv-line">
                <strong>
                  {ru ? "Вопрос" : "Question"} {i + 1} / {data.questions.length}
                </strong>
                <span>
                  {ru ? "Лимит" : "Limit"}{" "}
                  {String(seconds / 60).padStart(2, "0")}:00
                </span>
              </div>
              <progress max={data.questions.length} value={i + 1} />
              <div className="iv-question-copy">
                <h1>
                  {data.blocks?.[i]?.name ||
                    (data.blocks?.[i] && !data.blocks[i].text
                      ? (ru ? "Вопрос " : "Question ") + (i + 1)
                      : data.questions[i])}
                </h1>
                {data.blocks?.[i]?.name && data.blocks[i].text && (
                  <p>{data.blocks[i].text}</p>
                )}
              </div>
            </div>
            <VideoRecorder
              key={"answer" + i}
              devices={devices}
              prompt={
                data.videos?.[i] && (
                  <Recording path={"/interviews/questions/" + i} link={token} />
                )
              }
              canPreview={data.preview}
              limit={seconds}
              lastQuestion={i + 1 === data.questions.length}
              onSkip={() => submit({ index: i, skip: true })}
              save={(clip) => submit({ index: i, clip })}
            />
          </div>
        )}
      </article>
    </main>
  );
  return previewDesign && data ? (
    <div className="practice-stage">{content}</div>
  ) : (
    content
  );
}

function RecordingPolicy({ ru, extended }: { ru: boolean; extended: boolean }) {
  return (
    <>
      <p>
        {ru
          ? "WallPanels хранит видео в закрытом хранилище для подбора персонала. "
          : "WallPanels stores videos privately for recruitment. "}
        {extended
          ? ru
            ? "Ответы доступны команде подбора. Любой, кто получит ссылку для просмотра, сможет смотреть ответы без входа в систему, пока команда не отзовёт ссылку. "
            : "The hiring team can watch your answers. Anyone with a viewing link can watch without signing in until the team revokes the link. "
          : ru
            ? "Ответы доступны команде подбора и тем, кому она выдаст временную ссылку. "
            : "The hiring team and anyone they give a temporary viewing link to can watch your answers. "}
        {ru
          ? "Аудио и текст могут обрабатываться сервисом Groq для расшифровки и краткого разбора. Решение принимает человек."
          : "Groq may process audio and text for transcription and summaries. Hiring decisions are made by people."}
      </p>
      <p>
        {ru
          ? "Чтобы отказаться, запросить удаление или другой формат, ответьте на письмо рекрутера. Не передавайте персональную ссылку."
          : "To decline, request deletion or ask for another format, reply to your recruiter. Keep your personal link private."}
      </p>
    </>
  );
}
