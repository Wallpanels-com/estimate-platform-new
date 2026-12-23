import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Mail, Phone, Send, MapPin } from "lucide-react";
import { Button } from "../components/ui";
import { ResumePreview, guestRequest } from "../components/ResumePreview";
import { ProfileText } from "../components/ProfileText";
import type { Evidence, Review } from "../lib/hrReview";
import "./candidateView.css";

type Shared = {
  name: string;
  vacancy: string;
  filename: string | null;
  text: string;
  expires: string;
  phone?: string;
  email?: string;
  location?: string;
  telegram?: string;
  profile?: Record<string, string>;
  review: Omit<Review["content"], "message_uk"> | null;
};
function Points({ items }: { items: Evidence[] }) {
  return (
    <ul>
      {items.map((p, i) => (
        <li key={i}>
          {p.text}
          {p.answer && (
            <details>
              <summary>Источник</summary>
              <blockquote>{p.answer}</blockquote>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
function Summary({ review }: { review: Shared["review"] }) {
  if (!review) return <p>Разбор ИИ пока не готов</p>;
  return (
    <section>
      <h2>Разбор ИИ</h2>
      <p>{review.summary}</p>
      {!!review.summary_sources?.length && (
        <details>
          <summary>На чём основан разбор</summary>
          {review.summary_sources.map((p, i) => (
            <blockquote key={i}>{p.answer || p.text}</blockquote>
          ))}
        </details>
      )}
      {review.experience && (
        <>
          <h3>Опыт работы</h3>
          <ProfileText value={review.experience} />
        </>
      )}
      {!!review.strengths.length && (
        <>
          <h3>Сильные стороны</h3>
          <Points items={review.strengths} />
        </>
      )}
      {!!review.gaps.length && (
        <>
          <h3>Что уточнить</h3>
          <Points items={review.gaps} />
        </>
      )}
    </section>
  );
}
function Candidate({ card, token }: { card: Shared; token: string }) {
  const profile = card.profile || {};
  const username = card.telegram?.replace(/^@/, "");
  const facts = [
    ["skills", "Навыки и инструменты"],
    ["languages", "Языки"],
    ...(!profile.languages?.match(/англ|english/i)
      ? [["english", "Английский"]]
      : []),
    ["links", "Ссылки и портфолио"],
  ].filter(([k]) => profile[k]);
  return (
    <>
      <article className="cv-report" lang="ru">
        <header>
          <h1>{card.name}</h1>
          <p>{card.vacancy}</p>
          <div className="cv-contacts">
            {card.phone && (
              <a href={"tel:" + card.phone.replace(/[^+0-9]/g, "")}>
                <Phone />
                {card.phone}
              </a>
            )}
            {card.email && (
              <a href={"mailto:" + card.email}>
                <Mail />
                {card.email}
              </a>
            )}
            {username && (
              <a
                href={"https://t.me/" + encodeURIComponent(username)}
                rel="noreferrer"
                target="_blank"
              >
                <Send />@{username}
              </a>
            )}
            {card.location && (
              <span>
                <MapPin />
                {card.location}
              </span>
            )}
          </div>
        </header>
        <Summary review={card.review} />
        {!card.review?.experience && profile.experience && (
          <section>
            <h2>Опыт работы</h2>
            <ProfileText value={profile.experience} />
          </section>
        )}
        {!!facts.length && (
          <section>
            {facts.map(([k, label]) => (
              <div key={k}>
                <h3>{label}</h3>
                <ProfileText value={profile[k]} />
              </div>
            ))}
          </section>
        )}
      </article>
      <section className="cv-document" id="resume">
        <h2>Резюме</h2>
        {card.filename ? (
          <ResumePreview
            id={card.filename}
            guest={token}
            fallback={card.text}
          />
        ) : (
          <div className="cv-report">
            <ProfileText value={card.text} />
          </div>
        )}
      </section>
    </>
  );
}
export default function CandidateView() {
  const key = useLocation().hash.slice(1);
  const valid = /^[0-9a-f]{96}$/.test(key);
  const query = useQuery<Shared>({
    queryKey: ["guest-candidate", key],
    enabled: valid,
    queryFn: async ({ signal }) =>
      (await guestRequest(key, false, signal)).json(),
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
    refetchInterval: (q) =>
      q.state.data && !q.state.error
        ? q.state.data.review
          ? 60000
          : 15000
        : false,
  });
  const card = query.data;
  useEffect(() => {
    document.title = "Резюме и разбор · Estimate";
    document.documentElement.lang = "ru";
  }, []);
  useEffect(() => {
    if (!card) return;
    const timer = window.setTimeout(
      () => void query.refetch(),
      Math.max(1000, Date.parse(card.expires) - Date.now() + 500),
    );
    return () => window.clearTimeout(timer);
  }, [card]);
  const denied = !valid || query.error?.message === "404";
  return (
    <main className="candidate-view" lang="ru">
      {denied ? (
        <section className="cv-report">
          <h1>Ссылка недоступна</h1>
          <p>Попросите рекрутера отправить новую ссылку.</p>
        </section>
      ) : query.isError ? (
        <section className="cv-report">
          <p>Не удалось открыть страницу.</p>
          <Button onClick={() => void query.refetch()}>Повторить</Button>
        </section>
      ) : !card ? (
        <p role="status">Открываем резюме…</p>
      ) : (
        <Candidate key={key} card={card} token={key} />
      )}
    </main>
  );
}
