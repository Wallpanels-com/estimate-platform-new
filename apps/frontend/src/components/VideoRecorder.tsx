import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { Camera, Circle, RotateCcw, Send, Square } from "lucide-react";
import Select from "./Select";
import { useI18n } from "../lib/i18n";
import { Button, ErrorNotice } from "./ui";

// Match the interview endpoint's per-question upload ceilings.
const uploadMiB: Record<number, number> = {
  180: 32,
  240: 48,
  300: 64,
  480: 96,
};
export type Devices = { videoinput?: string; audioinput?: string };

export function VideoRecorder({
  save,
  prompt,
  onTest,
  onSkip,
  lastQuestion,
  limit = 180,
  devices,
  canPreview = true,
  staff = false,
  deferred = false,
  onClose,
}: {
  prompt?: React.ReactNode;
  devices?: Devices;
  onTest?: (devices: Devices) => void;
  onSkip?: () => Promise<void>;
  lastQuestion?: boolean;
  limit?: number;
  save: (blob: Blob, seconds: number) => Promise<void>;
  canPreview?: boolean;
  staff?: boolean;
  deferred?: boolean;
  onClose?: () => void;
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
  const maxMiB = uploadMiB[limit] ?? 32;
  const [skipping, setSkipping] = useState<"confirm" | "saving">();
  const [prep, setPrep] = useState<number | null>(null);
  useEffect(() => {
    if (!prep || phase !== "idle") return;
    const timer = window.setTimeout(() => setPrep(prep - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [prep, phase]);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [selected, select] = useState<Devices>(devices || {});
  const [countdown, count] = useState(0);
  useEffect(() => {
    if (!countdown) return;
    const timer = window.setTimeout(() => {
      if (countdown === 1) record();
      count(countdown - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdown]);
  const [time, setTime] = useState(0);
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const skipButton = useRef<HTMLButtonElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const mounted = useRef(false);
  const [clip, setClip] = useState<Blob>();
  const [url, setUrl] = useState("");
  const meter = useRef<HTMLMeterElement>(null);
  const start = useRef(0);
  const duration = useRef(0);
  useLayoutEffect(() => {
    if (!staff && phase === "idle" && !error) return;
    // Keep the camera and its actions together even when the stream replaces
    // a one-line button near the bottom of a long form.
    const actions = controls.current;
    if (!actions) return;
    const area = actions.closest(".iv-prompt") ?? actions.parentElement;
    const height =
      actions.closest(".modal-body")?.clientHeight ?? window.innerHeight;
    const recorderBox = actions.parentElement;
    const target =
      area && area.clientHeight + 24 <= height
        ? area
        : recorderBox && recorderBox.clientHeight + 24 <= height
          ? recorderBox
          : actions;
    target.scrollIntoView({ behavior: "instant", block: "nearest" });
  }, [phase, url, error, staff]);
  useEffect(() => {
    if (phase === "idle" && skipping !== "saving") return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase, skipping]);
  useEffect(() => {
    if (phase !== "preview" || !stream.current || !window.AudioContext) return;
    const ctx = new AudioContext();
    const analyzer = ctx.createAnalyser();
    ctx.createMediaStreamSource(stream.current).connect(analyzer);
    const values = new Uint8Array(analyzer.frequencyBinCount);
    const timer = setInterval(() => {
      analyzer.getByteTimeDomainData(values);
      if (meter.current)
        meter.current.value = Math.min(
          100,
          Math.max(...values.map((v) => Math.abs(v - 128))) * 3,
        );
    }, 90);
    return () => {
      clearInterval(timer);
      void ctx.close();
    };
  }, [phase]);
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
    const started = start.current;
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - started) / 1000);
      setTime(Math.min(elapsed, limit));
      if (elapsed >= limit) stop();
    }, 250);
    return () => clearInterval(timer);
  }, [phase, limit]);
  async function preview(next: Devices = selected) {
    release();
    setError("");
    setTime(0);
    setPhase("waiting");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw Error();
      const access = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: next.videoinput ? { ideal: next.videoinput } : undefined,
          width: { ideal: 960 },
          height: { ideal: 540 },
          facingMode: "user",
        },
        audio: next.audioinput
          ? { deviceId: { ideal: next.audioinput } }
          : true,
      });
      if (!mounted.current || !video.current) {
        access.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = access;
      video.current.muted = true;
      video.current.srcObject = access;
      await video.current.play();
      if (!mounted.current || stream.current !== access) return;
      if (onTest) {
        select({
          videoinput: access.getVideoTracks()[0]?.getSettings().deviceId,
          audioinput: access.getAudioTracks()[0]?.getSettings().deviceId,
        });
        void navigator.mediaDevices
          .enumerateDevices?.()
          .then(setInputs)
          .catch(() => {});
      }
      setClip(undefined);
      setPhase("preview");
    } catch {
      if (!mounted.current) return;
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
    if (!stream.current || recorder.current) return;
    // Don't record the audio from a recruiter question still playing above the camera.
    video.current
      ?.closest(".iv-portal,.iv-form")
      ?.querySelectorAll("video")
      .forEach((el) => {
        if (el !== video.current) el.pause();
      });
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
        if (blob.size < 1024 || blob.size > maxMiB * 1024 * 1024) {
          setPhase("idle");
          setError(
            ru
              ? `Запишите видео заново. Допустимый размер от 1 КБ до ${maxMiB} МБ.`
              : `Please record again. File size must be between 1 KB and ${maxMiB} MB.`,
          );
          return;
        }
        duration.current = Math.min(
          limit,
          Math.max(1, Math.round((Date.now() - start.current) / 1000)),
        );
        setClip(blob);
        setPhase("review");
      };
      start.current = Date.now();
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
      await save(clip, duration.current);
    } catch (e) {
      if (!mounted.current) return;
      setPhase("review");
      setError(
        staff && e instanceof Error
          ? e.message
          : e === 413
            ? ru
              ? "Видео слишком большое. Запишите более короткий ответ."
              : "The video is too large. Please record a shorter answer."
            : e === 415 || e === 422
              ? ru
                ? "Не удалось прочитать видео. Запишите заново."
                : "Could not read video. Record again."
              : ru
                ? "Ответ не отправлен. Проверьте соединение и повторите."
                : "Upload failed. Check your connection and try again.",
      );
    }
  }
  function cancelSkip() {
    if (skipping !== "confirm") return;
    setSkipping(undefined);
    setError("");
    requestAnimationFrame(() =>
      skipButton.current?.focus({ preventScroll: true }),
    );
  }
  async function skip() {
    if (!onSkip || skipping !== "confirm") return;
    setSkipping("saving");
    setError("");
    try {
      await onSkip();
    } catch {
      if (!mounted.current) return;
      setSkipping("confirm");
      setError(
        ru
          ? "Не удалось пропустить вопрос. Проверьте соединение и повторите."
          : "Could not skip this question. Check your connection and try again.",
      );
    }
  }
  const review = phase === "review" || phase === "upload";
  const remaining = limit - time;
  return (
    <div className="iv-recorder">
      {phase === "idle" && prompt && (
        <div
          onEndedCapture={() => setPrep(60)}
          onPlayCapture={() => setPrep(null)}
        >
          {prompt}
          {prep !== null && (
            <p className="iv-preparation">
              {prep
                ? (ru ? "Подготовка · " : "Preparation · ") +
                  Math.floor(prep / 60) +
                  ":" +
                  String(prep % 60).padStart(2, "0")
                : ru
                  ? "Можно отвечать, когда будете готовы"
                  : "Answer when you’re ready"}
            </p>
          )}
        </div>
      )}
      <video
        className="iv-video iv-camera"
        aria-label={ru ? "Предпросмотр камеры" : "Camera preview"}
        ref={video}
        hidden={review || phase === "idle"}
        muted
        playsInline
        autoPlay
      />
      {review && canPreview && url && (
        <video
          className="iv-video"
          aria-label={ru ? "Просмотр записи" : "Review recording"}
          playsInline
          src={url}
          controls
        />
      )}
      {review && !canPreview && (
        <p role="status">
          {ru
            ? "Ответ записан. Проверьте готовность к отправке."
            : "Recording ready to send."}
        </p>
      )}
      {phase === "idle" && !staff && !onTest && !skipping && (
        <p className="iv-muted">
          {ru
            ? "До отправки ответ можно перезаписать. Если закрыть страницу, черновик не сохранится."
            : "You can retake your answer before submitting. Closing this page discards unsent recordings."}
        </p>
      )}
      {phase === "preview" && (
        <label className="iv-meter">
          {ru ? "Скажите пару слов" : "Test your microphone"}
          <meter ref={meter} min={0} max={100} value={0} />
        </label>
      )}
      {onTest && phase === "preview" && (
        <div className="iv-device-select">
          {(["videoinput", "audioinput"] as const).map((kind) => {
            const options = inputs.filter((d) => d.kind === kind && d.deviceId);
            const title =
              kind === "videoinput"
                ? ru
                  ? "Камера"
                  : "Camera"
                : ru
                  ? "Микрофон"
                  : "Microphone";
            return (
              options.length > 1 && (
                <Select
                  key={kind}
                  aria-label={title}
                  value={selected[kind] || ""}
                  onChange={(e) =>
                    void preview({ ...selected, [kind]: e.target.value })
                  }
                >
                  {options.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || title + " " + (i + 1)}
                    </option>
                  ))}
                </Select>
              )
            );
          })}
        </div>
      )}
      {staff && review && (
        <p className="iv-muted iv-transcription-note">
          {deferred
            ? ru
              ? "Аудио передаётся в Groq для расшифровки и разбора после сохранения интервью."
              : "Saving the interview sends audio to Groq for transcription and analysis."
            : ru
              ? "При выборе записи аудио передаётся в Groq для расшифровки и разбора."
              : "Using the recording sends audio to Groq for transcription and analysis."}
        </p>
      )}
      {skipping && (
        <p id="iv-skip-notice" className="iv-muted" role="status">
          {clip &&
            (ru
              ? "Черновик видео будет удалён. "
              : "Your video draft will be discarded. ")}
          {lastQuestion
            ? ru
              ? "Интервью завершится. Вернуться к вопросу будет нельзя."
              : "This will finish your interview. You can’t return to this question."
            : ru
              ? "Вернуться к пропущенному вопросу будет нельзя."
              : "You can’t return to a skipped question."}
        </p>
      )}
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <div
        className="iv-actions"
        ref={controls}
        onKeyDown={(e) => {
          if (e.key === "Escape") cancelSkip();
        }}
      >
        {skipping ? (
          <>
            <Button
              autoFocus
              disabled={skipping === "saving"}
              onClick={cancelSkip}
            >
              {ru ? "Отмена" : "Cancel"}
            </Button>
            <Button
              variant="primary"
              busy={skipping === "saving"}
              aria-describedby="iv-skip-notice"
              onClick={() => void skip()}
            >
              {ru ? "Пропустить вопрос" : "Skip question"}
            </Button>
          </>
        ) : phase === "idle" || phase === "waiting" ? (
          <Button
            variant="primary"
            busy={phase === "waiting"}
            onClick={() => void preview()}
          >
            <Camera size={17} />
            {devices
              ? ru
                ? "Ответить"
                : "Answer now"
              : ru
                ? "Проверить камеру и микрофон"
                : "Check camera & microphone"}
          </Button>
        ) : phase === "preview" && onTest ? (
          <Button
            variant="primary"
            onClick={() => {
              release();
              onTest(selected);
            }}
          >
            {ru ? "Перейти к вопросам" : "Continue to questions"}
          </Button>
        ) : countdown ? (
          <>
            <strong role="status">
              {ru ? "До записи" : "Recording in"} · {countdown}
            </strong>
            <Button onClick={() => count(0)}>{ru ? "Отмена" : "Cancel"}</Button>
          </>
        ) : phase === "preview" ? (
          <>
            <Button
              variant="primary"
              onClick={() => (staff ? record() : count(3))}
            >
              <Circle size={15} fill="currentColor" />
              {ru ? "Начать запись" : "Start recording"}
            </Button>
            {!onClose && (
              <Button
                onClick={() => {
                  release();
                  setPhase("idle");
                }}
              >
                {ru ? "Отмена" : "Cancel"}
              </Button>
            )}
          </>
        ) : review ? (
          <>
            <Button
              variant="primary"
              busy={phase === "upload"}
              onClick={() => void send()}
            >
              <Send size={16} />
              {staff
                ? ru
                  ? "Использовать запись"
                  : "Use recording"
                : ru
                  ? "Отправить ответ"
                  : "Submit answer"}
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
        {onTest && (phase === "idle" || phase === "waiting") && (
          <Button onClick={() => onTest({})}>
            {ru ? "К вопросам без проверки" : "Continue without testing"}
          </Button>
        )}
        {onSkip && !skipping && (phase === "idle" || phase === "review") && (
          <Button
            ref={skipButton}
            onClick={() => {
              controls.current
                ?.closest(".iv-recorder")
                ?.querySelectorAll("video")
                .forEach((el) => el.pause());
              setError("");
              setSkipping("confirm");
            }}
          >
            {ru ? "Не знаю ответа" : "I don’t know the answer"}
          </Button>
        )}
        {onClose &&
          phase !== "upload" &&
          phase !== "stopping" &&
          phase !== "recording" &&
          !countdown && (
            <Button variant="ghost" onClick={onClose}>
              {ru ? "Закрыть камеру" : "Close camera"}
            </Button>
          )}
      </div>
    </div>
  );
}
