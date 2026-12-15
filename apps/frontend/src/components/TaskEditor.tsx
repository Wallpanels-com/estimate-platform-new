import { useEffect, useRef, useState } from "react";
import {
  Bold,
  Italic,
  Underline,
  Link2,
  ImagePlus,
  Check,
  X,
  Unlink,
} from "lucide-react";
import { Schema, type Node as Doc, type Mark } from "prosemirror-model";
import { EditorState, Plugin } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { baseKeymap, toggleMark } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import { history, undo, redo } from "prosemirror-history";
import { Photos, validLink } from "./TaskContent";
import type { TaskDetailsInput, TextRun } from "../lib/employeePilot";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: {
      content: "text*",
      group: "block",
      parseDOM: [{ tag: "p" }, { tag: "div" }],
      toDOM: () => ["p", 0],
    },
    text: { group: "inline" },
  },
  marks: {
    bold: {
      parseDOM: [
        { tag: "strong" },
        { tag: "b" },
        {
          style: "font-weight",
          getAttrs: (v) => (/^(bold|[6-9]00)$/.test(String(v)) ? null : false),
        },
      ],
      toDOM: () => ["strong", 0],
    },
    italic: {
      parseDOM: [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }],
      toDOM: () => ["em", 0],
    },
    underline: {
      parseDOM: [{ tag: "u" }, { style: "text-decoration=underline" }],
      toDOM: () => ["u", 0],
    },
    link: {
      attrs: { href: {} },
      inclusive: false,
      parseDOM: [
        {
          tag: "a[href]",
          getAttrs: (e) => {
            const href = e.getAttribute("href") || "";
            return validLink(href) ? { href } : false;
          },
        },
      ],
      toDOM: (m) => [
        "a",
        { href: m.attrs.href, rel: "noopener noreferrer", target: "_blank" },
        0,
      ],
    },
  },
});
const styles = [
  ["bold", "Полужирный", Bold],
  ["italic", "Курсив", Italic],
  ["underline", "Подчёркнутый", Underline],
] as const;
function docFrom(lines: TextRun[][]) {
  return schema.node(
    "doc",
    null,
    (lines.length ? lines : [[]]).map((line) =>
      schema.node(
        "paragraph",
        null,
        line.map((run) => {
          const marks = styles.flatMap(([name]) =>
            run[name] ? [schema.mark(name)] : [],
          );
          if (run.href && validLink(run.href))
            marks.push(schema.mark("link", { href: run.href }));
          return schema.text(run.text, marks);
        }),
      ),
    ),
  );
}
function linesFrom(doc: Doc) {
  if (!doc.textContent.trim()) return [];
  const lines: TextRun[][] = [];
  doc.forEach((p) => {
    const line: TextRun[] = [];
    p.forEach((node) => {
      const run: TextRun = { text: node.textContent };
      for (const mark of node.marks) {
        if (mark.type.name === "link") run.href = mark.attrs.href;
        else run[mark.type.name as "bold" | "italic" | "underline"] = true;
      }
      line.push(run);
    });
    lines.push(line);
  });
  return lines;
}
function fits(doc: Doc) {
  let marks = 0,
    links = 0;
  doc.descendants((node) => {
    if (node.isText) {
      marks++;
      links +=
        node.marks.find((m) => m.type === schema.marks.link)?.attrs.href
          .length || 0;
    }
  });
  return (
    marks <= 600 &&
    links <= 20000 &&
    doc.childCount <= 250 &&
    doc.textContent.length + doc.childCount - 1 <= 5000
  );
}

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
    host = useRef<HTMLDivElement>(null),
    picker = useRef<HTMLInputElement>(null);
  const view = useRef<EditorView | null>(null);
  const current = useRef(details);
  const [marks, active] = useState<readonly Mark[]>([]);
  const [warning, warn] = useState(""),
    [drag, over] = useState(false),
    [busy, working] = useState(false);
  const [link, openLink] = useState<string | null>(null);
  const uploading = useRef(false);
  useEffect(() => {
    setProcessing(busy || link !== null);
  }, [setProcessing, busy, link]);
  function patch(fields: Partial<TaskDetailsInput>) {
    current.current = { ...current.current, ...fields };
    update(current.current);
  }
  function showLink() {
    const state = view.current?.state;
    if (!state) return;
    const { from, to, $from } = state.selection;
    let href =
      $from.marks().find((m) => m.type === schema.marks.link)?.attrs.href || "";
    state.doc.nodesBetween(from, to, (node) => {
      href ||=
        node.marks.find((m) => m.type === schema.marks.link)?.attrs.href || "";
    });
    const selected = state.doc.textBetween(from, to);
    openLink(href || (validLink(selected) ? selected : ""));
    warn("");
  }
  function applyLink(remove = false) {
    const v = view.current!;
    const { state } = v,
      { tr, selection } = state;
    let { from, to } = selection;
    const mark = schema.marks.link;
    const raw = link?.trim() || "";
    const url = /^[^:/\s]+\.[^:/\s]+/.test(raw) ? "https://" + raw : raw;
    if (!remove && (!validLink(url) || url.length > 2048)) {
      warn("Укажите ссылку вида https://example.com");
      return;
    }
    if (from === to) {
      const { $from } = selection;
      const existing = $from.marks().find((m) => m.type === mark);
      if (existing) {
        const start = $from.start();
        $from.parent.forEach((node, offset) => {
          if (
            existing.isInSet(node.marks) &&
            start + offset <= to &&
            start + offset + node.nodeSize >= from
          ) {
            from = Math.min(from, start + offset);
            to = Math.max(to, start + offset + node.nodeSize);
          }
        });
      } else if (!remove) {
        tr.insertText(url, from);
        to = from + url.length;
      }
    }
    tr.removeMark(from, to, mark);
    if (!remove) tr.addMark(from, to, mark.create({ href: url }));
    warn("");
    v.dispatch(tr);
    openLink(null);
    v.focus();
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
    const editor = new EditorView(host.current!, {
      state: EditorState.create({
        schema,
        doc: docFrom(current.current.description),
        plugins: [
          history(),
          keymap({
            "Mod-b": toggleMark(schema.marks.bold),
            "Mod-i": toggleMark(schema.marks.italic),
            "Mod-u": toggleMark(schema.marks.underline),
            "Mod-k": () => {
              showLink();
              return true;
            },
            "Mod-z": undo,
            "Mod-Shift-z": redo,
            "Mod-y": redo,
            "Shift-Enter": baseKeymap.Enter,
          }),
          keymap(baseKeymap),
          new Plugin({
            filterTransaction: (tr) => {
              if (!tr.docChanged || fits(tr.doc)) return true;
              warn("Сократите описание до 5 000 символов и 250 строк.");
              return false;
            },
          }),
        ],
      }),
      attributes: {
        role: "textbox",
        "aria-label": "Описание задачи",
        "aria-multiline": "true",
      },
      handleClick: (_, __, event) => {
        if ((event.target as HTMLElement).closest("a")) event.preventDefault();
        return false;
      },
      handlePaste: (v, e) => {
        const href = e.clipboardData?.getData("text/plain").trim();
        if (!href || !validLink(href) || href.length > 2048) return false;
        const { from, to } = v.state.selection;
        const tr = v.state.tr;
        if (from === to) tr.insertText(href);
        v.dispatch(
          tr.addMark(
            from,
            from === to ? from + href.length : to,
            schema.mark("link", { href }),
          ),
        );
        return true;
      },
      dispatchTransaction(this: EditorView, tr) {
        const next = this.state.apply(tr);
        this.updateState(next);
        const { from, to, $from } = next.selection;
        const selected = [...(next.storedMarks || $from.marks())];
        if (from !== to)
          next.doc.nodesBetween(from, to, (n) => {
            for (const m of n.marks) if (!m.isInSet(selected)) selected.push(m);
          });
        active(selected);
        if (tr.docChanged && this.state.doc === tr.doc) {
          warn("");
          patch({ description: linesFrom(next.doc) });
        }
      },
    });
    view.current = editor;
    return () => {
      form.removeEventListener("paste", paste, true);
      for (const type of ["drop", "dragover", "dragleave"] as const)
        form.removeEventListener(type, drop, true);
      editor.destroy();
      view.current = null;
    };
  }, []);
  const linked = marks.some((m) => m.type.name === "link");
  return (
    <div ref={root} className="task-editor">
      <div className="task-editor-label">Описание</div>
      <div className="task-compose" data-drag={drag}>
        <div
          role="group"
          aria-label="Форматирование"
          className="task-editor-tools"
        >
          {styles.map(([name, label, Icon]) => (
            <button
              key={name}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={marks.some((m) => m.type.name === name)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const v = view.current!;
                toggleMark(schema.marks[name])(v.state, v.dispatch);
                v.focus();
              }}
            >
              <Icon size={16} />
            </button>
          ))}
          <button
            type="button"
            title="Ссылка"
            aria-label="Ссылка"
            aria-pressed={linked || link !== null}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (link === null ? showLink() : openLink(null))}
          >
            <Link2 size={17} />
          </button>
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
        </div>
        {link !== null && (
          <div
            className="task-link"
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "Enter") applyLink();
                else {
                  openLink(null);
                  view.current?.focus();
                }
              }
            }}
          >
            <input
              autoFocus
              aria-label="Адрес ссылки"
              placeholder="https://"
              value={link}
              onChange={(e) => openLink(e.target.value)}
            />
            <button
              type="button"
              aria-label="Применить ссылку"
              onClick={() => applyLink()}
            >
              <Check size={16} />
            </button>
            {linked && (
              <button
                type="button"
                aria-label="Убрать ссылку"
                onClick={() => applyLink(true)}
              >
                <Unlink size={16} />
              </button>
            )}
            <button
              type="button"
              aria-label="Отмена ссылки"
              onClick={() => {
                openLink(null);
                warn("");
                view.current?.focus();
              }}
            >
              <X size={16} />
            </button>
          </div>
        )}
        <div
          ref={host}
          className="task-writing"
          data-empty={!details.description.length}
        />
        <Photos
          images={details.images}
          remove={(index) => {
            warn("");
            patch({ images: details.images.filter((_, i) => i !== index) });
          }}
        />
      </div>
      {warning && <p role="alert">{warning}</p>}
    </div>
  );
}
