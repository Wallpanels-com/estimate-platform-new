import { WorkHistory } from "./WorkHistory";
import { Loading } from "./PulseLoading";
import { useStudio } from "../components/studioContext";
import { ChevronDown } from "./StudioIcons";
import type { Candidate } from "../pages/HR";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ScanText,
  BriefcaseBusiness,
  CircleCheck,
  CircleHelp,
  Copy,
  Check,
  MessageSquare,
  Pencil,
} from "lucide-react";
import { request, patch, errorMessage } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { Button, ErrorNotice, useNotice } from "./ui";

import { loadCandidateReview, type Evidence } from "../lib/hrReview";
import { outreachLine, copyOutreach } from "../lib/outreachRich";
import { useHRLocalization } from "../lib/hrLocalization";
type Outreach = {
  body: string;
  personal: boolean;
  revision: number;
  template_revision: number;
};

function fromCV(point: Evidence) {
  return point.question?.startsWith("CV · ");
}

function SourceExcerpt({ point }: { point: Evidence }) {
  const ru = useI18n().language === "ru";
  const resume = fromCV(point);
  return (
    <div className="review-source">
      {!resume && point.question && (
        <div>
          <small>{ru ? "Вопрос" : "Question"}</small>
          <p>{point.question}</p>
        </div>
      )}
      <div>
        <small>
          {resume
            ? ru
              ? "Цитата из резюме"
              : "CV excerpt"
            : ru
              ? "Ответ кандидата"
              : "Candidate’s answer"}
        </small>
        <blockquote>{point.answer}</blockquote>
      </div>
    </div>
  );
}

