import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { Bold, Italic, Underline, Link2, Check, X, Unlink } from "lucide-react";
import { Schema, type Node as Doc, type Mark } from "prosemirror-model";
import { EditorState, Plugin } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { baseKeymap, toggleMark } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import { history, undo, redo } from "prosemirror-history";
import { validLink } from "./TaskContent";
import type { TextRun } from "../lib/employeePilot";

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
function fits(doc: Doc, mail: boolean) {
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
    marks <= (mail ? 1500 : 600) &&
    links <= 20000 &&
    doc.childCount <= (mail ? 1000 : 250) &&
    doc.textContent.length + doc.childCount - 1 <= (mail ? 15000 : 5000)
  );
}

import type { ReactNode } from "react";
export default function RichTextEditor({
  value,
  onChange,
  mail = false,
  label,
  tools,
  children,
  drag = false,
  setLinkOpen,
}: {
  value: TextRun[][];
  onChange: (value: TextRun[][]) => void;
  mail?: boolean;
  label: string;
  tools?: ReactNode;
  children?: ReactNode;
  drag?: boolean;
  setLinkOpen: (state: boolean) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const [warning, warn] = useState("");
  const [link, openLink] = useState<string | null>(null);
  useEffect(() => {
    setLinkOpen(link !== null);
    return () => setLinkOpen(false);
  }, [link, setLinkOpen]);
  const view = useRef<EditorView | null>(null);
  const shown = useRef(value);
  // A server template or AI suggestion can arrive after the editor was mounted.
  // Keep the visible body and the send payload identical without moving the caret on edits.
  useLayoutEffect(() => {
    const v = view.current;
    if (!v || shown.current === value) return;
    shown.current = value;
    const doc = docFrom(value);
    if (v.state.doc.eq(doc)) return;
    v.updateState(
      EditorState.create({ schema, doc, plugins: v.state.plugins }),
    );
    active([]);
    openLink(null);
  }, [value]);
  const [marks, active] = useState<readonly Mark[]>([]);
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
  useEffect(() => {
    const editor = new EditorView(host.current!, {
      state: EditorState.create({
        schema,
        doc: docFrom(value),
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
              if (!tr.docChanged || fits(tr.doc, mail)) return true;
              warn(
                mail
                  ? "Сократите письмо до 15 000 символов или упростите оформление."
                  : "Сократите описание до 5 000 символов и 250 строк.",
              );
              return false;
            },
          }),
        ],
      }),
      attributes: {
        role: "textbox",
        "aria-label": label,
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
          shown.current = linesFrom(next.doc);
          change.current(shown.current);
        }
      },
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, []);
  const linked = marks.some((m) => m.type.name === "link");
  return (
    <div className="task-editor">
      <div className="task-editor-label">{mail ? label : "Описание"}</div>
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
          {tools}{" "}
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
        <div ref={host} className="task-writing" data-empty={!value.length} />
        {children}{" "}
      </div>
      {warning && <p role="alert">{warning}</p>}
    </div>
  );
}
