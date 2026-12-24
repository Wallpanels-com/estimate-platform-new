import { Languages, Gauge, BriefcaseBusiness } from "./StudioIcons";
import Select from "./Select";
import { useI18n } from "../lib/i18n";
import type { Candidate } from "../pages/HR";

const names = {
  experience: ["Стаж", "Experience"],
  english: ["Английский", "English"],
  drawings: ["Чтение чертежей", "Drawing literacy"],
  us_market: ["Рынок США", "US market"],
  skills: ["Инструменты", "Tools"],
};
type Key = keyof typeof names;
const keys = Object.keys(names) as Key[];
export type Rubric = Record<Key, number> & {
  years: number;
  level: string;
  roles: string;
  tools: string;
};
export const defaultRubric: Rubric = {
  experience: 25,
  english: 25,
  drawings: 25,
  us_market: 25,
  skills: 0,
  years: 5,
  level: "C1",
  roles: "",
  tools: "",
};
const total = (r: Rubric) => keys.reduce((n, key) => n + r[key], 0);
export function rubricError(r: Rubric, ru: boolean) {
  if (
    total(r) !== 100 ||
    keys.some((k) => !Number.isInteger(r[k]) || r[k] < 0 || r[k] > 100)
  )
    return ru
      ? "Распределите 100 баллов между критериями."
      : "Allocate 100 whole points across criteria.";
  if (!Number.isInteger(r.years) || r.years < 1 || r.years > 40)
    return ru ? "Укажите стаж от 1 до 40 лет." : "Enter 1–40 years.";
  if (r.skills && !r.tools.split(",").some((x) => x.trim()))
    return ru
      ? "Укажите инструменты через запятую."
      : "List tools separated by commas.";
  return "";
}
export function ScoreEditor({
  value: r,
  change,
}: {
  value: Rubric;
  change: (v: Rubric) => void;
}) {
  const ru = useI18n().language === "ru";
  const issue = rubricError(r, ru);
  return (
    <details className="span-all rc-rules">
      <summary>
        {ru ? "Критерии оценки" : "Scoring criteria"}
        <span className={issue ? "rc-invalid" : ""}>{total(r)} / 100</span>
      </summary>
      <div className="rc-rules-body">
        {keys.map((k) => (
          <div className="rc-rule" key={k}>
            <label>
              <span>{names[k][ru ? 0 : 1]}</span>
              <input
                type="number"
                aria-label={
                  names[k][ru ? 0 : 1] + (ru ? " · баллы" : " · points")
                }
                min={0}
                max={100}
                value={r[k] || ""}
                placeholder="0"
                onChange={(e) => change({ ...r, [k]: Number(e.target.value) })}
              />
            </label>
            {k === "experience" && r.experience > 0 && (
              <>
                <label>
                  <span>
                    {ru
                      ? "Полный балл за стаж от (лет)"
                      : "Full points from (years)"}
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={r.years || ""}
                    onChange={(e) =>
                      change({ ...r, years: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="rc-rule-text">
                  {ru
                    ? "Должности через запятую"
                    : "Role keywords, comma separated"}
                  <textarea
                    rows={2}
                    placeholder={ru ? "Все должности" : "All roles"}
                    maxLength={400}
                    value={r.roles}
                    onChange={(e) => change({ ...r, roles: e.target.value })}
                  />
                </label>
              </>
            )}
            {k === "english" && r.english > 0 && (
              <div className="rc-rule-level">
                <span>{ru ? "Полный балл от" : "Full points from"}</span>
                <Select
                  aria-label={ru ? "Уровень английского" : "English level"}
                  value={r.level}
                  onChange={(e) => change({ ...r, level: e.target.value })}
                >
                  {["B1", "B2", "C1"].map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </Select>
              </div>
            )}
            {k === "skills" && r.skills > 0 && (
              <label className="rc-rule-text">
                {ru ? "Инструменты через запятую" : "Tools, comma separated"}
                <input
                  maxLength={300}
                  placeholder="Revit, AutoCAD"
                  value={r.tools}
                  onChange={(e) => change({ ...r, tools: e.target.value })}
                />
              </label>
            )}
          </div>
        ))}
        <p role="status" className={issue ? "rc-invalid" : ""}>
          {issue ||
            (ru
              ? "0 баллов отключает критерий. При сохранении обновятся оценки всей вакансии."
              : "Zero disables a criterion. Saving recalculates this vacancy.")}
        </p>
      </div>
    </details>
  );
}

type Item = Candidate["evidence"][number];
type DisplayFact = Pick<Item, "criterion" | "short" | "months" | "answer">;
const yearPlural = new Intl.PluralRules("ru");
function yearUnit(years: number, ru: boolean) {
  if (!ru) return "yr";
  const form = yearPlural.select(years);
  return form === "one" ? "год" : form === "few" ? "года" : "лет";
}
function fact(e: DisplayFact, ru: boolean) {
  if (!e.short) return "";
  const n = Number(e.short);
  switch (e.criterion) {
    case "experience": {
      const m = e.months ?? 0,
        y = Math.floor(m / 12);
      if (e.short === "under") return ru ? "< 1 года" : "< 1 yr";
      const yr = yearUnit(y, ru);
      if (!m && e.short !== "range") return ru ? "Без стажа" : "No experience";
      if (e.short === "range" || e.short === "minimum") {
        const until =
          e.short === "range" &&
          e.answer
            .replaceAll("_", " ")
            .match(/(?:[-–—]|до|to)\s*(\d{1,2})/i)?.[1];
        if (until) return y + "–" + until + " " + yearUnit(Number(until), ru);
        const months = m % 12;
        return "≥ " + [
          y ? y + " " + yr : "",
          months ? months + (ru ? " мес." : " mo") : "",
        ].filter(Boolean).join(" ");
      }
      return [
        y ? y + " " + yr : "",
        m % 12 ? (m % 12) + (ru ? " мес." : " mo") : "",
      ]
        .filter(Boolean)
        .join(" ");
    }
    case "english":
      if (e.short === "Upper-Intermediate") return "B2";
      if (e.short === "Intermediate") return "B1";
      if (e.short === "Advanced" && ru) return "Продвинутый";
      return e.short;
    case "drawings":
      if (e.short === "practice")
        return ru ? "Работа с чертежами" : "Worked with drawings";
      return ru
        ? ["Чертежи — нет", "Чертежи базово", "Чертежи уверенно"][
            n === 25 ? 2 : n ? 1 : 0
          ]
        : n === 25
          ? "Reads drawings"
          : n
            ? "Basic drawings"
            : "No drawings";
    case "us_market":
      return (
        (ru ? "США " : "US ") +
        (n === 25 ? "3+" : n === 20 ? "1–3" : n === 10 ? "<1" : "0") +
        (ru ? " г." : " yr")
      );
    case "skills":
      return (ru ? "Инструменты " : "Tools ") + e.short;
    default:
      return "";
  }
}
function coverageTitle(c: Candidate, ru: boolean) {
  return c.coverage != null
    ? (ru ? "Данные по критериям " : "Criteria with data ") +
        c.coverage +
        "/" +
        c.evidence.length
    : undefined;
}

function englishColumn(item: DisplayFact) {
  const answer = (item.answer ?? "")
    .replace(/[_\s]+/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .trim();
  // Only a stated CEFR level should replace the candidate's own words.
  if (item.short && /^[ABC][12]\+?$/.test(item.short)) return item.short;
  return answer || item.short || "—";
}

function cardValues(c: Candidate, ru: boolean) {
  const value = (key: "experience" | "english") => {
    const item =
      c.evidence.find((e) => e.criterion === key) ??
      c.unscored?.find((e) => e.criterion === key);
    if (!item) return "—";
    if (key === "english") return englishColumn(item);
    return fact(item, ru) || "—";
  };
  return value;
}
export function ProfileFacts({ candidate: c }: { candidate: Candidate }) {
  const ru = useI18n().language === "ru",
    value = cardValues(c, ru),
    english = value("english");
  return (
    <dl className="studio-facts">
      <div title={coverageTitle(c, ru)}>
        <dt>
          <Gauge size={19} />
          {ru ? "Оценка" : "Score"}
        </dt>
        <dd>
          {c.score ?? "—"}
          {c.score != null && <small> / 100</small>}
        </dd>
      </div>
      <div>
        <dt>
          <BriefcaseBusiness size={19} />
          {ru ? "Опыт" : "Experience"}
        </dt>
        <dd>{value("experience")}</dd>
      </div>
      <div>
        <dt>
          <Languages size={19} />
          {ru ? "Английский" : "English"}
        </dt>
        <dd data-long={english.length > 12}>{english}</dd>
      </div>
    </dl>
  );
}
export function ScoreCells({ candidate: c }: { candidate: Candidate }) {
  const ru = useI18n().language === "ru";
  const value = cardValues(c, ru);
  return (
    <>
      <td className="rc-points" title={coverageTitle(c, ru)}>
        {c.score == null ? (
          "—"
        ) : (
          <>
            <strong>{c.score}</strong>
            <span>/100</span>
          </>
        )}
      </td>
      <td className="rc-english">{value("english")}</td>
      <td className="rc-duration">{value("experience")}</td>
    </>
  );
}
export function ScoreLine({ candidate: c }: { candidate: Candidate }) {
  const ru = useI18n().language === "ru";
  const facts = ["english", "experience", "drawings", "us_market", "skills"]
    .flatMap((k) =>
      c.evidence
        .filter((e) => e.criterion === k && e.points != null)
        .map((e) => {
          const value = fact(e, ru);
          return k === "english" && value
            ? (ru ? "Англ. " : "EN ") + value
            : value;
        }),
    )
    .filter(Boolean)
    .slice(0, 2)
    .join(" · ");
  return (
    <div className="hr-skills rc-score-line">
      <strong title={coverageTitle(c, ru)}>
        {c.score === null
          ? ru
            ? "Нет оценки"
            : "Not scored"
          : c.score + "/100"}
      </strong>
      {facts && <span>{facts}</span>}
    </div>
  );
}
export function ScoreDetail({ candidate: c }: { candidate: Candidate }) {
  const ru = useI18n().language === "ru";
  if (!c.evidence.length) return null;
  return (
    <details className="rc-score-detail">
      <summary>
        {ru ? "Оценка" : "Score"} {c.score === null ? "—" : c.score + "/100"}
        <span>
          {ru ? "Данные по критериям " : "Criteria with data "}
          {c.coverage ?? c.evidence.length}/{c.evidence.length}
        </span>
      </summary>
      {c.evidence.map((e) => (
        <div key={e.criterion}>
          <span>{names[e.criterion as Key]?.[ru ? 0 : 1] || e.criterion}</span>
          <span>
            {e.points === null
              ? ru
                ? "Нет данных"
                : "Unknown"
              : [
                  fact(e, ru) || e.answer,
                  e.origin === "text"
                    ? ru
                      ? "Исходный текст"
                      : "Original text"
                    : e.origin === "cv"
                      ? ru
                        ? "Резюме"
                        : "CV"
                      : e.origin === "both"
                        ? ru
                          ? "Анкета и резюме"
                          : "Form and CV"
                        : ru
                          ? "Анкета"
                          : "Form",
                ].join(" · ")}
          </span>
          <b>
            {e.points ?? "—"}/{e.maximum}
          </b>
        </div>
      ))}
    </details>
  );
}