export default function CandidateAI({
  experience = "",
  onProfile,
  name,
  vacancy,
  onMessageSaved,
  id,
  active = true,
  legacyMessage = true,
  onCompose,
}: {
  experience?: string;
  onProfile?: (person: Candidate) => void;
  name: string;
  vacancy: string;
  onMessageSaved?: () => void;
  id: string;
  active?: boolean;
  legacyMessage?: boolean;
  onCompose?: (text: string) => void;
}) {
  const studio = useStudio();
  const { t, language } = useI18n();
  const notify = useNotice();
  const client = useQueryClient();
  const key = ["hr-ai", id];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => loadCandidateReview(id, signal),
    enabled: active,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  useEffect(() => {
    if (query.data?.profile) onProfile?.(query.data.profile);
  }, [query.data?.profile]);
  const url = "/hr/recruitment/message/" + id;
  const outreachKey = ["hr-outreach", id];
  const outreach = useQuery({
    queryKey: outreachKey,
    queryFn: ({ signal }) => request<Outreach>(url, { signal }),
    enabled: active && legacyMessage,
    retry: 1,
    gcTime: 0,
    staleTime: 0,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [edited, setEdited] = useState<Outreach | null>(null);
  const [confirm, setConfirm] = useState(false);
  const review = query.data?.review?.stale ? null : query.data?.review;
  const busy = query.isFetching && !review;
  const localization = useHRLocalization(
    { scope: "candidate", candidate_id: id },
    review
      ? [
          review.content.summary,
          ...(review.content.summary_sources ?? []).map((s) => s.text),
          review.content.experience,
          ...[...review.content.strengths, ...review.content.gaps].flatMap(
            (p) => [p.text, p.question, p.answer],
          ),
          ...(review.message_draft_en ? [] : [review.message_draft]),
        ]
      : [],
    active && !!review && !busy,
  );
  const tr = localization.display;
  const savedMessage = review
    ? language === "en"
      ? review.message_draft_en || tr(review.message_draft)
      : review.message_draft
    : "";
  const raw = outreach.data?.body || savedMessage;
  const display = (value: string) =>
    value.replace(/\{(name|vacancy)\}/g, (_, field) =>
      field === "name" ? name : vacancy,
    );
  const message = display(edited?.body ?? raw);
  const translating = language === "en" && localization.translating;
  async function saveMessage(scope: "candidate" | "vacancy") {
    if (!edited || saving || !edited.body.trim()) return;
    setSaving(true);
    setError("");
    try {
      const result = await patch<Outreach>(url, {
        body: edited.body,
        revision: edited.revision,
        template_revision: edited.template_revision,
        scope,
      });
      await client.cancelQueries({ queryKey: outreachKey });
      client.setQueryData(outreachKey, result);
      setEdited(null);
      setConfirm(false);
      onMessageSaved?.();
      void client.invalidateQueries({ queryKey: ["hr-mail"] });
      if (scope === "vacancy") {
        void client.invalidateQueries({ queryKey: ["hr-vacancies"] });
        void client.invalidateQueries({
          queryKey: ["hr-outreach"],
          predicate: (q) => q.queryKey[1] !== id,
        });
      }
      notify(
        language === "ru"
          ? scope === "candidate"
            ? "Сохранено для кандидата"
            : "Сохранено для всей вакансии"
          : "Message saved",
      );
    } catch (e) {
      setError(errorMessage(e));
      setConfirm(false);
    } finally {
      setSaving(false);
    }
  }
  const ru = language === "ru";
  return (
    <section className="hr-ai" aria-labelledby={`ai-${id}`} aria-busy={busy}>
      <header
        className={legacyMessage ? "hr-ai-heading" : "hr-ai-heading sr-only"}
      >
        <div>
          <h3 id={`ai-${id}`}>
            <ScanText size={18} />
            {t("Application review")}
          </h3>
        </div>
      </header>
      {query.isPending ? (
        <Loading layout="excerpt" label={t("Preparing review…")} />
      ) : query.isError ? (
        <ErrorNotice retry={() => void query.refetch()}>
          {t(errorMessage(query.error))}
        </ErrorNotice>
      ) : !query.data?.enabled ? (
        <p className="hr-muted">
          {t("HR AI is not configured. Contact Dmitry.")}
        </p>
      ) : !review && query.data.ready === false ? (
        <p className="hr-muted">
          {ru
            ? "Для разбора добавьте резюме или укажите опыт и навыки кандидата."
            : "Add a résumé or enter the candidate’s experience and skills to prepare a review."}
        </p>
      ) : null}
      {busy && !query.isPending && (
        <p role="status" className="hr-muted">
          {t("Preparing review…")}
        </p>
      )}

      {translating && (
        <p role="status" className="hr-muted">
          {t("Translating HR content…")}
        </p>
      )}
      {language === "en" && localization.isError && (
        <ErrorNotice retry={() => void localization.refetch()}>
          {t("Could not translate the HR content. Please try again.")}
        </ErrorNotice>
      )}
      {review &&
        !translating &&
        !(language === "en" && localization.isError) && (
          <>
            <div className="hr-ai-overview">
              {legacyMessage ? (
                <>
                  <p>{tr(review.content.summary)}</p>
                  {(experience || review.content.experience) && (
                    <>
                      <h4>{t("Work experience")}</h4>
                      <WorkHistory
                        timeline
                        value={experience}
                        summary={tr(review.content.experience)}
                      />
                    </>
                  )}
                </>
              ) : (
                <>
                  {" "}
                  <section className="rc-summary">
                    <h4>
                      <ScanText size={17} />
                      {review.resume
                        ? ru
                          ? "ИИ-разбор анкеты и резюме"
                          : "AI review of application and CV"
                        : ru
                          ? "ИИ-разбор анкеты"
                          : "AI application review"}
                    </h4>
                    <p>{tr(review.content.summary)}</p>
                    {!!review.content.summary_sources?.length && (
                      <details className="cv-evidence">
                        <summary>
                          {ru ? "На чём основан разбор" : "Review sources"}
                          <ChevronDown size={14} aria-hidden="true" />
                        </summary>
                        {review.content.summary_sources.map((item, i) => (
                          <div key={i} className="review-fact">
                            <strong>{tr(item.text)}</strong>
                            <SourceExcerpt point={item} />
                          </div>
                        ))}
                      </details>
                    )}
                  </section>
                  {(experience || review.content.experience) && (
                    <section className="rc-experience">
                      <h4>
                        <BriefcaseBusiness size={17} />
                        {t("Work experience")}
                      </h4>
                      <WorkHistory
                        timeline
                        value={experience}
                        summary={tr(review.content.experience)}
                      />
                    </section>
                  )}
                </>
              )}
            </div>
            <div className="hr-ai-evidence-grid">
              {(
                [
                  ["Supported strengths", review.content.strengths],
                  ["Limitations stated by the candidate", review.content.gaps],
                ] as [string, Evidence[]][]
              ).map(([title, points], idx) => (
                <section
                  key={title}
                  className={idx ? "review-limits" : "review-strengths"}
                >
                  <h4>
                    {!legacyMessage ? (
                      idx ? (
                        <CircleHelp size={17} />
                      ) : (
                        <CircleCheck size={17} />
                      )
                    ) : null}
                    {t(title)}
                  </h4>
                  {points.length ? (
                    <ul>
                      {points.map((point, i) => (
                        <li key={i}>
                          <p>{tr(point.text)}</p>
                          {studio ? (
                            point.answer && (
                              <details className="candidate-answer">
                                <summary>
                                  {fromCV(point)
                                    ? ru
                                      ? "Из резюме"
                                      : "From CV"
                                    : t("Application evidence")}
                                  <ChevronDown size={14} aria-hidden="true" />
                                </summary>
                                <SourceExcerpt
                                  point={{
                                    ...point,
                                    question: fromCV(point)
                                      ? point.question
                                      : tr(point.question),
                                    answer: tr(point.answer),
                                  }}
                                />
                              </details>
                            )
                          ) : (
                            <>
                              {" "}
                              <details>
                                <summary>{t("Source excerpt")}</summary>
                                <p className="hr-muted">{tr(point.question)}</p>
                                <blockquote>{tr(point.answer)}</blockquote>
                              </details>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="hr-muted">
                      {t("Not established by the available answers.")}
                    </p>
                  )}
                </section>
              ))}
            </div>
          </>
        )}
      {!legacyMessage ? null : outreach.isError && !outreach.data ? (
        <ErrorNotice retry={() => void outreach.refetch()}>
          {errorMessage(outreach.error)}
        </ErrorNotice>
      ) : (
        outreach.data && (
          <section className="hr-ai-message">
            <h4>
              <MessageSquare size={17} />
              {t("Message to the candidate")}
            </h4>
            {edited ? (
              <textarea
                aria-label={t("Recruiter message")}
                value={edited.body}
                onChange={(e) => setEdited({ ...edited, body: e.target.value })}
                maxLength={15000}
                rows={9}
                disabled={saving || confirm}
                autoFocus
              />
            ) : message ? (
              <div
                className="hr-message-preview"
                role="document"
                aria-label={t("Recruiter message preview")}
                tabIndex={0}
              >
                {message.split("\n").map((line, i) => {
                  const { heading, rest } = outreachLine(line);
                  return (
                    <div key={i}>
                      {heading && <strong>{heading}</strong>}
                      {rest || (!heading ? "\u00a0" : "")}
                    </div>
                  );
                })}
              </div>
            ) : null}
            {error && <ErrorNotice>{error}</ErrorNotice>}
            {confirm && (
              <p role="alert" className="rc-replace-warning">
                {ru
                  ? `Заменить сообщения всех кандидатов по вакансии «${vacancy}»? Личные варианты тоже заменятся. Письма не отправятся.`
                  : `Replace all messages for “${vacancy}”, including personal drafts? No email will be sent.`}
              </p>
            )}
            <div className="hr-ai-message-actions">
              <div className="button-row">
                {!edited ? (
                  <>
                    {onCompose && (
                      <Button
                        disabled={!message.trim()}
                        onClick={() => onCompose(message)}
                      >
                        {ru ? "Открыть в почте" : "Compose email"}
                      </Button>
                    )}
                    <Button
                      onClick={() => {
                        setError("");
                        setEdited({ ...outreach.data!, body: raw });
                      }}
                    >
                      <Pencil size={16} />
                      {t("Edit message")}
                    </Button>
                    <Button
                      variant="primary"
                      disabled={!message.trim()}
                      onClick={async () => {
                        try {
                          const format = await copyOutreach(message);
                          notify(
                            t(
                              format === "rich"
                                ? "Message copied with formatting"
                                : "Message copied as plain text",
                            ),
                          );
                        } catch {
                          setError(
                            t(
                              "Could not copy. Select and copy the message manually.",
                            ),
                          );
                        }
                      }}
                    >
                      <Copy size={16} />
                      {t("Copy message")}
                    </Button>
                  </>
                ) : confirm ? (
                  <>
                    <Button disabled={saving} onClick={() => setConfirm(false)}>
                      {ru ? "Назад" : "Back"}
                    </Button>
                    <Button
                      variant="primary"
                      busy={saving}
                      onClick={() => void saveMessage("vacancy")}
                    >
                      {ru ? "Заменить для всех" : "Replace for everyone"}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      disabled={saving}
                      onClick={() => {
                        setEdited(null);
                        setError("");
                      }}
                    >
                      {t("Cancel")}
                    </Button>
                    <Button
                      disabled={saving || !edited.body.trim()}
                      onClick={() => setConfirm(true)}
                    >
                      {ru
                        ? "Сохранить для всех по вакансии"
                        : "Save for all candidates in this vacancy"}
                    </Button>
                    <Button
                      variant="primary"
                      busy={saving}
                      disabled={!edited.body.trim()}
                      onClick={() => void saveMessage("candidate")}
                    >
                      <Check size={16} />
                      {ru
                        ? "Сохранить для кандидата"
                        : "Save for this candidate"}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </section>
        )
      )}
    </section>
  );
}
