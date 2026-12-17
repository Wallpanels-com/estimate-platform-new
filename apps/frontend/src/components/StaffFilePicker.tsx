import { useRef } from "react";
import { Paperclip, X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import "./staff-editor.css";

export function StaffFilePicker({
  files,
  setFiles,
  setFailure,
  busy = false,
  save,
}: {
  files: File[];
  setFiles: (files: File[]) => void;
  setFailure: (message: string) => void;
  busy?: boolean;
  save?: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const ru = useI18n().language === "ru";
  return (
    <div className="roster-docs">
      <input
        hidden
        ref={picker}
        type="file"
        disabled={busy}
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
              ru
                ? "Выберите непустые файлы до 25 МБ каждый."
                : "Select non-empty files up to 25 MB each.",
            );
          if (next.reduce((n, f) => n + f.size, 0) >= 100 * 1024 * 1024)
            return setFailure(
              ru
                ? "Разделите загрузку на части до 100 МБ."
                : "Upload less than 100 MB at a time.",
            );
          setFailure("");
          setFiles(next);
        }}
      />
      <div>
        <button
          type="button"
          disabled={busy}
          className="roster-action"
          onClick={() => picker.current?.click()}
        >
          <Paperclip size={16} />
          {ru ? "Прикрепить документы" : "Attach documents"}
        </button>
        <span>{ru ? "До 25 МБ на файл" : "25 MB per file"}</span>
      </div>
      {files.map((file, i) => (
        <div key={i}>
          <span>{file.name}</span>
          <button
            className="roster-action"
            type="button"
            disabled={busy}
            aria-label={(ru ? "Убрать " : "Remove ") + file.name}
            onClick={() => setFiles(files.filter((_, j) => j !== i))}
          >
            <X size={14} />
          </button>
        </div>
      ))}

      {save && files.length > 0 && (
        <button
          type="button"
          className="roster-action roster-primary"
          disabled={busy}
          onClick={save}
        >
          {busy
            ? ru
              ? "Загрузка…"
              : "Uploading…"
            : ru
              ? "Сохранить документы"
              : "Save documents"}
        </button>
      )}
    </div>
  );
}
