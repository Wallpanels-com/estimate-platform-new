import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Download,
  FileText,
  ScanText,
  BriefcaseBusiness,
  CircleCheck,
  CircleHelp,
} from "lucide-react";
import { API_ORIGIN } from "../lib/api";
import type { Evidence, Review } from "../lib/hrReview";
import { useI18n, LanguageSwitch } from "../lib/i18n";
import { Button } from "../components/ui";
import "./candidateView.css";

type Shared = {
  name: string;
  vacancy: string;
  filename: string | null;
  text: string;
  expires: string;
  review: Omit<Review["content"], "message_uk"> | null;
};

// Send only the URL fragment credential. A guest never uses the employee session.
async function guest(key: string, file = false, signal?: AbortSignal) {
  const response = await fetch(
    API_ORIGIN + "/api/v1/candidate-view" + (file ? "/resume" : ""),
    {
      headers: { "X-Candidate-Link": key },
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
        : AbortSignal.timeout(60000),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
    },
  );
  if (!response.ok) throw new Error(String(response.status));
  return response;
}

function Points({ items, ru }: { items: Evidence[]; ru: boolean }) {
  return (
    <ul>
      {items.map((p, i) => (
        <li key={i}>
          {p.text}
          {p.answer && (
            <details>
              <summary>{ru ? "Источник" : "Source"}</summary>
              {p.question && <small>{p.question}</small>}
              <blockquote>{p.answer}</blockquote>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function CandidateView() {
  const key = useLocation().hash.slice(1);
  const ru = useI18n().language === "ru";
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState(false);
  const valid = /^[0-9a-f]{96}$/.test(key);
  const query = useQuery<Shared>({
    queryKey: ["guest-candidate", key],
    enabled: valid,
    queryFn: async ({ signal }) => (await guest(key, false, signal)).json(),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (q) =>
      q.state.data && !q.state.data.review && !q.state.error ? 10000 : false,
  });
  const card = query.data;
  const review = card?.review;
  useEffect(() => {
    document.title = ru
      ? "Резюме и разбор · Estimate"
      : "CV and review · Estimate";
  }, [ru]);
  useEffect(() => {
    if (!card) return;
    const timer = window.setTimeout(
      () => void query.refetch(),
      Math.max(1000, Date.parse(card.expires) - Date.now() + 500),
    );
    return () => window.clearTimeout(timer);
  }, [card]);
  async function download() {
    if (!card?.filename || downloading) return;
    setDownloading(true);
    setError(false);
    try {
      const file = await (await guest(key, true)).blob();
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = card.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      setError(true);
    } finally {
      setDownloading(false);
    }
  }
  const denied = !valid || query.error?.message === "404";
  return (
    <main className="candidate-view">
      <header>
        <img
          src="/brand/wallpanels-verona-transparent.png"
          alt="WallPanels by Verona Home"
        />
        <LanguageSwitch />
      </header>
      {denied ? (
        <section>
          <h1>{ru ? "Ссылка недоступна" : "Link unavailable"}</h1>
          <p>
            {ru
              ? "Попросите рекрутера отправить новую ссылку."
              : "Ask the recruiter for a new link."}
          </p>
        </section>
      ) : query.isError ? (
        <section>
          <p>
            {ru ? "Не удалось открыть страницу." : "Unable to open this page."}
          </p>
          <Button onClick={() => void query.refetch()}>
            {ru ? "Повторить" : "Retry"}
          </Button>
        </section>
      ) : !card ? (
        <p role="status">{ru ? "Открываем резюме…" : "Opening CV…"}</p>
      ) : (
        <>
          <div className="cv-title">
            <div>
              <h1>{card.name}</h1>
              <p>{card.vacancy}</p>
            </div>
            {card.filename && (
              <Button variant="primary" busy={downloading} onClick={download}>
                <Download size={17} />
                {ru ? "Скачать резюме" : "Download CV"}
              </Button>
            )}
          </div>
          {error && (
            <p role="alert">
              {ru
                ? "Не удалось скачать файл. Проверьте ссылку у рекрутера."
                : "Download failed. Check the link with the recruiter."}
            </p>
          )}
          {review ? (
            <>
              <section>
                <h2>
                  <ScanText />
                  {ru ? "Разбор ИИ" : "AI review"}
                </h2>
                <p>{review.summary}</p>
                {!!review.summary_sources?.length && (
                  <details>
                    <summary>
                      {ru ? "На чём основан разбор" : "Review sources"}
                    </summary>
                    <Points items={review.summary_sources} ru={ru} />
                  </details>
                )}
                {review.experience && (
                  <>
                    <h2>
                      <BriefcaseBusiness />
                      {ru ? "Опыт работы" : "Work experience"}
                    </h2>
                    <p>{review.experience}</p>
                  </>
                )}
              </section>
              <div className="cv-columns">
                {!!review.strengths.length && (
                  <section>
                    <h2>
                      <CircleCheck />
                      {ru ? "Сильные стороны" : "Strengths"}
                    </h2>
                    <Points items={review.strengths} ru={ru} />
                  </section>
                )}
                {!!review.gaps.length && (
                  <section>
                    <h2>
                      <CircleHelp />
                      {ru ? "Что уточнить" : "Open questions"}
                    </h2>
                    <Points items={review.gaps} ru={ru} />
                  </section>
                )}
              </div>
            </>
          ) : (
            <section>
              <h2>
                <ScanText />
                {ru ? "Разбор ИИ" : "AI review"}
              </h2>
              <p>
                {ru
                  ? "Актуальный разбор пока не готов. Он появится здесь после сохранения в Estimate."
                  : "The review will appear here once saved in Estimate."}
              </p>
            </section>
          )}
          {card.text && (
            <section>
              <h2>
                <FileText />
                {ru ? "Резюме" : "CV"}
              </h2>
              <p>{card.text}</p>
            </section>
          )}
        </>
      )}
    </main>
  );
}
