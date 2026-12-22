import { memo, useState, type ReactNode } from "react";
import { ChevronDown, Video, Clock3, ArrowRight } from "lucide-react";
import { LanguageSwitch, useI18n } from "../lib/i18n";
import { Button, ErrorNotice } from "./ui";
import "@fontsource-variable/onest";
import "@fontsource-variable/manrope";
import "./practice-welcome.css";

// Curved panels share one light source. Only the complete art layer and
// reflected light move, so there is no per-frame React or canvas work.
const Panels = memo(function Panels() {
  return (
    <div className="practice-art" aria-hidden="true">
      <svg
        viewBox="0 0 840 1020"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <linearGradient
            id="panel-surface"
            gradientUnits="userSpaceOnUse"
            x1="230"
            y1="480"
            x2="820"
            y2="810"
          >
            <stop stopColor="#fff4e3" />
            <stop offset=".23" stopColor="#ffd4ad" />
            <stop offset=".39" stopColor="#ea9162" />
            <stop offset=".51" stopColor="#a3412a" />
            <stop offset=".66" stopColor="#48222f" />
            <stop offset=".82" stopColor="#a36974" />
            <stop offset="1" stopColor="#ecc6b9" />
          </linearGradient>
          <linearGradient id="panel-edge" x2="0" y2="1">
            <stop stopColor="#ffead3" />
            <stop offset=".26" stopColor="#fff8ef" stopOpacity=".82" />
            <stop offset=".6" stopColor="#ffa479" stopOpacity=".5" />
            <stop offset=".82" stopColor="#ffe4c7" />
            <stop offset="1" stopColor="#ffd3c7" stopOpacity=".05" />
          </linearGradient>
        </defs>
        {Array.from({ length: 56 }, (_, i) => {
          const x = i * 18;
          const curve = `M ${50 + x * 0.72} 1240 C ${-5 + x * 0.52} ${400 + i * 10} ${640 + x * 0.6} ${800 - i * 9} ${545 + x * 0.73} -200`;
          return (
            <g key={i}>
              {i === 0 && (
                <path
                  d={curve + " H 1550 V 1240 Z"}
                  fill="url(#panel-surface)"
                />
              )}
              <path d={curve} stroke="#58231a" opacity=".16" strokeWidth="6" />
              <path d={curve} stroke="url(#panel-edge)" strokeWidth="2" />
            </g>
          );
        })}
      </svg>
    </div>
  );
});

export default function PracticeWelcome({
  minutes,
  onContinue,
  busy,
  error,
  children,
}: {
  minutes: number;
  onContinue: () => void;
  busy: boolean;
  error: boolean;
  children: ReactNode;
}) {
  const ru = useI18n().language === "ru";
  const [agreed, setAgreed] = useState(false);
  return (
    <main className="practice-welcome">
      <Panels />
      <header>
        <img
          src="/brand/wallpanels-verona-transparent.png"
          width="180"
          alt="WallPanels.com by Verona Home"
        />
        <LanguageSwitch />
      </header>
      <section aria-labelledby="practice-title">
        <h1 id="practice-title">
          {ru ? (
            <>
              Давайте
              <br />
              познакомимся
            </>
          ) : (
            <>
              Let’s get to
              <br />
              know you
            </>
          )}
        </h1>
        <div className="practice-facts">
          <span>
            <Video size={19} />
            {ru ? "1 вопрос" : "1 question"}
          </span>
          <span>
            <Clock3 size={18} />
            {ru ? `До ${minutes} минут` : `Up to ${minutes} minutes`}
          </span>
        </div>
        <p className="practice-copy">
          {ru
            ? "Расскажите о проекте, которым вы гордитесь. Видео можно переснять до отправки."
            : "Tell us about a project you’re proud of. You can watch your answer and record it again before sending it."}
        </p>
        <details>
          <summary>
            {ru ? "Как используются записи" : "How recordings are used"}
            <ChevronDown size={16} />
          </summary>
          {children}
        </details>
        <label>
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
          />
          <span>
            {ru
              ? "Соглашаюсь на запись видео и обработку данных на этих условиях"
              : "I agree to video recording and data processing on these terms"}
          </span>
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
          disabled={!agreed}
          busy={busy}
          onClick={onContinue}
        >
          {ru ? "Продолжить" : "Continue"}
          <ArrowRight size={19} />
        </Button>
      </section>
    </main>
  );
}
