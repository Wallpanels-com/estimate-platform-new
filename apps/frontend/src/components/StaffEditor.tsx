import { StudioInput } from "../components/StudioDate";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { hrQuery } from "../lib/hrQuery";
import { Paperclip, Archive, ArchiveRestore, UserPlus, X } from "lucide-react";
import { useAuth } from "../lib/auth";
import { errorMessage, patch, post, request } from "../lib/api";
import { previewText, type PreviewRow } from "../lib/hrPreview";
import Select from "./Select";
import "./staff-editor.css";

export type Office = "main" | "miami";

type Hire = {
  id: string;
  name: string;
  status: string;
  email?: string;
  phone?: string;
  telegram_username?: string | null;
  location?: string;
};

export function HireCandidate({
  candidate,
  vacancy,
}: {
  candidate: Hire;
  vacancy: string;
}) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const allowed =
    candidate.status === "hired" &&
    !!user?.hr_preview_sections?.includes("employees") &&
    !!user?.hr_preview_sections?.includes("recruitment");
  const { data, isPending } = useQuery({
    queryKey: ["staff-hire", user?.id, candidate.id],
    queryFn: () =>
      request<{ office: Office | null }>(`/staff-office/hires/${candidate.id}`),
    enabled: allowed,
  });
  if (!allowed || isPending) return null;
  if (data?.office)
    return (
      <span className="roster-hired">
        {data.office === "miami" ? "В штате Майами" : "В штате"}
      </span>
    );
  const contact = [
    candidate.phone,
    candidate.telegram_username &&
      "@" + candidate.telegram_username.replace(/^@/, ""),
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <button
        type="button"
        className="roster-action"
        onClick={() => setOpen(true)}
      >
        <UserPlus size={16} />В сотрудники
      </button>
      {open && (
        <StaffEditor
          candidateId={candidate.id}
          seed={{
            name: candidate.name,
            email: candidate.email,
            location: candidate.location,
            phone: contact,
            title: vacancy,
          }}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

export function StaffEditor({
  office: initialOffice = "main",
  seed = {},
  candidateId,
  close,
  onCreated,
}: {
  onCreated?: () => void;
  office?: Office;
  seed?: PreviewRow;
  candidateId?: string;
  close: () => void;
}) {
  const { user } = useAuth();
  const client = useQueryClient();
  const ref = useRef<HTMLDialogElement>(null);
  const [office, setOffice] = useState<Office>(initialOffice);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const documents = useQuery({
    ...hrQuery(user?.id, "documents", user?.hr_preview_sections),
    enabled: !!user?.hr_preview_sections?.includes("documents"),
  });
  const updating = !!seed.staff_key;
  const miami = office === "miami";
  const archived = !!seed.archived;
  const status = previewText(seed.status).toLowerCase();
  const title = confirm
    ? archived
      ? "Восстановить сотрудника?"
      : "Перенести в архив?"
    : updating
      ? "Изменить данные"
      : candidateId
        ? "Перевести в сотрудники"
        : miami
          ? "Новый сотрудник Майами"
          : "Новый сотрудник";
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
    return () => dialog.close();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.stopPropagation();
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailure("");
    try {
      if (files.length && !confirm) {
        const form = new FormData();
        const data = Object.fromEntries(new FormData(e.currentTarget));
        const body = updating
          ? { version: seed.staff_version, stamp: seed.staff_stamp, data }
          : { candidate_id: candidateId, data };
        form.append("data", JSON.stringify(body));
        if (updating) form.append("key", String(seed.staff_key));
        files.forEach((file) => form.append("files", file));
        await request(
          `/staff-office/${office}/documents`,
          { method: "POST", body: form },
          180000,
        );
      } else if (updating) {
        await patch(`/staff-office/${office}/${seed.staff_key}`, {
          version: seed.staff_version,
          stamp: seed.staff_stamp,
          ...(confirm
            ? { archived: !archived }
            : { data: Object.fromEntries(new FormData(e.currentTarget)) }),
        });
      } else {
        await post(`/staff-office/${office}`, {
          candidate_id: candidateId,
          data: Object.fromEntries(new FormData(e.currentTarget)),
        });
      }
      if (candidateId)
        client.setQueryData(["staff-hire", user?.id, candidateId], { office });
      const sections = miami
        ? ["miami", "documents"]
        : ["employees", "overview", "documents"];
      await Promise.all(
        sections.map((section) =>
          client.invalidateQueries({
            queryKey: ["hr-preview", user?.id, section],
          }),
        ),
      );
      if (!updating) onCreated?.();
      close();
    } catch (err) {
      setFailure(errorMessage(err));
      setBusy(false);
    }
  }

  function field(
    key: string,
    label: string,
    type = "text",
    placeholder?: string,
  ) {
    return (
      <label>
        {label}
        <StudioInput
          type={type}
          name={key}
          defaultValue={previewText(seed[key])}
          required={key === "name" && !confirm}
          maxLength={key === "email" ? 320 : 240}
          placeholder={placeholder}
        />
      </label>
    );
  }

  return createPortal(
    <dialog
      className="roster-editor"
      ref={ref}
      aria-labelledby="roster-editor-title"
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.stopPropagation();
        e.preventDefault();
        if (!busy) close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <form onSubmit={submit}>
        <header>
          <h2 id="roster-editor-title">{title}</h2>
          <button
            type="button"
            aria-label="Закрыть"
            disabled={busy}
            onClick={close}
          >
            <X size={18} />
          </button>
        </header>
        {confirm && (
          <p className="roster-confirm">
            {previewText(seed.name)}
            <br />
            {archived
              ? "Карточка вернётся в список сотрудников."
              : "Карточка останется доступной в архиве. Доступ к сайту не изменится."}
          </p>
        )}
        <fieldset disabled={confirm || busy} hidden={confirm}>
          {candidateId && (
            <div className="roster-field">
              Реестр
              <Select
                aria-label="Реестр"
                value={office}
                onChange={(e) => setOffice(e.target.value as Office)}
              >
                <option value="main">Сотрудники</option>
                <option value="miami">Сотрудники Майами</option>
              </Select>
            </div>
          )}
          {field("name", "Имя и фамилия")}
          <div className="roster-field">
            Статус
            <Select
              aria-label="Статус сотрудника"
              name="status"
              defaultValue={
                updating
                  ? status.charAt(0).toUpperCase() + status.slice(1)
                  : "Active"
              }
            >
              <option value="Active">Работает</option>
              <option value="Paused">На паузе</option>
              <option value="Inactive">Не работает</option>
              <option value="">Не указан</option>
            </Select>
          </div>
          {field("department", "Отдел")}
          {field("title", "Должность")}
          {field("phone", "Телефон или Telegram", "text", "+1… или @ник")}
          {field("email", "Электронная почта", "email")}
          {field("location", miami ? "Штат" : "Местоположение")}
          {field("employment", miami ? "Тип" : "Занятость")}
          {field("start_date", "Дата выхода", "date")}
          {field("end_date", "Дата окончания", "date")}
          {field("working_hours", "Рабочее время")}
          {documents.data?.can_upload_files && (
            <div className="roster-docs">
              <input
                hidden
                ref={picker}
                type="file"
                multiple
                onChange={(e) => {
                  const chosen = Array.from(e.currentTarget.files || []);
                  e.currentTarget.value = "";
                  const next = files.concat(
                    chosen.filter(
                      (f) =>
                        !files.some(
                          (g) =>
                            g.name === f.name &&
                            g.size === f.size &&
                            g.lastModified === f.lastModified,
                        ),
                    ),
                  );
                  if (next.some((f) => !f.size || f.size > 25 * 1024 * 1024))
                    return setFailure(
                      "Выберите непустые файлы до 25 МБ каждый.",
                    );
                  if (next.reduce((n, f) => n + f.size, 0) >= 100 * 1024 * 1024)
                    return setFailure("Разделите загрузку на части до 100 МБ.");
                  setFailure("");
                  setFiles(next);
                }}
              />
              <div>
                <button
                  type="button"
                  className="roster-action"
                  onClick={() => picker.current?.click()}
                >
                  <Paperclip size={16} />
                  Прикрепить документы
                </button>
                <span>До 25 МБ на файл</span>
              </div>
              {files.map((file, i) => (
                <div key={i}>
                  <span>{file.name}</span>
                  <button
                    className="roster-action"
                    type="button"
                    aria-label={"Убрать " + file.name}
                    onClick={() => setFiles(files.filter((_, j) => j !== i))}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </fieldset>
        {failure && <p role="alert">{failure}</p>}
        <footer>
          {updating && !confirm && (
            <button
              type="button"
              className="roster-action roster-archive"
              disabled={busy}
              onClick={() => {
                setFailure("");
                setConfirm(true);
              }}
            >
              {archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
              {archived ? "Восстановить" : "В архив"}
            </button>
          )}
          <button
            type="button"
            className="roster-action"
            disabled={busy}
            onClick={() => {
              if (confirm) {
                setFailure("");
                setConfirm(false);
              } else close();
            }}
          >
            {confirm ? "Назад" : "Отмена"}
          </button>
          <button
            type="submit"
            className="roster-action roster-primary"
            disabled={busy}
          >
            {busy
              ? "Сохранение…"
              : confirm
                ? archived
                  ? "Восстановить"
                  : "В архив"
                : updating
                  ? "Сохранить"
                  : "Добавить"}
          </button>
        </footer>
      </form>
    </dialog>,
    document.body,
  );
}
