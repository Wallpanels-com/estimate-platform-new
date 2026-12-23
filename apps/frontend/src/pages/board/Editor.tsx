import { useEffect, useRef, useState } from "react";
import { X, Trash2 } from "lucide-react";
import Select from "../../components/Select";
import { CardIcons, cardIcon } from "./CardIcons";
import { Palette } from "./Panels";
import {
  paper,
  ink,
  type Category,
  type T,
  type Card,
  type Link,
} from "./graph";
import { Tool } from "./Parts";

export type Edit =
  | { kind: "card"; card: Card; parent?: string; fresh?: boolean }
  | { kind: "edge"; edge: Link; fresh?: boolean }
  | { kind: "new" | "rename" | "delete" | "help"; title: string };
export function Editor({
  edit,
  categories,
  t,
  cancel,
  save,
  remove,
}: {
  edit: Edit;
  categories: Category[];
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
  const Icon = card && cardIcon(card);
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
                "Дважды нажмите на поле, чтобы создать карточку, или на карточку, чтобы её изменить. Потяните точку на пустое место, чтобы добавить ветку. Перетащите на другую карточку, чтобы создать зависимость. Нажмите на линию, чтобы изменить её тип или подпись.",
                "Double-click the canvas to add a card or a card to edit it. Drag a dot to empty space to create a branch, or onto another card to create a dependency. Click a line to change its style or label.",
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
                <div className="mb-field">
                  {t("Статус", "Status")}
                  <Select
                    aria-label={t("Статус", "Status")}
                    value={draft.card.status ?? ""}
                    onChange={(e) =>
                      set({
                        ...draft,
                        card: {
                          ...draft.card,
                          status: e.target.value || undefined,
                        },
                      })
                    }
                    renderIcon={(id) => {
                      const cat = categories.find((s) => s.id === id);
                      return cat ? (
                        <i
                          className="mb-swatch"
                          style={{
                            background: paper[cat.color],
                            borderColor: ink[cat.color],
                          }}
                        />
                      ) : null;
                    }}
                  >
                    <option value="">{t("Без статуса", "No status")}</option>
                    {categories.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <CardIcons
                  card={draft.card}
                  t={t}
                  choose={(icon) =>
                    set({ ...draft, card: { ...draft.card, icon } })
                  }
                />
                {draft.card.status ? (
                  <div
                    className="mb-preview"
                    style={{
                      background:
                        paper[
                          categories.find((s) => s.id === draft.card.status)
                            ?.color ?? 2
                        ],
                      color:
                        ink[
                          categories.find((s) => s.id === draft.card.status)
                            ?.color ?? 2
                        ],
                    }}
                  >
                    {Icon && <Icon size={18} />}
                    {draft.card.title || t("Новая карточка", "New card")}
                  </div>
                ) : (
                  <Palette
                    t={t}
                    color={draft.card.color}
                    choose={(color) =>
                      set({ ...draft, card: { ...draft.card, color } })
                    }
                  />
                )}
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
