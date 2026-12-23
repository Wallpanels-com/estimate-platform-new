// Work.ua uses a separate role, period and employer line. Preserve every
// remaining line, including parallel roles and undated project descriptions.
const period = /^(?:з|із|с|from)\s+\d{1,2}[./-]\d{4}\s+(?:по|до|to|[-–—])/i;
const title =
  /^(?:досвід роботи|опыт работы|work experience|освіта|образование|education|додаткова освіта|супровідний текст|додаткова освіта та сертифікати|освіта та курси|досвід в різних нішах|знання і навички|знання мов|додаткова інформація|про себе|о себе|контактна інформація|контакти|навички|skills|мови|языки|languages|портфоліо|курси|професійні навички|продажі та робота з клієнтами|digital-маркетинг та просування)[:.]?$/i;
function Links({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https?:\/\/[^\s<>"]+)/gi).map((part, i) =>
        i % 2 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}
export function ProfileText({ value }: { value: string }) {
  const lines = value
    .replaceAll("\r", "")
    .split("\n")
    .map((v) => v.trim())
    .filter(Boolean);
  return (
    <div className="cv-prose">
      {lines.map((line, i) => {
        if (period.test(lines[i + 1] || "")) return <h4 key={i}>{line}</h4>;
        if (period.test(line))
          return (
            <div className="cv-period" key={i}>
              {line}
            </div>
          );
        if (title.test(line))
          return (
            <h4 className="cv-subheading" key={i}>
              {line}
            </h4>
          );
        if (/^(?:[A-ZА-ЯІЇЄ] ){3,}[A-ZА-ЯІЇЄ]\s*:?$/u.test(line))
          return (
            <h4 className="cv-subheading" key={i}>
              {line.replaceAll(" ", "")}
            </h4>
          );
        const label = /^([^:]{1,45}:)\t+(.+)$/.exec(line);
        if (label)
          return (
            <p key={i}>
              <span className="cv-data-label">{label[1]}</span>
              <Links text={label[2]} />
            </p>
          );
        if (period.test(lines[i - 1] || ""))
          return (
            <div className="cv-employer" key={i}>
              <Links text={line} />
            </div>
          );
        return (
          <p key={i}>
            <Links text={line} />
          </p>
        );
      })}
    </div>
  );
}
