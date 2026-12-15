import { useEffect, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { Photos } from "./TaskContent";
import RichTextEditor from "./RichTextEditor";
import type { TaskDetailsInput } from "../lib/employeePilot";
async function compress(file: File) {
  if (
    !/^image\/(png|jpeg|webp|avif|bmp)$/i.test(file.type) ||
    file.size > 20 * 1024 * 1024
  )
    throw Error("Выберите JPG, PNG, WebP, AVIF или BMP до 20 МБ.");
  const img = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const ratio = Math.min(1, 2304 / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * ratio));
    canvas.height = Math.max(1, Math.round(img.height * ratio));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject()), "image/webp", 0.9),
    );
    if (blob.size > 3000000)
      throw Error("Изображение слишком большое. Уменьшите его размер.");
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = () => reject();
      reader.readAsDataURL(blob);
    });
  } finally {
    img.close();
  }
}

export default function TaskEditor({
  details,
  update,
  setProcessing,
}: {
  details: TaskDetailsInput;
  update: (value: TaskDetailsInput) => void;
  setProcessing: (value: boolean) => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    picker = useRef<HTMLInputElement>(null);

  const current = useRef(details);

  const [warning, warn] = useState(""),
    [drag, over] = useState(false),
    [busy, working] = useState(false);
  const [link, openLink] = useState(false);
  const uploading = useRef(false);
  useEffect(() => {
    setProcessing(busy || link);
  }, [setProcessing, busy, link]);
  function patch(fields: Partial<TaskDetailsInput>) {
    current.current = { ...current.current, ...fields };
    update(current.current);
  }
  async function add(files: File[]) {
    if (uploading.current || !files.length) return;
    if (files.length + current.current.images.length > 5) {
      warn("К задаче можно прикрепить до 5 изображений.");
      return;
    }
    warn("");
    uploading.current = true;
    working(true);

    try {
      const images = [];
      for (const file of files) images.push({ data: await compress(file) });
      if (root.current)
        patch({ images: [...current.current.images, ...images] });
    } catch (e) {
      warn(
        e instanceof Error && !(e instanceof DOMException)
          ? e.message
          : "Не удалось открыть изображение. Попробуйте другой файл.",
      );
    } finally {
      uploading.current = false;
      working(false);
    }
  }
  useEffect(() => {
    const form = root.current!.closest("form")!;
    function paste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) {
        e.preventDefault();
        e.stopPropagation();
        void add(files);
      }
    }
    function drop(e: DragEvent) {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      e.stopPropagation();
      over(e.type === "dragover");
      if (e.type === "drop") void add(Array.from(e.dataTransfer.files));
    }
    form.addEventListener("paste", paste, true);
    form.addEventListener("dragover", drop, true);
    form.addEventListener("drop", drop, true);
    form.addEventListener("dragleave", drop, true);
    return () => {
      form.removeEventListener("paste", paste, true);
      for (const type of ["drop", "dragover", "dragleave"] as const)
        form.removeEventListener(type, drop, true);
    };
  }, []);
  return (
    <div ref={root} className="task-editor">
      <RichTextEditor
        label="Описание задачи"
        value={details.description}
        onChange={(description) => patch({ description })}
        setLinkOpen={openLink}
        drag={drag}
        tools={
          <>
            <input
              ref={picker}
              type="file"
              hidden
              multiple
              accept="image/png,image/jpeg,image/webp,image/avif,image/bmp"
              onChange={(e) => {
                void add(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            <button
              type="button"
              className="task-pick"
              aria-label="Добавить изображения"
              disabled={busy || details.images.length >= 5}
              onClick={() => picker.current?.click()}
            >
              <ImagePlus size={16} />
              {busy ? "Подготовка…" : "Изображения"}
              <span>{details.images.length}/5</span>
            </button>
          </>
        }
      >
        <Photos
          images={details.images}
          remove={(index) => {
            warn("");
            patch({ images: details.images.filter((_, i) => i !== index) });
          }}
        />
      </RichTextEditor>
      {warning && <p role="alert">{warning}</p>}
    </div>
  );
}
