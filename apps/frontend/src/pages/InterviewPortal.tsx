import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  Camera,
  CheckCircle,
  Circle,
  RotateCcw,
  Send,
  Square,
} from "lucide-react";
import { API_ORIGIN } from "../lib/api";
import { LanguageSwitch, useI18n } from "../lib/i18n";
import { Button, ErrorNotice, Loading } from "../components/ui";
import { InterviewPlayer } from "../components/InterviewPlayer";

type Session = {
  role: "invite" | "viewer";
  name?: string;
  vacancy: string;
  questions: string[];
  answered: number;
};
const limit = 120;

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
  return (
    <main className="iv-portal">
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
        ) : (
          <Recorder
            key={data.answered}
            token={token}
            session={data}
            follow={setData}
            reload={reload}
          />
        )}
      </article>
    </main>
  );
}

function Recorder({
  token,
  session,
  follow,
  reload,
}: {
  token: string;
  session: Session;
  follow: (v: Session) => void;
  reload: () => void;
}) {
  const { language } = useI18n();
  const ru = language === "ru";
  const [phase, setPhase] = useState<
    | "idle"
    | "waiting"
    | "preview"
    | "recording"
    | "stopping"
    | "review"
    | "upload"
  >("idle");
  const [time, setTime] = useState(0);
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const mounted = useRef(false);
  const [clip, setClip] = useState<Blob>();
  const [url, setUrl] = useState("");
  const i = session.answered;
  function release() {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (recorder.current?.state === "recording") recorder.current.stop();
      release();
    };
  }, []);
  useEffect(() => {
    if (!clip) {
      setUrl("");
      return;
    }
    const src = URL.createObjectURL(clip);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [clip]);
  useEffect(() => {
    if (phase !== "recording") return;
    const started = Date.now();
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - started) / 1000);
      setTime(Math.min(elapsed, limit));
      if (elapsed >= limit) stop();
    }, 250);
    return () => clearInterval(timer);
  }, [phase]);
  async function preview() {
    setError("");
    setTime(0);
    setPhase("waiting");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw Error();
      const access = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 960 },
          height: { ideal: 540 },
          facingMode: "user",
        },
        audio: true,
      });
      if (!mounted.current || !video.current) {
        access.getTracks().forEach((t) => t.stop());
        return;
      }
      setClip(undefined);
      stream.current = access;
      video.current.srcObject = access;
      await video.current.play();
      setPhase("preview");
    } catch {
      release();
      setPhase(clip ? "review" : "idle");
      setError(
        ru
          ? "Проверьте доступ к камере и микрофону. Откройте ссылку в Chrome или Safari."
          : "Check camera and microphone permissions. Open your link in Chrome or Safari.",
      );
    }
  }
  function stop() {
    if (recorder.current?.state !== "recording") return;
    setPhase("stopping");
    recorder.current.stop();
  }
  function record() {
    if (!stream.current) return;
    setError("");
    const fail = () => {
      recorder.current = null;
      release();
      setPhase("idle");
      setError(
        ru
          ? "Запись прервалась. Попробуйте ещё раз."
          : "Recording interrupted. Please try again.",
      );
    };
    try {
      const mimeType = [
        "video/webm;codecs=vp8,opus",
        "video/mp4",
        "video/webm",
      ].find((t) => MediaRecorder.isTypeSupported(t));
      if (!mimeType) throw Error();
      const r = new MediaRecorder(stream.current, {
        mimeType,
        videoBitsPerSecond: 1_000_000,
        audioBitsPerSecond: 96000,
      });
      recorder.current = r;
      const parts: Blob[] = [];
      r.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data);
      };
      r.onerror = fail;
      r.onstop = () => {
        if (!mounted.current || recorder.current !== r) return;
        recorder.current = null;
        release();
        const blob = new Blob(parts, { type: mimeType.split(";")[0] });
        if (blob.size < 1024 || blob.size > 32 * 1024 * 1024) {
          setPhase("idle");
          setError(
            ru
              ? "Перезапишите ответ. Допустимый размер от 1 КБ до 32 МБ."
              : "Please record again. File size must be between 1 KB and 32 MB.",
          );
          return;
        }
        setClip(blob);
        setPhase("review");
      };
      r.start(1000);
      setPhase("recording");
    } catch {
      fail();
    }
  }
  async function send() {
    if (!clip) return;
    setPhase("upload");
    setError("");
    try {
      const next = await query(token, AbortSignal.timeout(160000), {
        index: i,
        clip,
      });
      if (mounted.current) follow(next);
    } catch (e) {
      if (e === 409 || e === 404) {
        reload();
        return;
      }
      setPhase("review");
      setError(
        e === 415 || e === 422
          ? ru
            ? "Не удалось прочитать видео. Запишите заново."
            : "Could not read video. Record again."
          : ru
            ? "Ответ не отправлен. Проверьте соединение и повторите."
            : "Upload failed. Check your connection and try again.",
      );
    }
  }
  const review = phase === "review" || phase === "upload";
  const remaining = limit - time;
  return (
    <>
      <div className="iv-line">
        <strong>{session.vacancy}</strong>
        <span className="iv-muted">
          {ru ? "Вопрос" : "Question"} {i + 1} / {session.questions.length}
        </span>
      </div>
      <h1>{session.questions[i]}</h1>
      <video
        className="iv-video"
        ref={video}
        hidden={review || phase === "idle"}
        muted
        playsInline
        autoPlay
      />
      {review && url && (
        <video className="iv-video" playsInline src={url} controls />
      )}
      {phase === "idle" && (
        <p className="iv-muted">
          {ru
            ? "На ответ даётся 2 минуты. До отправки его можно переснять. Запись получит команда подбора WallPanels."
            : "You have 2 minutes per answer. You can re-record before sending. The WallPanels hiring team will receive your video."}
        </p>
      )}
      {phase === "preview" && (
        <p className="iv-muted">
          {ru
            ? "Проверьте кадр. Запись ещё не началась."
            : "Check your framing. Recording has not started."}
        </p>
      )}
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <div className="iv-actions">
        {phase === "idle" || phase === "waiting" ? (
          <Button
            variant="primary"
            busy={phase === "waiting"}
            onClick={() => void preview()}
          >
            <Camera size={17} />
            {ru ? "Проверить камеру и микрофон" : "Check camera & microphone"}
          </Button>
        ) : phase === "preview" ? (
          <>
            <Button variant="primary" onClick={record}>
              <Circle size={15} fill="currentColor" />
              {ru ? "Начать запись" : "Start recording"}
            </Button>
            <Button
              onClick={() => {
                release();
                setPhase("idle");
              }}
            >
              {ru ? "Отмена" : "Cancel"}
            </Button>
          </>
        ) : review ? (
          <>
            <Button
              variant="primary"
              busy={phase === "upload"}
              onClick={() => void send()}
            >
              <Send size={16} />
              {ru ? "Отправить ответ" : "Submit answer"}
            </Button>
            <Button
              disabled={phase === "upload"}
              onClick={() => void preview()}
            >
              <RotateCcw size={16} />
              {ru ? "Перезаписать" : "Record again"}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="primary"
              busy={phase === "stopping"}
              onClick={stop}
            >
              <Square size={15} fill="currentColor" />
              {ru ? "Остановить" : "Stop recording"}
            </Button>
            <strong className="iv-counter">
              {Math.floor(remaining / 60)}:
              {String(remaining % 60).padStart(2, "0")}
            </strong>
          </>
        )}
      </div>
    </>
  );
}
