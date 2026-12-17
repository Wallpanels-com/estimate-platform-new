import { useEffect, useState, useRef } from "react";
import { AudioLines, ChevronDown } from "lucide-react";
import { ApiError, authorizedBlob, request } from "../../lib/api";
import { recognize } from "./speech";
import { duration, type Text } from "./model";

type Result = {
  segments: { text: string; start_ms: number | null; channel: string | null }[];
  summary: string;
  truncated?: boolean;
};
type Phase =
  "loading" | "missing" | "model" | "speech" | "audio" | "failed" | "ready";
let running: AbortController | undefined;

function voicemailGreeting(segments: Result["segments"]) {
  const opening = segments
    .slice(0, 10)
    .filter(({ start_ms }) => start_ms == null || start_ms < 18000)
    .map(({ text }) => text)
    .join(" ")
    .replace(/\s+/g, " ");
  return /\b(?:not available to take your call|please leave (?:a |the |your )?(?:voice ?)?message|after the (?:tone|beep)|forwarded to (?:an? )?(?:automated )?voice ?mail)\b|оставьте (?:голосовое )?сообщение после|после звукового сигнала/i.test(
    opening,
  );
}

export function CallReview({
  cid,
  id,
  query,
  onHighlight,
  s,
}: {
  cid: string;
  id: string;
  query: string;
  onHighlight?: (text: string) => void;
  s: Text;
}) {
  const [shown, setShown] = useState(false);
  const [saved, setSaved] = useState<Result>();
  return (
    <div className="cr-review">
      <button aria-expanded={shown} onClick={() => setShown(!shown)}>
        <AudioLines size={16} />
        {s("Запись и расшифровка", "Recording and transcript")}
        <ChevronDown size={14} />
      </button>
      {shown && (
        <Playback {...{ cid, id, query, s, onHighlight, saved, setSaved }} />
      )}
    </div>
  );
}

