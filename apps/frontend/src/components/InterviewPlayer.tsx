import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  PlayCircle,
  FileText,
  ListChecks,
  RefreshCw,
  AudioLines,
  Pencil,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { canAccess } from "../lib/access";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ORIGIN, TOKEN_KEY, request, post } from "../lib/api";
import { tokenStorage } from "../lib/portal";
import { useI18n } from "../lib/i18n";
import { Button, ErrorNotice, Loading } from "./ui";
import { AnswerDuration } from "./InterviewTime";
import Select from "./Select";
import "./interview.css";

const rates = [0.75, 1, 1.25, 1.5, 1.75, 2];
const speedKey = "estimate.interview.playbackRate";

function savedSpeed() {
  try {
    const value = Number(localStorage.getItem(speedKey));
    return rates.includes(value) ? value : 1;
  } catch {
    return 1;
  }
}

type Playback = {
  questions: string[];
  answered: number;
  path: string;
  link?: string;
  clips?: (string | null)[];
  skipped?: number[];
  answerSeconds?: number[];
};

export function InterviewPlayer({
  questions,
  answered,
  path,
  link,
  clips,
  skipped = [],
  answerSeconds,
}: Playback) {
  const { language } = useI18n();
  const ru = language === "ru";
  const [active, setActive] = useState<number | null>(null);
  const canSetSpeed = canAccess(useAuth().user, "hr_preview_recruitment");
  const [speed, setSpeed] = useState(savedSpeed);
  function changeSpeed(value: number) {
    if (!rates.includes(value)) return;
    setSpeed(value);
    try {
      localStorage.setItem(speedKey, String(value));
    } catch {
      // Private browsers may still keep the selection for this interview.
    }
  }
  return (
    <div className="iv-answers">
      {questions.map((question, i) => (
        <div className="iv-answer" key={i}>
          <div className="iv-line">
            <span className="iv-number">{i + 1}</span>
            <strong>
              {question}
              {answerSeconds && <AnswerDuration seconds={answerSeconds[i]} />}
            </strong>
            {canSetSpeed && active === i && !skipped.includes(i) && (
              <div className="iv-speed">
                <Select
                  aria-label={
                    ru ? "Скорость воспроизведения" : "Playback speed"
                  }
                  value={String(speed)}
                  onChange={(event) => changeSpeed(Number(event.target.value))}
                >
                  {rates.map((rate) => (
                    <option key={rate} value={String(rate)}>
                      {rate}×
                    </option>
                  ))}
                </Select>
              </div>
            )}
            {skipped.includes(i) ? (
              <span className="iv-skipped">{ru ? "Пропущено" : "Skipped"}</span>
            ) : i < answered ? (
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
          {active === i && !skipped.includes(i) && i < answered && (
            <Recording
              key={path + i}
              path={path + "/" + i}
              link={link}
              clip={clips?.[i] ?? undefined}
              speed={canSetSpeed ? speed : undefined}
            />
          )}
        </div>
      ))}
    </div>
  );
}

export function Recording({
  path,
  link,
  clip,
  useText,
  onEditing,
  speed,
}: {
  speed?: number;
  onEditing?: (editing: boolean) => void;
  useText?: (value: string) => void;
  path: string;
  link?: string;
  clip?: string;
}) {
  const cache = useQueryClient();
  const marked = useRef(false);
  async function markReviewed() {
    if (link || !path.startsWith("/hr/candidates/") || marked.current) return;
    marked.current = true;
    try {
      await post(path.slice(0, path.lastIndexOf("/")) + "/reviewed", {});
      for (const key of ["interview-badge", "video-sessions"])
        void cache.invalidateQueries({ queryKey: [key] });
    } catch {
      marked.current = false;
    }
  }
  const player = useRef<HTMLVideoElement>(null);
  const [position, setPosition] = useState(-1);
  const { language } = useI18n();
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [retry, tryAgain] = useState(0);
  useEffect(() => {
    if (player.current && speed !== undefined)
      player.current.playbackRate = speed;
  }, [speed, url]);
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
        if (!abort.signal.aborted) {
          setFailed(true);
          if (clip && !link)
            void cache.invalidateQueries({ queryKey: ["video-library"] });
        }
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
    <div className={clip && !link ? "iv-review" : "iv-playback"}>
      <video
        ref={player}
        onLoadedMetadata={(e) => {
          const video = e.currentTarget;
          if (speed !== undefined) video.playbackRate = speed;
          if (video.closest(".iv-takes,.iv-dialog,.iv-answer"))
            video.scrollIntoView({ block: "nearest", behavior: "instant" });
        }}
        className="iv-video"
        src={url}
        controls
        playsInline
        preload="metadata"
        onPlaying={() => void markReviewed()}
        onTimeUpdate={(e) => {
          if (clip && !link) setPosition(e.currentTarget.currentTime);
        }}
        onError={() => setFailed(true)}
      />
      {clip && !link && (
        <Analysis
          useText={useText}
          onEditing={onEditing}
          clip={clip}
          position={position}
          seek={(time) => {
            if (!player.current) return;
            player.current.currentTime = time;
            void player.current.play().catch(() => {});
          }}
        />
      )}
    </div>
  ) : (
    <Loading layout="video" />
  );
}

export const libraryPath = "/hr/video-interviews";
export type VideoPrompt = {
  answer_seconds?: number;
  practice?: boolean;
  kind?: "question" | "welcome";
  name?: string;
  text: string;
  clip?: string | null;
  seconds: number;
};
export type InterviewTemplate = {
  draft?: boolean;
  id: string;
  vacancy_id: string;
  revision: number;
  title: string;
  description: string;
  instructions: string;
  preview: boolean;
  active: boolean;
  prompts: VideoPrompt[];
  sent: number;
  completed: number;
  created_at: string;
};
export function useLibrary(enabled = true, watching = false) {
  const { user } = useAuth();
  const cache = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("interview-updates");
    channel.onmessage = () => {
      for (const key of [
        "video-library",
        "hr-interview",
        "video-sessions",
        "interview-badge",
      ])
        void cache.invalidateQueries({ queryKey: [key] });
    };
    return () => channel.close();
  }, [enabled, cache]);
  return useQuery({
    enabled,
    queryKey: ["video-library", user?.id],
    queryFn: ({ signal }) =>
      request<InterviewTemplate[]>(libraryPath, { signal, cache: "no-store" }),
    refetchInterval: watching ? 4000 : 15000,
    refetchOnWindowFocus: "always",
    gcTime: 0,
    staleTime: 10_000,
  });
}
export function duration(value: number) {
  return (
    Math.floor(value / 60) +
    ":" +
    String(Math.floor(value % 60)).padStart(2, "0")
  );
}
export function LibraryPreview({
  value,
  hideTitle = false,
  autoOpen = false,
}: {
  value: InterviewTemplate;
  hideTitle?: boolean;
  autoOpen?: boolean;
}) {
  const ru = useI18n().language === "ru";
  const [selected, show] = useState(
    autoOpen ? value.prompts.findIndex((p) => !!p.clip || !!p.practice) : -1,
  );
  return (
    <div className="iv-preview">
      {!autoOpen && !hideTitle && <h3>{value.title}</h3>}
      {value.prompts.map(({ text, clip, seconds, kind, name, practice }, i) => (
        <div key={i} className="iv-prompt">
          <div className="iv-line">
            <span className="iv-number">{i + 1}</span>
            <strong>
              {name ||
                (kind === "welcome" ? (ru ? "Приветствие" : "Welcome") : "")}
              {name || kind === "welcome"
                ? text && <small className="iv-script">{text}</small>
                : text || (ru ? "Видеовопрос" : "Video question")}
              {kind !== "welcome" && (
                <AnswerDuration seconds={value.prompts[i].answer_seconds} />
              )}
            </strong>
            {(clip || practice) && (
              <Button
                aria-expanded={selected === i}
                onClick={() => show(selected === i ? -1 : i)}
              >
                <PlayCircle size={16} />
                {selected === i
                  ? ru
                    ? "Свернуть"
                    : "Close"
                  : duration(seconds)}
              </Button>
            )}
          </div>
          {(clip || practice) && selected === i && (
            <Recording
              path={
                practice
                  ? libraryPath + "/practice/question"
                  : libraryPath + "/questions/" + clip
              }
              key={clip}
              clip={clip ?? undefined}
            />
          )}
        </div>
      ))}
    </div>
  );
}

