import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Plus,
} from "lucide-react";
import { errorMessage, post, request } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import {
  Button,
  ErrorNotice,
  Field,
  Loading,
  Modal,
  ModalPresence,
  useNotice,
} from "./ui";
import Select from "./Select";
import StudioDate from "./StudioDate";

type Board = { source: string; quantity: number };
type Entry = Board & {
  day: string;
  vacancy_id: string;
  author: string;
  mine: boolean;
  version: number;
};
type Job = { id: string; name: string; archived: boolean; muted: boolean };
type Props = {
  start: string;
  end: string;
  jobs: Job[];
  selected: string[];
  boards: Board[];
};
const endpoint = "/hr/reports/reviews";
const platforms = ["Work.ua", "Robota.ua", "Djinni", "Telegram", "Facebook"];
const shortDate = (date: string) => date.split("-").reverse().join(".");

export default function ResumeReviews({
  start,
  end,
  jobs,
  selected,
  boards,
}: Props) {
  const ru = useI18n().language === "ru";
  const { user } = useAuth();
  const s = (a: string, b: string) => (ru ? a : b);
  const [expanded, expand] = useState(false);
  const [page, move] = useState(1);
  const [editor, edit] = useState<Entry | "new">();
  const scope = new URLSearchParams({ start, end, page: String(page) });
  selected.forEach((v) => scope.append("vacancy", v));
  const log = useQuery({
    queryKey: ["hr-review-log", user?.id, scope.toString()],
    queryFn: ({ signal }) =>
      request<{ items: Entry[]; more: boolean }>(endpoint + "?" + scope, {
        signal,
      }),
    enabled: expanded,
    staleTime: 15000,
    refetchInterval: 60000,
  });
  const filtered = selected.length
    ? jobs.filter((j) => selected.includes(j.id))
    : jobs;
  const total = boards.reduce((sum, b) => sum + b.quantity, 0);
  return (
    <section className="hrr-panel hrr-reviews">
      <div className="hrr-review-title">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <ChevronDown size={17} />
          {s("Просмотрено на площадках", "Résumés reviewed on job boards")}{" "}
          <strong>{total.toLocaleString(ru ? "ru" : "en")}</strong>
        </button>
        <Button disabled={!filtered.length} onClick={() => edit("new")}>
          <Plus size={16} />
          {s("Внести итог", "Record total")}
        </Button>
      </div>
      {expanded && (
        <>
          <p>
            {s(
              "Отдельный учёт без создания кандидатов. Здесь действуют фильтры периода и вакансии.",
              "Manual counts for the selected dates and vacancies. These reviews are separate from candidates and ignore applicant source and stage filters.",
            )}
          </p>
          <div className="hrr-legend">
            {boards
              .filter((b) => b.quantity)
              .map((b) => (
                <span key={b.source}>
                  {b.source} <b>{b.quantity}</b>
                </span>
              ))}
          </div>
          {log.isError ? (
            <ErrorNotice retry={() => void log.refetch()}>
              {errorMessage(log.error)}
            </ErrorNotice>
          ) : !log.data ? (
            <Loading layout="history" />
          ) : !log.data.items.length ? (
            <p>
              {s("За этот период нет записей.", "No records for this period.")}
            </p>
          ) : (
            log.data.items.map((row, i) => (
              <div className="hrr-review-row" key={i}>
                <time dateTime={row.day}>{shortDate(row.day)}</time>
                <strong>
                  {jobs.find((j) => j.id === row.vacancy_id)?.name}
                </strong>
                <span>{row.source}</span>
                <span>
                  {row.author}
                  {row.mine ? s(" (вы)", " (you)") : ""}
                </span>
                <b>{row.quantity}</b>
                {row.mine && (
                  <Button
                    variant="ghost"
                    onClick={() => edit(row)}
                    aria-label={
                      s("Исправить итог", "Edit total") +
                      " · " +
                      row.source +
                      " · " +
                      shortDate(row.day)
                    }
                  >
                    <Pencil size={15} />
                  </Button>
                )}
              </div>
            ))
          )}
          {(page > 1 || log.data?.more) && (
            <div className="hrr-review-pages">
              <Button
                aria-label={s("Предыдущая страница", "Previous page")}
                disabled={page === 1}
                onClick={() => move(page - 1)}
              >
                <ChevronLeft size={16} />
              </Button>
              {page}
              <Button
                aria-label={s("Следующая страница", "Next page")}
                disabled={!log.data?.more}
                onClick={() => move(page + 1)}
              >
                <ChevronRight size={16} />
              </Button>
            </div>
          )}
        </>
      )}
      <ModalPresence>
        {editor && (
          <ReviewEditor
            entry={editor}
            start={start}
            end={end}
            jobs={filtered}
            close={() => edit(undefined)}
            done={() => {
              if (editor === "new") move(1);
              expand(true);
              edit(undefined);
            }}
          />
        )}
      </ModalPresence>
    </section>
  );
}

