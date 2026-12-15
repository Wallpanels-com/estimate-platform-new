import { useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  FileText,
  FileImage,
  FileSpreadsheet,
  FolderOpen,
  Link2,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { hrQuery } from "../lib/hrQuery";
import { safePreviewUrl, type PreviewRow } from "../lib/hrPreview";
import { useAuth } from "../lib/auth";
import { request, errorMessage } from "../lib/api";
import { Dialog } from "./EmployeeRequestDialog";
import "./drive-documents.css";

type DriveFile = { id: string; name: string };
export function FolderLink({ row }: { row: PreviewRow }) {
  const url = safePreviewUrl(row.url);
  return url ? (
    <a
      className="hrp-button drive-folder"
      target="_blank"
      rel="noreferrer"
      href={url}
    >
      <FolderOpen size={16} />
      Папка документов
      <ArrowUpRight size={14} />
    </a>
  ) : null;
}

function FileIcon({ name }: { name: string }) {
  const ext = name.match(/\.([a-z0-9]{2,5})$/i)?.[1].toUpperCase();
  const image = ["JPEG", "JPG", "PNG", "WEBP", "JFIF", "HEIC"].includes(
    ext || "",
  );
  const sheet = ["XLS", "XLSX", "CSV"].includes(ext || "");
  const Icon = image ? FileImage : sheet ? FileSpreadsheet : FileText;
  return (
    <span
      className="drive-kind"
      data-type={image ? "image" : sheet ? "sheet" : ext}
    >
      <Icon size={27} strokeWidth={1.6} />
      {ext || "Файл"}
    </span>
  );
}

export function DriveDocuments({ row }: { row: PreviewRow }) {
  const [active, select] = useState<DriveFile | null>(null);
  const files: DriveFile[] = Array.isArray(row.drive_files)
    ? row.drive_files
    : [];
  const folder = safePreviewUrl(row.url)?.match(
    /^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)/,
  )?.[1];
  if (!files.length)
    return folder ? (
      <iframe
        className="drive-view"
        title="Файлы в Google Drive"
        referrerPolicy="no-referrer"
        src={
          "https://drive.google.com/embeddedfolderview?id=" + folder + "#grid"
        }
      />
    ) : (
      <p>Откройте документ по ссылке вверху.</p>
    );
  if (active) {
    const base =
      "https://drive.google.com/file/d/" + encodeURIComponent(active.id);
    return (
      <div className="drive-preview">
        <div className="drive-tools">
          <button className="hrp-text-button" onClick={() => select(null)}>
            <ArrowLeft size={16} />
            Все документы
          </button>
          <strong>{active.name}</strong>
          <a
            className="hrp-text-button"
            target="_blank"
            rel="noreferrer"
            href={base + "/view"}
          >
            Открыть в Drive
            <ArrowUpRight size={14} />
          </a>
        </div>
        <iframe
          className="drive-view"
          referrerPolicy="no-referrer"
          title={active.name}
          src={base + "/preview"}
        />
      </div>
    );
  }
  return (
    <div className="drive-files">
      {files.map((file) => (
        <button
          className="drive-file"
          key={file.id}
          onClick={() => select(file)}
          aria-label={file.name}
        >
          <FileIcon name={file.name} />
          <strong>{file.name}</strong>
        </button>
      ))}
    </div>
  );
}

export function StaffDocuments({ employee }: { employee: PreviewRow }) {
  const { user } = useAuth();
  const query = useQuery({
    ...hrQuery(user?.id, "documents", user?.hr_preview_sections),
    enabled:
      !!employee.source_id &&
      !!employee.source_row &&
      !!user?.hr_preview_sections?.includes("documents"),
  });
  if (!user?.hr_preview_sections?.includes("documents")) return null;
  const match = query.data?.rows.find(
    (r) =>
      r.source_id === employee.source_id &&
      r.source_tab === employee.source_tab &&
      r.source_row === employee.source_row &&
      r.employee_name === employee.name &&
      r.url,
  );
  return match ? (
    <section className="drive-staff">
      <div className="drive-tools">
        <h3>Документы</h3>
        <FolderLink row={match} />
      </div>
      <DriveDocuments key={String(match.url)} row={match} />
    </section>
  ) : null;
}

export function DocumentImport({ reload }: { reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [reader, setReader] = useState("");
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  let folders: Record<string, [string, string][]> = {};
  try {
    const data = JSON.parse(raw);
    if (
      data &&
      !Array.isArray(data) &&
      Object.values(data).every(Array.isArray)
    )
      folders = data;
  } catch {
    /* incomplete paste */
  }
  const count = Object.values(folders).flat().length;
  async function save() {
    setBusy(true);
    setError("");
    try {
      const result = await request<{
        folders: number;
        files: number;
        has_access: boolean;
      }>("/hr-preview/documents/index", {
        method: "POST",
        body: JSON.stringify({ reader, folders }),
      });
      setMessage(
        "Сохранено папок — " +
          result.folders +
          ", файлов — " +
          result.files +
          "." +
          (result.has_access ? "" : " У HR нет доступа к разделу «Документы»."),
      );
      setRaw("");
      reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="hrp-text-button"
        onClick={() => {
          setOpen(true);
          setMessage("");
          setError("");
        }}
      >
        <Link2 size={15} />
        Импорт ссылок
      </button>
      {open && (
        <Dialog
          title="Импорт ссылок из Google Drive"
          busy={busy}
          error={error}
          close={() => {
            setRaw("");
            setOpen(false);
          }}
        >
          {message ? (
            <p role="status">{message}</p>
          ) : (
            <div className="drive-import">
              <label>
                Логин HR в Estimate
                <input
                  value={reader}
                  autoComplete="off"
                  onChange={(e) => setReader(e.target.value)}
                />
              </label>
              <label>
                Список файлов Google Drive
                <textarea
                  rows={4}
                  spellCheck={false}
                  value={raw}
                  placeholder='{"ID папки": [["ID файла", "Название"]]}'
                  onChange={(e) => setRaw(e.target.value)}
                />
              </label>
              <span role="status">
                {count
                  ? "Папок — " +
                    Object.keys(folders).length +
                    ", файлов — " +
                    count
                  : raw
                    ? "Проверьте формат списка"
                    : "Новый список заменит предыдущий. Файлы останутся на Диске."}
              </span>
              <button
                type="button"
                className="roster-action roster-primary"
                disabled={busy || !reader.trim() || !count}
                onClick={() => void save()}
              >
                Сохранить список
              </button>
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}
