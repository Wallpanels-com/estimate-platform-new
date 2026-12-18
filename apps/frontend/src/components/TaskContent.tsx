import { ModalPresence } from "./ui";
import { useEffect, useState } from "react";
import { AlignLeft, Image as ImageIcon, X, RefreshCw } from "lucide-react";
import { authorizedBlob } from "../lib/api";
import type {
  EmployeeTask,
  TaskDetailsInput,
  TextRun,
} from "../lib/employeePilot";
import { Dialog } from "./EmployeeRequestDialog";
import "./task-content.css";

export function validLink(value: string) {
  try {
    const url = new URL(value);
    return (
      /^https?:\/\//i.test(value) &&
      !!url.hostname &&
      !url.username &&
      !url.password &&
      !/[\s\\]/.test(value)
    );
  } catch {
    return false;
  }
}

export function TaskHint({ task }: { task: EmployeeTask }) {
  if (!task.details) return null;
  const { description, images } = task.details;
  return description.length || images.length ? (
    <span className="task-hint">
      {description.length > 0 && (
        <AlignLeft size={15} aria-label="Есть описание" />
      )}
      {images.length > 0 && (
        <>
          <ImageIcon size={14} aria-label="Изображения" />
          {images.length}
        </>
      )}
    </span>
  ) : null;
}

function Photo({
  item,
  index,
  remove,
}: {
  item: TaskDetailsInput["images"][number];
  index: number;
  remove?: () => void;
}) {
  const [large, show] = useState(false);
  const [src, load] = useState(""),
    [attempt, retry] = useState(0),
    [failed, fail] = useState(false);
  const id = "id" in item ? item.id : "";
  useEffect(() => {
    if (!id) return;
    const ctrl = new AbortController();
    let url = "";
    fail(false);
    authorizedBlob("/employee-pilot/task-images/" + id, { signal: ctrl.signal })
      .then((blob) => {
        if (!ctrl.signal.aborted) {
          url = URL.createObjectURL(blob);
          load(url);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) fail(true);
      });
    return () => {
      ctrl.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, attempt]);
  const url = "data" in item ? "data:image/webp;base64," + item.data : src;
  const name = "Изображение " + (index + 1);
  return (
    <div className="task-thumb">
      <button
        type="button"
        className="task-open-image"
        aria-label={failed ? "Повторить загрузку" : name}
        disabled={!failed && !url}
        onClick={() => (failed ? retry((n) => n + 1) : show(true))}
      >
        {failed ? (
          <RefreshCw size={16} />
        ) : url ? (
          <img src={url} alt={name} />
        ) : (
          <ImageIcon size={20} />
        )}
      </button>
      {remove && (
        <button
          type="button"
          className="task-remove-image"
          aria-label={"Убрать изображение " + (index + 1)}
          onClick={remove}
        >
          <X size={15} />
        </button>
      )}
      <ModalPresence>
        {large && (
          <Dialog title={name} busy={false} error="" close={() => show(false)}>
            <img className="task-full-image" src={url} alt={name} />
          </Dialog>
        )}
      </ModalPresence>
    </div>
  );
}

export function Photos({
  images,
  remove,
}: {
  images: TaskDetailsInput["images"];
  remove?: (n: number) => void;
}) {
  if (!images.length) return null;
  return (
    <div className="task-photos">
      {images.map((item, i) => (
        <Photo
          key={"id" in item ? item.id : i + ":" + item.data.slice(-32)}
          item={item}
          index={i}
          remove={remove ? () => remove(i) : undefined}
        />
      ))}
    </div>
  );
}

export function TaskContent({ task }: { task: EmployeeTask }) {
  if (!task.details) return null;
  const { description, images } = task.details;
  if (!description.length && !images.length) return null;
  return (
    <div className="task-content">
      {description.length > 0 && <RichText description={description} />}
      <Photos images={images.map((id) => ({ id }))} />
    </div>
  );
}

export function RichText({ description }: { description: TextRun[][] }) {
  return (
    <div className="task-copy">
      {description.map((line, i) => (
        <p key={i}>
          {line.length === 0 ? (
            <br />
          ) : (
            line.map((run, j) => {
              const span = (
                <span
                  style={{
                    fontWeight: run.bold ? 650 : undefined,
                    fontStyle: run.italic ? "italic" : undefined,
                    textDecoration: run.underline ? "underline" : undefined,
                  }}
                >
                  {run.text}
                </span>
              );
              return run.href && validLink(run.href) ? (
                <a
                  key={j}
                  href={run.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {span}
                </a>
              ) : (
                <span key={j}>{span}</span>
              );
            })
          )}
        </p>
      ))}
    </div>
  );
}
