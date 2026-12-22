import { useI18n } from "../lib/i18n";
import Select from "./Select";

const choices = [180, 240, 300, 480];
export const defaultAnswerSeconds = choices[0];

export function answerSeconds(seconds?: number) {
  return seconds && choices.includes(seconds) ? seconds : defaultAnswerSeconds;
}

function label(seconds: number, ru: boolean) {
  const minutes = seconds / 60;
  return ru
    ? minutes + (minutes < 5 ? " минуты" : " минут")
    : minutes + " minutes";
}

export function AnswerDuration({ seconds }: { seconds?: number }) {
  const ru = useI18n().language === "ru";
  return (
    <small className="iv-answer-time">
      {ru ? "На ответ · " : "Answer time · "}
      {label(answerSeconds(seconds), ru)}
    </small>
  );
}

export function AnswerLimit({
  seconds,
  disabled,
  onChange,
  question,
}: {
  seconds?: number;
  disabled: boolean;
  onChange: (seconds: number) => void;
  question?: number;
}) {
  const ru = useI18n().language === "ru";
  const title = ru ? "Время на ответ" : "Answer time";
  return (
    <div className="iv-answer-limit">
      <span>{title}</span>
      <Select
        aria-label={
          question
            ? title + (ru ? ", вопрос " : ", question ") + question
            : title
        }
        value={answerSeconds(seconds)}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        menuWidth={132}
      >
        {choices.map((s) => (
          <option key={s} value={s}>
            {label(s, ru)}
          </option>
        ))}
      </Select>
    </div>
  );
}
