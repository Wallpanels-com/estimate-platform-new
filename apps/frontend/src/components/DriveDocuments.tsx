import { Loading } from "./PulseLoading";
import { ModalPresence } from "./ui";
import { useEffect, useRef, useState } from "react";
import {
  Download,
  ArrowLeft,
  ArrowUpRight,
  FileText,
  FileImage,
  FileSpreadsheet,
  FolderOpen,
  Link2,
} from "lucide-react";
import { StaffFilePicker } from "./StaffFilePicker";
import { useI18n } from "../lib/i18n";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { hrQuery } from "../lib/hrQuery";
import { safePreviewUrl, type PreviewRow } from "../lib/hrPreview";
import { useAuth } from "../lib/auth";
import {
  ApiError,
  request,
  authorizedBlob,
  download,
  errorMessage,
} from "../lib/api";
import { Dialog } from "./EmployeeRequestDialog";
import "./drive-documents.css";

type DriveFile = { id: string; name: string; local?: boolean };
function PrivatePreview({ file, back }: { file: DriveFile; back: () => void }) {
  const path = "/hr-preview/documents/files/" + encodeURIComponent(file.id);
  const [view, setView] = useState<{ mime: string; body: string }>();
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let url = "";
    authorizedBlob(path + "?preview=true", { signal: abort.signal })
      .then(async (blob) => {
        const mime = blob.type.split(";")[0];
        const text = mime === "text/plain" ? await blob.text() : "";
        if (abort.signal.aborted) return;
        if (
          [
            "application/pdf",
            "image/png",
            "image/jpeg",
            "image/webp",
            "image/gif",
          ].includes(mime)
        )
          url = URL.createObjectURL(blob);
        setView({ mime, body: url || text });
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setError("Не удалось открыть файл. Проверьте доступ.");
      });
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  return (
    <div className="drive-preview">
      <div className="drive-tools">
        <button className="hrp-text-button" onClick={back}>
          <ArrowLeft size={16} />
          Все документы
        </button>
        <strong>{file.name}</strong>
        <button
          className="hrp-text-button"
          onClick={() =>
            void download(path, file.name).catch(() =>
              setError("Не удалось скачать файл."),
            )
          }
        >
          <Download size={16} />
          Скачать
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!view ? (
        !error && <Loading layout="paper" />
      ) : view.mime === "text/plain" ? (
        <>
          <span>
            Предпросмотр текста
            {file.name.toLowerCase().endsWith(".xlsx") ? " · первый лист" : ""}
          </span>
          <pre className="drive-text">{view.body}</pre>
        </>
      ) : !view.body ? (
        <p>Скачайте файл, чтобы открыть его на устройстве.</p>
      ) : view.mime === "application/pdf" ? (
        <iframe className="drive-view" title={file.name} src={view.body} />
      ) : (
        <img className="drive-image" alt={file.name} src={view.body} />
      )}
    </div>
  );
}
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
      {ext === "GDOC" ? "Google Docs" : ext || "Файл"}
    </span>
  );
}

