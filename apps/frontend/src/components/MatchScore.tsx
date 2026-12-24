import { useState, useRef, useEffect } from "react";
import { Pencil, Check, RotateCcw } from "./StudioIcons";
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
        return (
          "≥ " +
          [y ? y + " " + yr : "", months ? months + (ru ? " мес." : " mo") : ""]
            .filter(Boolean)
            .join(" ")
        );
      }
      return [
        y ? y + " " + yr : "",
        m % 12 ? (m % 12) + (ru ? " мес." : " mo") : "",
      ]
        .filter(Boolean)
        .join(" ");
    }
    case "english":
      if (e.short === "none" || e.short === "Не владеет")
        return ru ? "Не владеет" : "None";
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
type Correction = string | number | string[] | null;
export type ScoreChanges = Partial<Record<Key, Correction>>;
const levels = ["A1", "A2", "B1", "B2", "C1", "C2"];
const englishPoints: Record<string, number> = {
  none: 0,
  A1: 0,
  A2: 0,
  B1: 12,
  B2: 20,
  C1: 25,
  C2: 25,
};
const markets: Record<string, number> = {
  none: 0,
  under_year: 10,
  one_to_three: 20,
  three_plus: 25,
};
const drawings: Record<string, number> = { none: 0, basic: 12, advanced: 25 };
const clean = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, " ")
    .replace(/[–—]/g, "-");
function options(key: Key, ru: boolean) {
  if (key === "english")
    return [["none", ru ? "Не владеет" : "None"], ...levels.map((l) => [l, l])];
  if (key === "drawings")
    return [
      ["none", ru ? "Не читает" : "None"],
      ["basic", ru ? "Базовый уровень" : "Basic"],
      ["advanced", ru ? "Уверенно читает" : "Proficient"],
    ];
  return [
    ["none", ru ? "Нет опыта" : "No experience"],
    ["under_year", ru ? "Меньше года" : "Under one year"],
    ["one_to_three", ru ? "От 1 до 3 лет" : "1 to under 3 years"],
    ["three_plus", ru ? "3 года и больше" : "3 years or more"],
  ];
}
function currentValue(e: Item, key: Key) {
  if (e.points == null) return undefined;
  if (key === "skills") return e.answer.split(",").map(clean).filter(Boolean);
  if (key === "experience") return e.months ?? undefined;
  if (key === "english") {
    const level = fact(e, false).replace(/\+$/, "");
    return levels.includes(level) ? level : "";
  }
  const scale = key === "drawings" ? drawings : markets;
  return Object.keys(scale).find((k) => scale[k] === Number(e.short));
}

