import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Modal, Button } from "./ui";
import { download, request } from "../lib/api";
import "./HRExport.css";

type Column = { key: string; label: string };
const basic = new Set([
  "name",
  "employee_name",
  "phone",
  "email",
  "telegram",
  "status",
  "vacancy",
  "title",
  "department",
  "created",
  "location",
  "channel",
]);
const contact = new Set(["name", "email", "phone", "telegram", "location"]);
const application = new Set([
  "vacancy",
  "status",
  "priority",
  "created",
  "source",
  "channel",
  "notes",
  "answers",
  "original",
]);
export function HRExport({
  url,
  filename,
  caption,
  close,
  ru = true,
  recruitment = false,
}: {
  url: string;
  filename: string;
  caption: string;
  close: () => void;
  ru?: boolean;
  recruitment?: boolean;
}) {
  const [fields, setFields] = useState<Column[]>([]);
  const [selected, select] = useState<Set<string>>(new Set());
  const [error, fail] = useState(false);
  const [busy, wait] = useState(false);
  const [attempt, retry] = useState(0);
  const endpoint = url + (url.includes("?") ? "&" : "?");
  useEffect(() => {
    const controller = new AbortController();
    fail(false);
    request<Column[]>(endpoint + "options=true", { signal: controller.signal })
      .then((items) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(items) || !items.length) throw Error();
        setFields(items);
        select(new Set(items.map((f) => f.key)));
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => controller.abort();
  }, [endpoint, attempt]);
  const all = fields.map((f) => f.key);
  const core = all.filter((k) => basic.has(k));
  const groups = recruitment
    ? [
        {
          label: ru ? "Контакты" : "Contacts",
          items: fields.filter((f) => contact.has(f.key)),
        },
        {
          label: ru ? "Отклик" : "Application",
          items: fields.filter((f) => application.has(f.key)),
        },
        {
          label: ru ? "Опыт и навыки" : "Experience and skills",
          items: fields.filter(
            (f) =>
              !contact.has(f.key) &&
              !application.has(f.key) &&
              !f.key.endsWith("_points") &&
              !["score", "coverage"].includes(f.key),
          ),
        },
        {
          label: ru ? "Оценка" : "Scores",
          items: fields.filter(
            (f) =>
              f.key.endsWith("_points") ||
              ["score", "coverage"].includes(f.key),
          ),
        },
      ]
    : [{ label: "", items: fields }];
  async function save() {
    if (!selected.size || busy) return;
    wait(true);
    fail(false);
    try {
      await download(
        endpoint +
          new URLSearchParams({
            columns: all.filter((k) => selected.has(k)).join(","),
          }),
        filename,
      );
      close();
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      title={ru ? "Экспорт в Excel" : "Export to Excel"}
      className="hr-export"
      description={<span>{caption}</span>}
      onClose={() => {
        if (!busy) close();
      }}
      dismissible={!busy}
    >
      {fields.length > 0 && (
        <div className="hr-export-bar">
          <button
            type="button"
            disabled={busy || selected.size === all.length}
            onClick={() => select(new Set(all))}
          >
            {ru ? "Выбрать все" : "Select all"}
          </button>
          {core.length > 0 && core.length < all.length && (
            <button
              type="button"
              disabled={busy}
              onClick={() => select(new Set(core))}
            >
              {ru ? "Основные" : "Essential"}
            </button>
          )}
          <button
            type="button"
            disabled={busy || !selected.size}
            onClick={() => select(new Set())}
          >
            {ru ? "Снять все" : "Clear all"}
          </button>
          <span aria-live="polite">
            {selected.size} / {all.length}
          </span>
        </div>
      )}
      <div className="modal-body">
        {!fields.length && !error && (
          <p role="status">{ru ? "Загрузка полей…" : "Loading fields…"}</p>
        )}
        {groups.map(
          (g) =>
            g.items.length > 0 && (
              <fieldset disabled={busy} key={g.label}>
                {g.label && <legend>{g.label}</legend>}
                <div className="hr-export-fields">
                  {g.items.map(({ key, label }) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={selected.has(key)}
                        onChange={() =>
                          select((prev) => {
                            const next = new Set(prev);
                            if (next.has(key)) next.delete(key);
                            else next.add(key);
                            return next;
                          })
                        }
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ),
        )}
        {["original", "answers", "notes", "source_fields"].some((k) =>
          selected.has(k),
        ) && (
          <p className="hr-export-hint">
            {ru
              ? "В тексте анкет и заметок могут встречаться контакты и ссылки, даже если их колонки отключены."
              : "Free text may include contacts and links even when their columns are off."}
          </p>
        )}
      </div>
      {error && (
        <div className="hr-export-error" role="alert">
          {ru ? "Не удалось загрузить данные." : "Could not load the data."}{" "}
          {!fields.length && (
            <button onClick={() => retry((n) => n + 1)}>
              {ru ? "Повторить" : "Retry"}
            </button>
          )}
        </div>
      )}
      <footer className="modal-footer">
        <Button disabled={busy} onClick={close}>
          {ru ? "Отмена" : "Cancel"}
        </Button>
        <Button
          variant="primary"
          busy={busy}
          disabled={!selected.size}
          onClick={() => void save()}
        >
          <Download size={16} />
          {ru ? "Скачать Excel" : "Download Excel"}
        </Button>
      </footer>
    </Modal>
  );
}
