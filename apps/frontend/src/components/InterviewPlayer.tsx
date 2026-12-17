import { useEffect, useRef, useState } from "react";
import { PlayCircle } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ORIGIN, TOKEN_KEY, request, post } from "../lib/api";
import { tokenStorage } from "../lib/portal";
import { useI18n } from "../lib/i18n";
import { Button, ErrorNotice, Loading } from "./ui";
import "./interview.css";

type Playback = {
  questions: string[];
  answered: number;
  path: string;
  link?: string;
  clips?: (string | null)[];
};

export function InterviewPlayer({
  questions,
  answered,
  path,
  link,
  clips,
}: Playback) {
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
            <Recording
              key={path + i}
              path={path + "/" + i}
              link={link}
              clip={clips?.[i] ?? undefined}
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
}: {
  path: string;
  link?: string;
  clip?: string;
}) {
  const cache = useQueryClient();
  const marked = useRef(false);
  async function markReviewed() {
    if (!clip || link || !path.startsWith("/hr/candidates/") || marked.current)
      return;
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
    <>
      <video
        ref={player}
        onLoadedMetadata={(e) => {
          const video = e.currentTarget;
          if (video.closest(".iv-takes"))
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
          clip={clip}
          position={position}
          seek={(time) => {
            if (!player.current) return;
            player.current.currentTime = time;
            void player.current.play().catch(() => setFailed(true));
          }}
        />
      )}
    </>
  ) : (
    <Loading />
  );
}

export const libraryPath = "/hr/video-interviews";
export type VideoPrompt = {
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
export function useLibrary(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["video-library"],
    queryFn: () => request<InterviewTemplate[]>(libraryPath),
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
export function LibraryPreview({ value }: { value: InterviewTemplate }) {
  const ru = useI18n().language === "ru";
  const [selected, show] = useState(-1);
  return (
    <div className="iv-preview">
      <h3>{value.title}</h3>
      {value.description && <p>{value.description}</p>}
      {value.instructions && (
        <p className="iv-instructions">{value.instructions}</p>
      )}
      {value.prompts.map(({ text, clip, seconds }, i) => (
        <div key={i} className="iv-prompt">
          <div className="iv-line">
            <span className="iv-number">{i + 1}</span>
            <strong>{text}</strong>
            {clip && (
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
          {clip && selected === i && (
            <Recording
              path={libraryPath + "/questions/" + clip}
              clip={value.draft ? undefined : clip}
            />
          )}
        </div>
      ))}
    </div>
  );
}

type AnalysisData = {
  state: string;
  transcript?: {
    language: string;
    segments: { start: number; text: string }[];
  };
  summary?: { points: { ru: string; en: string; quote: string }[] };
};
function Analysis({
  clip,
  position,
  seek,
}: {
  clip: string;
  position: number;
  seek: (value: number) => void;
}) {
  const ru = useI18n().language === "ru";
  const url = libraryPath + "/clips/" + clip;
  const query = useQuery({
    queryKey: ["iv-analysis", clip],
    queryFn: () => request<AnalysisData>(url),
    retry: false,
    gcTime: 0,
    refetchInterval: (q) =>
      ["queued", "processing"].includes(q.state.data?.state || "")
        ? 15000
        : false,
  });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const data = query.data;
  const current = data?.transcript?.segments.reduce(
    (at, segment, i) => (segment.start <= position ? i : at),
    -1,
  );
  if (!data)
    return query.isError ? (
      <ErrorNotice retry={() => void query.refetch()}>
        {ru ? "Не удалось получить разбор" : "Could not load analysis"}
      </ErrorNotice>
    ) : (
      <Loading />
    );
  return (
    <div className="iv-analysis">
      {data.summary && (
        <div>
          <h4>{ru ? "Кратко об ответе" : "Answer summary"}</h4>
          {!data.summary.points.length && (
            <p>
              {ru
                ? "Недостаточно подтверждённых фактов."
                : "Not enough verified details."}
            </p>
          )}
          {data.summary.points.map((pt, i) => (
            <div key={i}>
              <p>{ru ? pt.ru : pt.en}</p>
              <blockquote>{pt.quote}</blockquote>
            </div>
          ))}
        </div>
      )}
      {data.transcript && (
        <details open>
          <summary>
            {ru ? "Расшифровка" : "Transcript"} · {data.transcript.language}
          </summary>
          {data.transcript.segments.map((part, i) => (
            <button
              type="button"
              key={i}
              aria-current={current === i ? "time" : undefined}
              onClick={() => seek(part.start)}
            >
              <time>{duration(part.start)}</time>
              <span>{part.text}</span>
            </button>
          ))}
        </details>
      )}
      {data.state === "failed" ? (
        <div className="iv-actions">
          <span>
            {ru
              ? "Разбор недоступен. Запись сохранена."
              : "Analysis unavailable. Video saved."}
          </span>
          <Button
            busy={busy}
            onClick={async () => {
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
            }}
          >
            {ru ? "Повторить" : "Retry"}
          </Button>
          {failed && (
            <ErrorNotice>
              {ru ? "Проверьте подключение" : "Check your connection"}
            </ErrorNotice>
          )}
        </div>
      ) : (
        data.state !== "ready" && (
          <p className="iv-muted">
            {data.state === "disabled"
              ? ru
                ? "ИИ не подключён"
                : "AI disconnected"
              : ru
                ? "Подготовка расшифровки и разбора…"
                : "Preparing transcript and analysis…"}
          </p>
        )
      )}
    </div>
  );
}