export function DriveDocuments({ row }: { row: PreviewRow }) {
  const [active, select] = useState<DriveFile | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) preview.current?.scrollIntoView?.({ block: "start" });
  }, [active]);
  const files: DriveFile[] = [
    ...(Array.isArray(row.local_files)
      ? row.local_files.map((f) => ({ ...f, local: true }))
      : []),
    ...(Array.isArray(row.drive_files) ? row.drive_files : []),
  ];
  const folder = safePreviewUrl(row.url)?.match(
    /^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)/,
  )?.[1];
  if (!files.length)
    return folder && row.office !== "miami" ? (
      <iframe
        className="drive-view"
        title="Файлы в Google Drive"
        referrerPolicy="no-referrer"
        src={
          "https://drive.google.com/embeddedfolderview?id=" + folder + "#grid"
        }
      />
    ) : (
      <p>
        {row.url && !folder
          ? "Откройте документ по ссылке вверху."
          : "Документов пока нет"}
      </p>
    );
  if (active?.local)
    return (
      <div ref={preview}>
        <PrivatePreview
          key={active.id}
          file={active}
          back={() => select(null)}
        />
      </div>
    );
  if (active) {
    const base =
      (active.name.endsWith(".gdoc")
        ? "https://docs.google.com/document/d/"
        : "https://drive.google.com/file/d/") + encodeURIComponent(active.id);
    return (
      <div ref={preview} className="drive-preview">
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

function AttachFiles({
  employee,
  miami,
}: {
  employee: PreviewRow;
  miami: boolean;
}) {
  const { user } = useAuth();
  const client = useQueryClient();
  const ru = useI18n().language === "ru";
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [saved, setSaved] = useState(false);
  async function upload() {
    if (!files.length || busy) return;
    const form = new FormData();
    form.append("key", String(employee.staff_key));
    form.append(
      "data",
      JSON.stringify({
        version: employee.staff_version,
        stamp: employee.staff_stamp,
      }),
    );
    files.forEach((file) => form.append("files", file));
    setBusy(true);
    setFailure("");
    try {
      await request(
        `/staff-office/${miami ? "miami" : "main"}/documents`,
        { method: "POST", body: form },
        180000,
      );
      setFiles([]);
      setSaved(true);
      await client.invalidateQueries({
        queryKey: ["hr-preview", user?.id, "documents"],
      });
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <StaffFilePicker
        files={files}
        setFiles={(next) => {
          setSaved(false);
          setFiles(next);
        }}
        setFailure={setFailure}
        busy={busy}
        save={upload}
      />
      {failure ? (
        <p role="alert">{failure}</p>
      ) : (
        saved && (
          <p role="status">{ru ? "Документы сохранены" : "Documents saved"}</p>
        )
      )}
    </>
  );
}

export function StaffDocuments({
  employee,
  miami,
}: {
  employee: PreviewRow;
  miami: boolean;
}) {
  const { user } = useAuth();
  const allowed = !!user?.hr_preview_sections?.includes("documents");
  const query = useQuery({
    ...hrQuery(user?.id, "documents", user?.hr_preview_sections, miami),
    enabled: allowed && !!employee.staff_key,
    refetchOnMount: "always",
  });
  if (!allowed || !employee.staff_key) return null;
  if (query.isLoading) return <Loading layout="files" />;
  if (query.error instanceof ApiError && query.error.status === 403)
    return null;
  if (query.isError)
    return (
      <div className="drive-staff" role="alert">
        Не удалось открыть документы.{" "}
        <button
          className="hrp-text-button"
          onClick={() => void query.refetch()}
        >
          Повторить
        </button>
      </div>
    );
  const match = query.data?.rows.find(
    (r) =>
      (!!employee.staff_key && r.staff_key === employee.staff_key) ||
      (!miami &&
        !query.data?.can_view_staff_files &&
        !r.staff_key &&
        employee.source_row &&
        r.source_id === employee.source_id &&
        r.source_tab === employee.source_tab &&
        r.source_row === employee.source_row &&
        r.employee_name === employee.name &&
        r.url),
  );
  if (!query.data?.can_view_staff_files && !match) return null;
  return (
    <section className="drive-staff">
      <div className="drive-tools">
        <h3>Документы</h3>
        {match && <FolderLink row={match} />}
      </div>
      {query.data?.can_upload_files && (
        <AttachFiles
          key={"attach-" + String(employee.staff_key)}
          employee={employee}
          miami={miami}
        />
      )}
      {match ? (
        <DriveDocuments key={String(employee.staff_key)} row={match} />
      ) : (
        <p>Документов пока нет</p>
      )}
    </section>
  );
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
        Обновить ссылки Google Диска
      </button>
      <ModalPresence>
        {open && (
          <Dialog
            title="Обновить ссылки Google Диска"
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
                  Список папок и файлов в формате JSON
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
                      : "Обновятся только ссылки. Файлы останутся на Google Диске."}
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
      </ModalPresence>
    </>
  );
}