function Playback({
  saved,
  setSaved,
  cid,
  id,
  query,
  onHighlight,
  s,
}: {
  cid: string;
  id: string;
  query: string;
  onHighlight?: (text: string) => void;
  saved?: Result;
  setSaved: (result: Result) => void;
  s: Text;
}) {
  const args = new URLSearchParams(query);
  args.delete("bucket");
  args.set("message_id", id);
  args.set("contact_id", cid);
  const suffix = args.toString();
  const [phase, setPhase] = useState<Phase>("loading");
  const [result, setResult] = useState<Result | undefined>(saved);
  const [audioStatus, setAudioStatus] = useState(0);
  const [reason, setReason] = useState("");
  const [local, setLocal] = useState(!!saved);
  const [url, setUrl] = useState("");
  const sound = useRef<Blob>();
  const audio = useRef<HTMLAudioElement>(null);
  const ongoing = useRef<AbortController>();
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    ongoing.current = controller;
    if (saved) {
      setPhase("ready");
      return () => {
        alive.current = false;
        ongoing.current?.abort();
      };
    }
    request<Result & { status: string }>(
      "/crm-reports/transcript?" + suffix,
      { signal: controller.signal, cache: "no-store" },
      90000,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        if (data.status === "available" && data.segments?.length) {
          setResult(data);
          setPhase("ready");
        } else {
          setReason(data.status);
          setPhase("missing");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPhase("missing");
          setReason("error");
        }
      });
    return () => {
      alive.current = false;
      controller.abort();
      ongoing.current?.abort();
    };
  }, [suffix]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  const busy = ["loading", "audio", "speech", "model"].includes(phase);
  async function load(transcribe: boolean) {
    if (busy) return;
    const ctrl = new AbortController();
    ongoing.current = ctrl;
    if (transcribe) {
      running?.abort();
      running = ctrl;
    }
    try {
      if (!sound.current) {
        setPhase("audio");
        const blob = await authorizedBlob("/crm-reports/recording?" + suffix, {
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(90000)]),
          cache: "no-store",
        });
        ctrl.signal.throwIfAborted();
        if (!blob.size || !blob.type.startsWith("audio/")) throw Error();
        sound.current = blob;
        setUrl(URL.createObjectURL(blob));
      }
      if (transcribe) {
        const data = await recognize(sound.current, ctrl.signal, setPhase);
        ctrl.signal.throwIfAborted();
        if (!data.segments.length) throw Error();
        setResult(data);
        setLocal(true);
        setSaved(data);
        onHighlight?.(data.summary || data.segments[0].text);
      }
      setPhase("ready");
    } catch (error) {
      if (alive.current && ctrl === ongoing.current) {
        setAudioStatus(error instanceof ApiError ? error.status : 0);
        setPhase(ctrl.signal.aborted ? "missing" : "failed");
      }
    } finally {
      if (running === ctrl) running = undefined;
    }
  }
  const messages: Record<Phase, string> = {
    loading: s("Ищем расшифровку…", "Checking for a transcript…"),
    audio: s("Загружаем запись…", "Loading recording…"),
    missing:
      reason === "denied"
        ? s(
            "CRM закрыла доступ к тексту звонка.",
            "CRM denied transcript access.",
          )
        : reason === "limited"
          ? s("CRM временно ограничила запросы.", "CRM rate limit reached.")
          : reason === "error"
            ? s(
                "Не удалось проверить расшифровку.",
                "Could not check the transcript.",
              )
            : s(
                "В CRM нет готовой расшифровки.",
                "No transcript was returned by CRM.",
              ),
    model: s(
      "Загрузка модели в браузер…",
      "Loading the model in this browser…",
    ),
    speech: s(
      "Распознаём речь на этом устройстве…",
      "Transcribing on this device…",
    ),
    failed:
      audioStatus === 404
        ? s(
            "CRM не вернула запись. Обновите переписку и проверьте ещё раз.",
            "CRM returned no recording. Refresh the chat and try again.",
          )
        : audioStatus === 403
          ? s("Нет доступа к записи.", "Recording access denied.")
          : audioStatus === 413
            ? s(
                "Запись больше 25 МБ. Откройте её в CRM.",
                "Recording exceeds 25 MB. Open it in CRM.",
              )
            : audioStatus === 429
              ? s(
                  "CRM ограничила запросы. Повторите позже.",
                  "CRM rate limit reached. Try later.",
                )
              : url
                ? s(
                    "Речь распознать не удалось. Проверьте запись.",
                    "Could not transcribe. Check the recording.",
                  )
                : s(
                    "Запись недоступна. Попробуйте позже.",
                    "Recording unavailable. Try again later.",
                  ),
    ready: "",
  };
  return (
    <div className="cr-call-body">
      {url && <audio controls ref={audio} src={url} preload="metadata" />}
      {messages[phase] && <p role="status">{messages[phase]}</p>}
      {busy && phase !== "loading" && (
        <button className="cr-btn" onClick={() => ongoing.current?.abort()}>
          {s("Отменить", "Cancel")}
        </button>
      )}
      {!busy && (
        <div className="cr-call-actions">
          {!url && (
            <button className="cr-btn" onClick={() => load(false)}>
              {s("Загрузить запись", "Load audio")}
            </button>
          )}
          {!result && (
            <button className="cr-btn cr-primary" onClick={() => load(true)}>
              {s("Расшифровать в браузере", "Transcribe in browser")}
            </button>
          )}
        </div>
      )}
      {!result && !busy && (
        <p>
          {s(
            "Распознавание на английском. При первом запуске браузер скачает модель Whisper. Аудио остаётся на устройстве.",
            "English speech recognition. Your browser downloads Whisper on first use. Audio stays on this device.",
          )}
        </p>
      )}
      {result && (
        <>
          {voicemailGreeting(result.segments) && (
            <div className="cr-highlights" role="status">
              <strong>
                {s("Возможно, ответила голосовая почта", "Possible voicemail")}
              </strong>
              <p>
                {s(
                  "В начале записи слышно типичное приветствие. Проверьте по аудио, состоялся ли разговор.",
                  "The transcript starts with a typical greeting. Check the audio to see if the customer answered.",
                )}
              </p>
            </div>
          )}
          {result.summary && (
            <div className="cr-highlights">
              <strong>{s("Ключевые фразы", "Call highlights")}</strong>
              <p>{result.summary}</p>
            </div>
          )}
          <details open={!result.summary}>
            <summary>{s("Текст звонка", "Transcript")}</summary>
            {local && (
              <p>
                {s(
                  "Автораспознавание может ошибаться. Сверьте важные детали с записью.",
                  "Automatic transcription may contain errors. Check key details against the recording.",
                )}
              </p>
            )}
            {result.segments.map(({ start_ms, text, channel }, i) => (
              <p key={i}>
                {start_ms !== null && (
                  <button
                    disabled={!url}
                    onClick={() => {
                      if (audio.current)
                        audio.current.currentTime = start_ms / 1000;
                    }}
                  >
                    {duration(Math.floor(start_ms / 1000))}
                  </button>
                )}{" "}
                {channel && (
                  <b>
                    {s("Канал", "Channel")} {channel}{" "}
                  </b>
                )}
                {text}
              </p>
            ))}
            {result.truncated && (
              <p>{s("Показана часть расшифровки.", "Partial transcript.")}</p>
            )}
          </details>
        </>
      )}
    </div>
  );
}
