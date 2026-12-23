export const detailFields = {
  experience: "Years of experience",
  english: "English level",
  us_market: "US market",
  drawings: "Technical drawings",
  skills: "Skills",
};
export function detailsFrom(
  answers: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries([
    ...Object.entries(detailFields).map(([k, label]) => [
      k,
      answers[label] || "",
    ]),
    ...Object.entries(answers).filter(([k]) => k.startsWith("field_")),
  ]);
}
export function parseIntake(text: string) {
  const lines = text
    .split(/[\n;|]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const pick = (pattern: RegExp) =>
    lines.map((line) => line.match(pattern)?.[1]?.trim()).find(Boolean) || "";
  const email = text.match(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i)?.[0] || "";
  const telegram_username =
    text.match(
      /(?:^|[\s(,:])(?:@|(?:https?:\/\/)?t\.me\/)([a-z][\w]{2,31})\b/i,
    )?.[1] || pick(/^(?:телеграм|telegram|tg|тг)\s*[:—-]\s*([a-z]\w{2,31})$/i);
  const phone =
    [
      ...text.matchAll(
        /(?<![\w.+@])(?:\+?\d|\(\d)[\d ()\u00a0-]{7,24}\d(?![\w.@])/g,
      ),
    ]
      .map((m) => m[0].trim())
      .find((s) => /^\d{9,15}$/.test(s.replace(/\D/g, ""))) || "";
  const explicit = pick(
    /^(?:ім['’]?я(?: та прізвище)?|имя(?: кандидата)?|фио|піб|full name|name|кандидат)\s*[:—-]\s*(.+)/i,
  );
  const head = (explicit || lines[0] || "")
    .split(
      /[,\t]|\s+(?:[\w.%+-]+@|\+?\d|@|\(|—|:|телефон|email|phone|telegram|опыт|досвід)/i,
    )[0]
    .trim();
  const name = explicit
    ? head
    : !/резюме|досвід|опыт|роботи|работы|менеджер|дизайнер|архитектор|архітектор|engineer|manager|skills|experience|work\.ua/i.test(
          head,
        ) &&
        /^[\p{Lu}][\p{L}'’.-]+(?:\s+[\p{Lu}][\p{L}'’.-]+){1,3}$/u.test(head)
      ? head
      : "";
  const question = (pattern: RegExp) => {
    for (const line of lines) {
      const [key, ...rest] = line.replaceAll("_", " ").split(/[?\t:]+/);
      const answer = rest.join(":").trim();
      if (pattern.test(key) && answer && answer.length <= 200) return answer;
    }
    return "";
  };
  const english =
    question(
      /(?:уровень|рівень).*англ|англійська мова|английский язык|english level/i,
    ) ||
    text.match(
      /(?:англ[а-яії.]*|english)(?:\s+(?:язык|мова|level))?\s*[:—–-]?\s*\(?([cс][12]|[bв][12]\+?|[aа][12]|advanced|upper[ -]intermediate|intermediate|fluent|просунутий|продвинутый|вільно|свободно)/i,
    )?.[1] ||
    "";
  const employment = (
    text.split(
      /(?:досвід роботи|опыт работы|work experience|employment history)/i,
    )[1] ?? text
  ).split(/^\s*(?:освіта|образование|education|навички|навыки|skills)/im)[0];
  const experience =
    question(/сколько лет.*(?:опыта|работаете)|скільки років.*досвід/i) ||
    text.match(
      /(?:^|\s)(\d{1,2}\+?\s*(?:років|роки|рік|лет|года?|years?)\s+(?:of experience|досвіду|опыта))/i,
    )?.[1] ||
    pick(
      /^(?:досвід(?: роботи)?|опыт(?: работы)?|experience|years of experience)\s*[:—-]\s*(.{1,180})$/i,
    ) ||
    text.match(
      /(?:досвід|опыт|experience)[^\d\n]{0,24}(\d{1,2}\+?\s*(?:років|роки|рік|лет|года?|years?))/i,
    )?.[1] ||
    [
      ...employment.matchAll(
        /([\p{L}'’-]{1,45}(?:[ \t]+[\p{L}'’-]{1,45}){0,7})\s+(?:з|с|from)\s+(\d\d\.\d{4})\s+(?:по|до|to)\s+(\d\d\.\d{4}|нині|дотепер|теперішній час|настоящее время|present|now)/giu,
      ),
    ]
      .slice(0, 12)
      .map(
        (m) =>
          m[1].replace(/^Досвід роботи |^Опыт работы /i, "") +
          " · " +
          m[2] +
          "–" +
          m[3],
      )
      .filter((_, i, rows) => rows.slice(0, i + 1).join("; ").length <= 500)
      .join("; ");
  const skills =
    pick(
      /^(?:навыки|навички|skills|інструменти|инструменты)\s*[:—-]\s*(.{1,500})$/i,
    ) ||
    Array.from(
      new Set(
        text.match(
          /\b(?:Revit|AutoCAD|ArchiCAD|SketchUp|Bluebeam|Navisworks?|Google Sheets|Salesforce|Excel|CRM|BIM|Figma|Photoshop|Blender|Python|JavaScript|TypeScript|React|SQL)\b/gi,
        ) || [],
      ),
    ).join(", ");
  const us_market =
    question(
      /американским рынком|американським ринком|опыт.*сша|досвід.*сша/i,
    ) ||
    pick(
      /^(?:US market|рынок США|ринок США|американський ринок|американский рынок)\s*[:—-]\s*(.{1,160})$/i,
    );
  const drawings =
    question(/черт[её]ж|креслен|technical drawings/i) ||
    pick(/^(?:чертежи|креслення|technical drawings)\s*[:—-]\s*(.{1,160})$/i);
  return {
    name,
    email,
    phone,
    telegram_username,
    experience,
    skills,
    english,
    us_market,
    drawings,
  };
}

// Keep unclassified details editable and preserve the untouched original separately.
export function intakeNotes(
  text: string,
  fields: ReturnType<typeof parseIntake>,
) {
  const comparable = (s: string) =>
    s.trim().toLowerCase().replaceAll("_", " ").replace(/\s+/g, " ");
  const known = new Set(Object.values(fields).filter(Boolean).map(comparable));
  return text
    .split(/[\n;|]+/)
    .map((l) => l.trim())
    .filter((l) => {
      if (!l || known.has(comparable(l))) return false;
      const answer = l
        .split(/[:?\t]+/)
        .slice(1)
        .join(":")
        .trim();
      if (answer && known.has(comparable(answer.replace(/^@/, ""))))
        return false;
      if (
        /^(?:https?:\/\/)?t\.me\/[\w]+$|^@[\w]+$/i.test(l) &&
        fields.telegram_username &&
        l.endsWith(fields.telegram_username)
      )
        return false;
      return true;
    })
    .join("\n")
    .slice(0, 20000);
}