type AnalysisData = {
  state: string;
  reason?: string;
  transcript?: {
    revision?: number;
    language: string;
    segments: { start: number; end?: number; text: string }[];
  };
  summary?: {
    points: { ru: string; en: string; quote: string; start?: number }[];
  };
};
function Analysis({
  clip,
  position,
  seek,
  useText,
  onEditing,
}: {
  onEditing?: (editing: boolean) => void;
  useText?: (value: string) => void;
  clip: string;
  position: number;
  seek: (value: number) => void;
}) {
  const ru = useI18n().language === "ru";
  const url = libraryPath + "/clips/" + clip;
  const query = useQuery({
    queryKey: ["iv-analysis", clip],
    queryFn: ({ signal }) =>
      request<AnalysisData>(url, { signal, cache: "no-store" }),
    retry: false,
    gcTime: 0,
    refetchInterval: (q) =>
      ["queued", "processing"].includes(q.state.data?.state || "")
        ? q.state.data?.reason
          ? 15000
          : 3000
        : false,
  });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [correction, edit] = useState<{ revision: number; lines: string[] }>();
  const editing = !!correction;
  useLayoutEffect(() => {
    onEditing?.(editing);
    return () => onEditing?.(false);
  }, [editing, onEditing]);
  const [problem, setProblem] = useState("");
  async function apply() {
    if (!correction || busy) return;
    setBusy(true);
    try {
      await post(url + "/transcript", correction);
      await query.refetch();
      edit(undefined);
    } catch {
      setProblem(
        ru
          ? "Не удалось сохранить. Проверьте соединение и актуальность записи."
          : "Could not save. Check the connection and recording version.",
      );
    } finally {
      setBusy(false);
    }
  }
  const data = query.data;
  const [summary, select] = useState(false);
  const segments = data?.transcript?.segments || [];
  const points = data?.summary?.points || [];
  const current = segments.reduce(
    (at, part, i) =>
      part.start <= position && (part.end == null || position < part.end)
        ? i
        : at,
    -1,
  );
  const bilingual = (russian: string, english: string) =>
    ru ? russian : english;
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const parent = list.current;
    const active = parent?.querySelector<HTMLElement>("[aria-current=time]");
    if (!parent || !active || !follow.current) return;
    if (
      active.offsetTop < parent.scrollTop ||
      active.offsetTop + active.offsetHeight >
        parent.scrollTop + parent.clientHeight
    )
      parent.scrollTop = Math.max(0, active.offsetTop - 24);
  }, [current, summary]);
  if (!data)
    return query.isError ? (
      <ErrorNotice retry={() => void query.refetch()}>
        {bilingual("Не удалось получить разбор", "Could not load analysis")}
      </ErrorNotice>
    ) : (
      <Loading layout="excerpt" />
    );
  const reasons: Record<string, string> = {
    no_audio: bilingual(
      "В записи нет звука. Проверьте микрофон и перезапишите видео.",
      "No audio. Check the microphone and record again.",
    ),
    no_speech: bilingual(
      "Речь не распознана. Проверьте запись и громкость микрофона.",
      "No speech detected. Check the recording and microphone volume.",
    ),
    network: bilingual(
      "Не удалось связаться с сервисом распознавания.",
      "The speech service did not respond.",
    ),
    rate_limit: bilingual(
      "Достигнут лимит сервиса. Повторите позже.",
      "Service rate limit reached. Try again later.",
    ),
    disabled: bilingual(
      "Распознавание отключено администратором.",
      "Transcription is disabled.",
    ),
    summary: bilingual(
      "Текст готов. Разбор не удалось завершить.",
      "Transcript ready. Summary could not be completed.",
    ),
  };
  const pending = ["queued", "processing"].includes(data.state);
  const retry =
    data.state === "failed" ||
    data.state === "draft" ||
    (!!segments.length && !data.summary && !pending);
  async function run() {
    setBusy(true);
    setFailed(false);
    try {
      await post(url + "/retry", {});
      await query.refetch();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="iv-analysis">
      <div className="iv-analysis-tabs">
        <button
          type="button"
          aria-pressed={!summary}
          onClick={() => select(false)}
        >
          <FileText size={16} />
          {bilingual("Расшифровка", "Transcript")}
        </button>
        <button
          type="button"
          disabled={editing}
          aria-pressed={summary}
          onClick={() => select(true)}
        >
          <ListChecks size={17} />
          {bilingual("Разбор", "Summary")}
        </button>
      </div>
      {!summary &&
        useText &&
        !!segments.length &&
        (correction ? (
          <div className="iv-correct" onChange={(e) => e.stopPropagation()}>
            {correction.lines.map((line, i) => (
              <label key={i}>
                <button type="button" onClick={() => seek(segments[i].start)}>
                  {duration(segments[i].start)}
                </button>
                <textarea
                  aria-label={bilingual("Фраза ", "Phrase ") + (i + 1)}
                  value={line}
                  rows={2}
                  maxLength={1000}
                  disabled={busy}
                  onChange={(e) =>
                    edit({
                      ...correction,
                      lines: correction.lines.map((v, j) =>
                        i === j ? e.target.value : v,
                      ),
                    })
                  }
                />
              </label>
            ))}
            <div className="iv-actions">
              <Button
                variant="primary"
                busy={busy}
                disabled={correction.lines.some((v) => !v.trim())}
                onClick={() => void apply()}
              >
                {bilingual("Сохранить текст", "Save transcript")}
              </Button>
              <Button disabled={busy} onClick={() => edit(undefined)}>
                {bilingual("Отмена", "Cancel")}
              </Button>
            </div>
            {problem && <p role="alert">{problem}</p>}
          </div>
        ) : (
          <div className="iv-actions iv-transcript-tools">
            <Button
              onClick={() => {
                setProblem("");
                edit({
                  revision: data.transcript?.revision || 0,
                  lines: segments.map((v) => v.text),
                });
              }}
            >
              <Pencil size={14} />
              {bilingual("Исправить текст", "Edit transcript")}
            </Button>
            <Button
              disabled={segments.map((v) => v.text).join(" ").length > 5000}
              onClick={() => useText(segments.map((v) => v.text).join(" "))}
            >
              {bilingual("Вставить в блок", "Use in block")}
            </Button>
          </div>
        ))}
      {(summary || !correction) &&
        (summary ? points.length : segments.length) > 0 && (
          <div
            className="iv-cues"
            ref={list}
            onWheel={() => (follow.current = false)}
            onTouchMove={() => (follow.current = false)}
          >
            {summary
              ? points.map((p, i) => (
                  <div key={i} className="iv-point">
                    <strong>{ru ? p.ru : p.en}</strong>
                    {p.start != null ? (
                      <button type="button" onClick={() => seek(p.start!)}>
                        <time>{duration(p.start)}</time>
                        <span>{p.quote}</span>
                      </button>
                    ) : (
                      <blockquote>{p.quote}</blockquote>
                    )}
                  </div>
                ))
              : segments.map((part, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      follow.current = true;
                      seek(part.start);
                    }}
                    aria-current={current === i ? "time" : undefined}
                  >
                    <time>{duration(part.start)}</time>
                    <span>{part.text}</span>
                  </button>
                ))}
          </div>
        )}
      {pending && (
        <p role="status" className="iv-processing">
          <AudioLines size={22} />
          {data.state === "queued" && data.reason
            ? data.reason === "rate_limit"
              ? bilingual(
                  "Сервис временно ограничил запросы. Повторим автоматически.",
                  "Service rate limit reached. Retrying automatically.",
                )
              : bilingual(
                  "Сервис временно недоступен. Повторим автоматически.",
                  "Service unavailable. Retrying automatically.",
                )
            : segments.length
              ? bilingual("Готовим разбор…", "Preparing summary…")
              : bilingual("Распознаём речь…", "Transcribing audio…")}
        </p>
      )}
      {data.state === "disabled" && <p role="status">{reasons.disabled}</p>}
      {data.state === "ready" &&
        (summary ? !!data.summary && !points.length : !segments.length) && (
          <p>
            {summary
              ? bilingual(
                  "Недостаточно информации для разбора.",
                  "Not enough information to summarize.",
                )
              : reasons.no_speech}
          </p>
        )}
      {retry && data.state !== "disabled" && (
        <div className="iv-retry">
          <p>
            {data.state === "draft"
              ? bilingual(
                  "Для расшифровки аудио будет передано в Groq.",
                  "Audio will be sent to Groq for transcription.",
                )
              : reasons[data.reason || ""] ||
                (segments.length
                  ? reasons.summary
                  : bilingual(
                      "Запись сохранена. Распознавание недоступно.",
                      "Video saved. Transcription unavailable.",
                    ))}
          </p>
          <Button busy={busy} onClick={() => void run()}>
            <RefreshCw size={15} />
            {data.state === "draft"
              ? bilingual("Расшифровать", "Transcribe")
              : segments.length
                ? bilingual("Получить разбор", "Get summary")
                : bilingual("Повторить", "Retry")}
          </Button>
          {failed && (
            <ErrorNotice>
              {bilingual(
                "Не удалось начать обработку. Повторите позже.",
                "Could not start processing. Try again later.",
              )}
            </ErrorNotice>
          )}
        </div>
      )}
    </section>
  );
}