function ReviewEditor({
  entry,
  start,
  end,
  jobs,
  close,
  done,
}: Omit<Props, "selected" | "boards"> & {
  entry: Entry | "new";
  close: () => void;
  done: () => void;
}) {
  const ru = useI18n().language === "ru";
  const s = (a: string, b: string) => (ru ? a : b);
  const notice = useNotice(),
    client = useQueryClient();
  const current = entry === "new" ? undefined : entry;
  const [date, setDate] = useState(current?.day || end);
  const [vacancy, setVacancy] = useState(
    current?.vacancy_id || (jobs.length === 1 ? jobs[0].id : ""),
  );
  const [platform, choose] = useState(current?.source || platforms[0]);
  const [custom, setCustom] = useState("");
  const [count, setCount] = useState(current ? String(current.quantity) : "");
  const { user } = useAuth();
  const boards = useQuery({
    queryKey: ["hr-review-boards", user?.id, vacancy, date],
    queryFn: ({ signal }) =>
      request<
        { source: string; quantity: number | null; version: number | null }[]
      >("/hr/reports/boards?" + new URLSearchParams({ vacancy, day: date }), {
        signal,
      }),
    enabled: !current && !!vacancy && !!date,
    refetchOnWindowFocus: false,
    staleTime: 0,
  });
  const source = platform === "" ? custom.trim() : platform;
  const prior = boards.data?.find(
    (b) => b.source.toLowerCase() === source.toLowerCase(),
  );
  const replace = !!(prior?.version && !current);

  const options = [
    ...new Set([
      ...platforms,
      ...(boards.data || []).map((b) => b.source),
      ...(platform ? [platform] : []),
      ...(current ? [current.source] : []),
    ]),
  ];
  const valid = !!(
    source &&
    vacancy &&
    date &&
    /^\d+$/.test(count) &&
    Number(count) <= 100000 &&
    !boards.isFetching &&
    (current || replace || Number(count) > 0)
  );
  const submit = useMutation({
    mutationFn: () =>
      post(endpoint, {
        day: date,
        vacancy_id: vacancy,
        source,
        quantity: Number(count),
        version: current?.version || prior?.version || 0,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["hr-report"] });
      void client.invalidateQueries({ queryKey: ["hr-review-log"] });
      void client.invalidateQueries({ queryKey: ["hr-review-boards"] });
      notice(s("Итог сохранён", "Total saved"));
      done();
    },
    onError: () =>
      void client.invalidateQueries({ queryKey: ["hr-review-log"] }),
  });
  return (
    <Modal
      className="hrr-review-modal"
      title={
        current
          ? s("Исправить итог", "Edit daily total")
          : s("Просмотренные резюме", "Résumés reviewed")
      }
      onClose={close}
      dismissible={!submit.isPending}
    >
      <div className="modal-body">
        <Field label={s("Вакансия", "Vacancy")}>
          <Select
            value={vacancy}
            disabled={!!current}
            onChange={(e) => setVacancy(e.target.value)}
          >
            <option value="">
              {s("Выберите вакансию", "Select a vacancy")}
            </option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.name}
                {j.archived
                  ? s(" (архив)", " (archived)")
                  : j.muted
                    ? s(" (скрыта)", " (hidden)")
                    : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={s("Площадка", "Job board")}>
          <Select
            value={platform}
            disabled={!!current}
            onChange={(e) => choose(e.target.value)}
          >
            {options.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
            <option value="">{s("Другая площадка", "Other job board")}</option>
          </Select>
        </Field>
        {!platform && (
          <Field label={s("Название площадки", "Job board name")}>
            <input
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              maxLength={60}
            />
          </Field>
        )}
        <div className="hrr-review-pair">
          <Field label={s("Дата по Киеву", "Date in Kyiv")}>
            <StudioDate
              aria-label={s("Дата по Киеву", "Date in Kyiv")}
              required
              min={start}
              max={end}
              value={date}
              disabled={!!current}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field label={s("Ваш итог за день", "Your daily total")}>
            <input
              inputMode="numeric"
              placeholder="0"
              value={count}
              maxLength={6}
              onChange={(e) => {
                if (/^\d*$/.test(e.target.value)) setCount(e.target.value);
              }}
            />
          </Field>
        </div>
        <p>
          {replace
            ? s(
                "Ваш итог за этот день уже записан — " +
                  prior?.quantity +
                  ". Новое число заменит прежнее.",
                "Your existing total is " +
                  prior?.quantity +
                  ". Saving will replace it.",
              )
            : current
              ? s(
                  "Новый итог заменит прежний. Чтобы отменить запись, укажите 0.",
                  "The new count replaces the previous one. Enter 0 to cancel this entry.",
                )
              : s(
                  "Укажите итог по этой вакансии за день. Учитывайте только резюме, которые вы не добавили в Estimate.",
                  "Count only résumés reviewed outside Estimate without adding candidates. One daily total per recruiter, vacancy and job board.",
                )}
        </p>
        {submit.isError && <p role="alert">{errorMessage(submit.error)}</p>}
      </div>
      <footer className="modal-footer">
        <Button onClick={close} disabled={submit.isPending}>
          {s("Отмена", "Cancel")}
        </Button>
        <Button
          variant="primary"
          disabled={!valid}
          busy={submit.isPending}
          onClick={() => submit.mutate()}
        >
          {replace
            ? s("Заменить итог", "Replace total")
            : s("Сохранить", "Save")}
        </Button>
      </footer>
    </Modal>
  );
}
