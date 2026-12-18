import { useState } from "react";
import { Eye, EyeOff, ListFilter } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { Button, Modal, ErrorNotice, ModalPresence } from "./ui";
import { patch, errorMessage } from "../lib/api";

type Item = { id: string; name: string; muted?: boolean };
export default function VacancyList({
  jobs,
  changed,
}: {
  jobs: Item[];
  changed: (id: string, hidden: boolean) => void;
}) {
  const ru = useI18n().language === "ru";
  const [open, setOpen] = useState(false),
    [pending, setPending] = useState(""),
    [query, setQuery] = useState(""),
    [error, setError] = useState("");
  const title = ru ? "Список вакансий" : "Vacancy list";
  async function toggle(job: Item) {
    if (pending) return;
    setPending(job.id);
    setError("");
    try {
      const { muted } = await patch<{ muted: boolean }>(
        "/hr/vacancies/" + job.id + "/visibility",
        { muted: !job.muted },
      );
      changed(job.id, muted);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending("");
    }
  }
  const entries = jobs.filter((j) =>
    j.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <Button
        variant="ghost"
        title={title}
        aria-label={title}
        onClick={() => {
          setQuery("");
          setError("");
          setOpen(true);
        }}
      >
        <ListFilter size={17} /> <span>{title}</span>
      </Button>
      <ModalPresence>
        {open && (
          <Modal
            title={title}
            className="rc-list-dialog"
            onClose={() => setOpen(false)}
          >
            <div className="modal-body">
              <p>
                {ru
                  ? "Только для вашего аккаунта. Отклики продолжат поступать."
                  : "Only affects your list. Applications will still arrive."}
              </p>
              <input
                type="search"
                autoFocus
                value={query}
                aria-label={ru ? "Поиск вакансий" : "Search vacancies"}
                placeholder={ru ? "Найти вакансию" : "Search vacancies"}
                onChange={(e) => setQuery(e.target.value)}
              />
              {error && <ErrorNotice>{error}</ErrorNotice>}
              <div className="rc-list-items">
                {!entries.length && (ru ? "Вакансии не найдены" : "No matches")}
                {entries.map((j) => (
                  <div key={j.id} data-muted={j.muted}>
                    <span>{j.name}</span>
                    <Button
                      variant="ghost"
                      busy={pending === j.id}
                      disabled={!!pending}
                      onClick={() => void toggle(j)}
                    >
                      {j.muted ? <Eye size={16} /> : <EyeOff size={16} />}
                      {j.muted
                        ? ru
                          ? "Вернуть"
                          : "Restore"
                        : ru
                          ? "Скрыть"
                          : "Hide"}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          </Modal>
        )}
      </ModalPresence>
    </>
  );
}