// Draft preview only. The server validates the facts and computes the stored score.
function preview(
  e: Item,
  key: Key,
  change: Correction | undefined,
  r: Rubric,
  tools: string[],
): Item {
  if (change === undefined) return e;
  if (change === null) return e.automatic ? { ...e, ...e.automatic } : e;
  let ratio = 0,
    short = "",
    months: number | null = null,
    answer = "";
  if (typeof change === "number") {
    months = change;
    short = "exact";
    ratio = Math.min(1, months / (12 * r.years));
  } else if (Array.isArray(change)) {
    const hits = tools.filter((t) => change.includes(clean(t)));
    short = hits.length + "/" + tools.length;
    ratio = hits.length / Math.max(tools.length, 1);
    answer = hits.join(", ");
  } else if (key === "english") {
    short = change;
    ratio = Math.min(1, englishPoints[change] / englishPoints[r.level]);
  } else {
    const score = (key === "drawings" ? drawings : markets)[change];
    short = String(score);
    ratio = score / 25;
  }
  return {
    ...e,
    origin: "hr",
    short,
    months,
    answer,
    points: Math.round(ratio * e.maximum),
  };
}
function CorrectionField({
  criterion: key,
  value,
  tools,
  change,
  ru,
}: {
  criterion: Key;
  value: Correction | undefined;
  tools: string[];
  change: (value: Correction) => void;
  ru: boolean;
}) {
  const [search, setSearch] = useState("");
  if (key === "experience") {
    const n = typeof value === "number" ? value : null;
    const years = n === null ? null : Math.floor(n / 12),
      rest = n === null ? null : n % 12;
    return (
      <div className="rc-duration-edit">
        <label>
          {ru ? "Лет" : "Years"}
          <Select
            aria-label={ru ? "Полных лет" : "Full years"}
            value={years ?? ""}
            onChange={(e) => {
              const y = Number(e.target.value);
              change(y * 12 + (y === 70 ? 0 : (rest ?? 0)));
            }}
          >
            <option value="" disabled>
              —
            </option>
            {Array.from({ length: 71 }, (_, i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </Select>
        </label>
        <label>
          {ru ? "Месяцев" : "Months"}
          <Select
            aria-label={ru ? "Месяцев" : "Months"}
            value={rest ?? ""}
            disabled={years === 70}
            onChange={(e) => change((years ?? 0) * 12 + Number(e.target.value))}
          >
            <option value="" disabled>
              —
            </option>
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </Select>
        </label>
      </div>
    );
  }
  if (key === "skills") {
    const selected = Array.isArray(value) ? value : [];
    const shown = tools.filter((t) => clean(t).includes(clean(search)));
    return (
      <div className="rc-tool-edit">
        {tools.length > 8 && (
          <input
            type="search"
            aria-label={ru ? "Поиск инструментов" : "Search tools"}
            placeholder={ru ? "Найти инструмент" : "Find a tool"}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
        <div>
          {shown.map((tool) => {
            const id = clean(tool),
              on = selected.includes(id);
            return (
              <button
                type="button"
                key={id}
                aria-pressed={on}
                onClick={() =>
                  change(
                    tools
                      .map(clean)
                      .filter((t) => (t === id ? !on : selected.includes(t))),
                  )
                }
              >
                {on && <Check size={14} />}
                {tool}
              </button>
            );
          })}
          {!shown.length && (ru ? "Ничего не найдено" : "No matches")}
        </div>
        <button
          className="rc-none"
          type="button"
          aria-pressed={Array.isArray(value) && !selected.length}
          onClick={() => change([])}
        >
          {ru ? "Ни одного из списка" : "None of these"}
        </button>
      </div>
    );
  }
  return (
    <Select
      aria-label={names[key][ru ? 0 : 1]}
      value={typeof value === "string" ? value : ""}
      onChange={(e) => change(e.target.value)}
    >
      <option value="" disabled>
        {ru ? "Выберите значение" : "Choose a value"}
      </option>
      {options(key, ru).map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </Select>
  );
}

function describe(row: Item, ru: boolean) {
  if (row.points == null) return ru ? "Нет данных" : "Unknown";
  if (row.criterion === "skills" && row.short)
    return row.short.replace("/", ru ? " из " : " of ");
  if (row.criterion === "drawings" || row.criterion === "us_market") {
    const selected = currentValue(row, row.criterion);
    const label = options(row.criterion, ru).find(([k]) => k === selected)?.[1];
    if (label) return label;
  }
  return fact(row, ru) || row.answer;
}

export function ScoreDetail({
  candidate: c,
  rubric,
  changes,
  onChange,
  disabled,
}: {
  candidate: Candidate;
  rubric: Rubric;
  changes: ScoreChanges;
  onChange: (next: ScoreChanges) => void;
  disabled: boolean;
}) {
  const ru = useI18n().language === "ru";
  const [editing, setEditing] = useState<Key>();
  const editor = useRef<HTMLFieldSetElement>(null);
  const triggers = useRef<Partial<Record<Key, HTMLButtonElement | null>>>({});
  useEffect(() => {
    if (!editing) return;
    const box = editor.current;
    box?.scrollIntoView?.({ block: "nearest" });
    box
      ?.querySelector<HTMLElement>("input,button:not(:disabled)")
      ?.focus({ preventScroll: true });
  }, [editing]);
  if (!c.evidence.length) return null;
  const tools = [
    ...new Map(
      rubric.tools
        .split(",")
        .filter((t) => t.trim())
        .map((t) => [clean(t), t.trim()]),
    ).values(),
  ];
  const rows = c.evidence.map((e) =>
    preview(e, e.criterion as Key, changes[e.criterion as Key], rubric, tools),
  );
  const known = rows.filter((e) => e.points != null);
  const total = known.reduce((acc, e) => acc + (e.points ?? 0), 0);
  function finish(key: Key) {
    setEditing(undefined);
    triggers.current[key]?.focus({ preventScroll: true });
  }
  return (
    <details className="rc-score-detail">
      <summary>
        {ru ? "Оценка" : "Score"} {known.length ? total + "/100" : "—"}
        <span>
          {ru ? "Данные по критериям " : "Criteria with data "}
          {known.length}/{rows.length}
        </span>
      </summary>
      {rows.map((e, index) => {
        const key = e.criterion as Key,
          label = names[key][ru ? 0 : 1];
        const open = editing === key,
          saved = c.score_overrides?.[key];
        const pending = changes[key] !== undefined;
        const confirmed = pending ? changes[key] : saved;
        const original = c.evidence[index];
        const base = original.automatic
          ? { ...original, ...original.automatic }
          : original;
        const source = {
          hr: "HR",
          text: ru ? "Исходный текст" : "Original text",
          cv: ru ? "Резюме" : "CV",
          both: ru ? "Анкета и резюме" : "Form and CV",
          form: ru ? "Анкета" : "Form",
        }[e.origin || "form"];
        function change(v: Correction) {
          const next = { ...changes };
          if (JSON.stringify(saved ?? null) === JSON.stringify(v))
            delete next[key];
          else next[key] = v;
          onChange(next);
        }
        return (
          <div className="rc-fact-row" key={key}>
            <span>{label}</span>
            <span aria-live="polite">
              {describe(e, ru)}
              {e.points != null ? " · " + source : ""}
              {pending && (ru ? " · не сохранено" : " · unsaved")}
            </span>
            <b>
              {e.points ?? "—"}/{e.maximum}
            </b>
            <button
              type="button"
              className="rc-edit-fact"
              ref={(n) => {
                triggers.current[key] = n;
              }}
              aria-label={
                (open ? (ru ? "Готово" : "Done") : ru ? "Изменить" : "Edit") +
                " · " +
                label
              }
              aria-expanded={open}
              disabled={disabled}
              onClick={() => (open ? finish(key) : setEditing(key))}
            >
              {open ? <Check size={17} /> : <Pencil size={16} />}
            </button>
            {open && (
              <fieldset
                className="rc-fact-edit"
                aria-label={label}
                disabled={disabled}
                ref={editor}
                onKeyDown={(ev) => {
                  if (ev.key === "Escape" && !ev.defaultPrevented) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    finish(key);
                  }
                }}
              >
                <CorrectionField
                  key={key}
                  criterion={key}
                  value={confirmed ?? currentValue(base, key)}
                  tools={tools}
                  ru={ru}
                  change={change}
                />
                <div className="rc-fact-actions">
                  {confirmed != null && (
                    <button type="button" onClick={() => change(null)}>
                      <RotateCcw size={14} />
                      {ru ? "Вернуть исходное" : "Restore original"} ·{" "}
                      {describe(base, ru)}
                    </button>
                  )}
                  {pending && saved != null && (
                    <button type="button" onClick={() => change(saved)}>
                      {ru ? "Отменить правку" : "Undo edit"}
                    </button>
                  )}
                </div>
              </fieldset>
            )}
          </div>
        );
      })}
    </details>
  );
}
