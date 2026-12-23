import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { ProfileText } from "./ProfileText";
import { useI18n } from "../lib/i18n";

type Job = {
  title: string;
  employer: string;
  dates: string;
  period: string;
  body: string[];
};

// Work.ua exports role, period and employer on consecutive lines. Use the
// original order, even if two assignments overlap or name the same employer.
const dates =
  /^(?:з|із|с|from)\s+(\d{1,2}[./-]\d{4})\s+(?:по|до|to|[-–—])\s*(\d{1,2}[./-]\d{4}|нині|настоящее время|теперішній час|present|now)(?:\s+\(.*\))?$/i;
function parseHistory(value: string, ru: boolean): Job[] {
  const lines = value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const starts = lines.flatMap((line, i) => (dates.test(line) ? [i - 1] : []));
  if (starts.length) {
    if (
      starts[0] !== 0 ||
      starts.some((start, i) => (starts[i + 1] ?? lines.length) - start < 3)
    )
      return [];
    return starts.map((start, i) => {
      const [title, period, employer, ...body] = lines.slice(
        start,
        starts[i + 1],
      );
      const [, from, to] = period.match(dates)!;
      const end = /^\d/.test(to) ? to : ru ? "сейчас" : "present";
      return { title, period, employer, body, dates: from + " — " + end };
    });
  }
  // Some CVs consist of undated headings followed by separate paragraphs.
  // Only group them when every section has a heading and specific duties.
  const sections: Job[] = [];
  for (const line of lines) {
    if (line.length <= 80 && !/[.!?;…]$/.test(line) && !/^[-•]/.test(line)) {
      sections.push({
        title: line,
        period: "",
        employer: "",
        dates: "",
        body: [],
      });
    } else if (sections.length) sections[sections.length - 1].body.push(line);
    else return [];
  }
  return sections.length > 1 && sections.every((s) => s.body.length)
    ? sections
    : [];
}

export function WorkHistory({
  value,
  summary = "",
  timeline = false,
}: {
  value: string;
  summary?: string;
  timeline?: boolean;
}) {
  const ru = useI18n().language === "ru";
  const [all, expand] = useState(false);
  const jobs = parseHistory(value, ru);
  // Dated reviews contain a generated duration and a short list of roles.
  // The complete roles are already displayed below.
  const duration = summary.match(
    /^(?:\d+ г\.(?: \d+ мес\.)?|\d+ мес\.)(?= · |$)/,
  )?.[0];
  if (!jobs.length) {
    if (!timeline)
      return (
        <div className="cv-answer">
          <h4>{ru ? "Опыт работы" : "Work experience"}</h4>
          <ProfileText value={value} />
        </div>
      );
    const fallback = summary || value;
    return (
      <div className="cv-timeline">
        {fallback.split(/\s+·\s+(?=\S)/).map((part, i) => (
          <div className="cv-position" key={i}>
            <ProfileText value={part} />
          </div>
        ))}
      </div>
    );
  }
  if (!timeline)
    return (
      <div className="cv-history">
        {jobs.map((job, i) => (
          <details key={i} className="cv-job">
            <summary>
              <strong>{job.employer.split(/, | \(/)[0] || job.title}</strong>
              {job.dates && <span className="cv-dates">{job.dates}</span>}
              <ChevronDown size={17} />
            </summary>
            <div className="cv-job-body">
              {job.employer && (
                <>
                  <strong>{job.title}</strong>
                  <div className="cv-company">{job.employer}</div>
                  {job.period.includes("(") && (
                    <div className="cv-period">
                      {job.period.slice(job.period.indexOf("(") + 1, -1)}
                    </div>
                  )}
                </>
              )}
              {job.body.length > 0 && (
                <ProfileText value={job.body.join("\n")} />
              )}
            </div>
          </details>
        ))}
      </div>
    );
  return (
    <>
      {summary && summary !== value && (
        <div className="cv-tenure">{duration || summary}</div>
      )}
      <div className="cv-timeline">
        {jobs.slice(0, all ? undefined : 2).map((job, i) => (
          <div key={i} className="cv-position">
            <div className="cv-heading">
              <strong>{job.title}</strong>
              {job.dates && <span className="cv-dates">{job.dates}</span>}
            </div>
            {job.employer && (
              <div className="cv-company">{job.employer.split(" (")[0]}</div>
            )}
            {job.body.length > 0 && <ProfileText value={job.body[0]} />}
            {job.body.length > 1 && (
              <details className="cv-duties">
                <summary>
                  {ru ? "Подробнее" : "Details"}
                  <ChevronDown size={15} />
                </summary>
                <ProfileText value={job.body.slice(1).join("\n")} />
              </details>
            )}
          </div>
        ))}
        {jobs.length > 2 && (
          <button
            className="cv-more"
            type="button"
            aria-expanded={all}
            onClick={() => expand(!all)}
          >
            {all
              ? ru
                ? "Свернуть"
                : "Show less"
              : (ru ? "Показать все" : "Show all") + " (" + jobs.length + ")"}
            <ChevronDown size={16} />
          </button>
        )}
      </div>
    </>
  );
}
