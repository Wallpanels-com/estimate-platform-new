import { useEffect, useRef, useState } from "react";
import { Check, X, Trash2 } from "lucide-react";
import { colors, type T, type Card, type Link } from "./graph";
import { Tool } from "./Parts";

export type Edit =
  | { kind: "card"; card: Card; parent?: string; fresh?: boolean }
  | { kind: "edge"; edge: Link; fresh?: boolean }
  | { kind: "new" | "rename" | "delete" | "help"; title: string };
export function Editor({
  edit,
  t,
  cancel,
  save,
  remove,
}: {
  edit: Edit;
  t: T;
  cancel: () => void;
  save: (result: Edit) => void;
  remove: (id: string) => void;
}) {
  const [draft, set] = useState(edit);
  const [error, warn] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector("input")?.select();
    return () => el.close();
  }, []);
  const card = draft.kind === "card" ? draft.card : null;
  const edge = draft.kind === "edge" ? draft.edge : null;
  const help = draft.kind === "help",
    deleting = draft.kind === "delete";
  const text =
    draft.kind === "card"
      ? draft.card.title
      : draft.kind === "edge"
        ? draft.edge.label
        : draft.title;
  const title = help
    ? t("Управление доской", "Board controls")
    : deleting
      ? t("Удалить карту?", "Delete map?")
      : draft.kind === "new"
        ? t("Новая карта", "New map")
        : draft.kind === "rename"
          ? t("Название карты", "Map title")
          : card
            ? edit.kind === "card" && edit.fresh
              ? t("Новая карточка", "New card")
              : t("Карточка", "Card")
            : t("Связь", "Connection");
  const names = [
    t("Графит", "Graphite"),
    t("Терракота", "Terracotta"),
    t("Синий", "Blue"),
    t("Шалфей", "Sage"),
    t("Сиреневый", "Lilac"),
    t("Охра", "Ochre"),
    t("Розовый", "Rose"),
  ];
  function update(v: string) {
    if (draft.kind === "card")
      set({ ...draft, card: { ...draft.card, title: v } });
    else if (draft.kind === "edge")
      set({ ...draft, edge: { ...draft.edge, label: v } });
    else set({ ...draft, title: v });
  }
  return (
    <dialog
      ref={ref}
      className="mb-dialog"
      aria-label={title}
      onCancel={cancel}
      onClick={(e) => {
        if (e.target === ref.current) cancel();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (edge || text.trim()) {
            try {
              save(draft);
            } catch (err) {
              warn((err as Error).message);
            }
          }
        }}
      >
        <div className="mb-line">
          <h2>{title}</h2>
          <Tool label={t("Закрыть", "Close")} click={cancel}>
            <X />
          </Tool>
        </div>
        {help ? (
          <div className="mb-help">
            {[
              [
                t("Ветка от выбранной карточки", "Child of selected card"),
                "Tab",
              ],
              [t("Карточка того же уровня", "Sibling"), "Enter"],
              [t("Редактировать", "Edit"), "F2"],
              [t("Отменить", "Undo"), "⌘ / Ctrl Z"],
              [t("Повторить", "Redo"), "⇧ ⌘ / Ctrl Z"],
              [t("Удалить выбранное", "Delete selection"), "Delete"],
              [t("Показать всю карту", "Fit view"), "0"],
            ].map(([name, key]) => (
              <div key={key}>
                <span>{name}</span>
                <kbd>{key}</kbd>
              </div>
            ))}
            <p>
              {t(
                "Дважды нажмите на поле, чтобы создать карточку, или на карточку, чтобы её изменить. Потяните за точку на краю карточки, чтобы провести связь. Нажмите на линию, чтобы изменить её тип или подпись.",
                "Double-click the canvas to add a card or a card to edit it. Drag from a dot on a card to connect it. Click a line to change its style or label.",
              )}
            </p>
          </div>
        ) : deleting ? (
          <p>
            «{text}»{" "}
            {t(
              "и все её карточки будут удалены.",
              "and all its cards will be deleted.",
            )}
          </p>
        ) : (
          <>
            <label>
              {edge ? t("Подпись", "Label") : t("Название", "Title")}
              <input
                value={text}
                maxLength={edge ? 60 : 120}
                placeholder={
                  edge
                    ? t("Например, после согласования", "e.g. After approval")
                    : t("Введите название", "Enter title")
                }
                onChange={(e) => update(e.target.value)}
              />
            </label>
            {draft.kind === "card" && (
              <>
                <label>
                  {t("Заметка", "Note")}
                  <textarea
                    rows={4}
                    maxLength={3000}
                    placeholder={t(
                      "Детали, задачи или ссылки",
                      "Details, tasks or links",
                    )}
                    value={draft.card.note}
                    onChange={(e) =>
                      set({
                        ...draft,
                        card: { ...draft.card, note: e.target.value },
                      })
                    }
                  />
                </label>
                <div className="mb-palette">
                  {colors.map((color, i) => (
                    <button
                      key={color}
                      type="button"
                      aria-pressed={i === draft.card.color}
                      aria-label={names[i]}
                      style={{ background: color }}
                      onClick={() =>
                        set({ ...draft, card: { ...draft.card, color: i } })
                      }
                    >
                      {i === draft.card.color && <Check size={16} />}
                    </button>
                  ))}
                </div>
              </>
            )}
            {draft.kind === "edge" && (
              <div className="mb-kinds">
                {(["branch", "dependency"] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={draft.edge.kind === kind}
                    onClick={() =>
                      set({ ...draft, edge: { ...draft.edge, kind } })
                    }
                  >
                    {kind === "branch"
                      ? t("Ветка", "Branch")
                      : t("Зависимость", "Dependency")}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {!help && (
          <footer>
            <div>
              {edit.kind === "edge" && !edit.fresh && (
                <Tool
                  label={t("Удалить связь", "Delete connection")}
                  click={() => remove(edit.edge.id)}
                >
                  <Trash2 />
                </Tool>
              )}
            </div>
            <button type="button" onClick={cancel}>
              {t("Отмена", "Cancel")}
            </button>
            <button className="mb-primary" disabled={!edge && !text.trim()}>
              {deleting ? t("Удалить", "Delete") : t("Сохранить", "Save")}
            </button>
          </footer>
        )}
      </form>
    </dialog>
  );
}
