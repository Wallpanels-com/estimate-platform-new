import { useEffect, useState, useRef, type ReactNode } from "react";
import {
  Pencil,
  Trash2,
  X,
  Plus,
  Check,
  UserPlus,
  UserMinus,
} from "lucide-react";
import { request } from "../../lib/api";
import { endpoint } from "./useBoard";
import { type Category, type T, type MindMap, uid, paper, ink } from "./graph";
import { Tool } from "./Parts";

export function Palette({
  t,
  color,
  choose,
}: {
  t: T;
  color: number;
  choose: (v: number) => void;
}) {
  const names = [
    t("Графит", "Graphite"),
    t("Терракота", "Terracotta"),
    t("Синий", "Blue"),
    t("Шалфей", "Sage"),
    t("Сиреневый", "Lilac"),
    t("Охра", "Ochre"),
    t("Розовый", "Rose"),
  ];
  return (
    <div className="mb-palette">
      {paper.map((v, i) => (
        <button
          key={i}
          type="button"
          aria-pressed={color === i}
          aria-label={names[i]}
          title={names[i]}
          style={{ background: v, color: ink[i] }}
          onClick={() => choose(i)}
        >
          {i === color && <Check size={16} />}
        </button>
      ))}
    </div>
  );
}
function Panel({
  title,
  t,
  close,
  children,
}: {
  title: string;
  t: T;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className="mb-dialog mb-panel"
      ref={ref}
      onCancel={close}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="mb-panel-body">
        <div className="mb-line">
          <h2>{title}</h2>
          <Tool label={t("Закрыть", "Close")} click={close}>
            <X />
          </Tool>
        </div>
        {children}
      </div>
    </dialog>
  );
}
type Props = { t: T; close: () => void; m: MindMap };
export function Categories({
  t,
  close,
  m,
  items,
  commit,
}: Props & { items: Category[]; commit: (v: MindMap) => void }) {
  const [draft, set] = useState<Category | null>(null),
    [del, ask] = useState<Category | null>(null);
  const duplicate =
    draft &&
    items.some(
      (s) =>
        s.id !== draft.id &&
        s.name.trim().toLowerCase() === draft.name.trim().toLowerCase(),
    );
  const used = (id: string) => m.cards.filter((c) => c.status === id).length;
  const change = (list: Category[]) =>
    commit({
      ...m,
      statuses: list,
      cards: m.cards.map((c) =>
        c.status && !list.some((s) => s.id === c.status)
          ? { ...c, status: undefined, color: 2 }
          : c,
      ),
    });
  return (
    <Panel title={t("Статусы карты", "Map statuses")} t={t} close={close}>
      {del ? (
        <>
          <p>
            {t("Удалить статус", "Remove status")} «{del.name}»?{" "}
            {t(
              "Карточки останутся без статуса",
              "Cards will remain without a status",
            )}{" "}
            ({used(del.id)}).
          </p>
          <footer>
            <button onClick={() => ask(null)}>{t("Отмена", "Cancel")}</button>
            <button
              className="mb-primary"
              onClick={() => {
                change(items.filter((s) => s.id !== del.id));
                ask(null);
              }}
            >
              {t("Удалить", "Delete")}
            </button>
          </footer>
        </>
      ) : draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.name.trim() || duplicate) return;
            const s = { ...draft, name: draft.name.trim() };
            change(
              s.id
                ? items.map((x) => (x.id === s.id ? s : x))
                : [...items, { ...s, id: uid() }],
            );
            set(null);
          }}
        >
          <label>
            {t("Название статуса", "Status name")}
            <input
              autoFocus
              maxLength={32}
              value={draft.name}
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
          </label>
          <Palette
            color={draft.color}
            t={t}
            choose={(color) => set({ ...draft, color })}
          />
          <div
            className="mb-preview"
            style={{ background: paper[draft.color], color: ink[draft.color] }}
          >
            {draft.name || t("Новый статус", "New status")}
          </div>
          {duplicate && (
            <p role="alert">
              {t("Такой статус уже есть", "Status already exists")}
            </p>
          )}
          <footer>
            <button type="button" onClick={() => set(null)}>
              {t("Отмена", "Cancel")}
            </button>
            <button
              className="mb-primary"
              disabled={!!duplicate || !draft.name.trim()}
            >
              {t("Сохранить", "Save")}
            </button>
          </footer>
        </form>
      ) : (
        <>
          <div className="mb-list">
            {items.map((s) => (
              <div key={s.id} className="mb-person">
                <button
                  className="mb-badge"
                  style={{ background: paper[s.color], color: ink[s.color] }}
                  onClick={() => set(s)}
                >
                  {s.name}
                </button>
                <small>{used(s.id)}</small>
                <Tool
                  label={t("Изменить", "Edit") + " " + s.name}
                  click={() => set(s)}
                >
                  <Pencil />
                </Tool>
                <Tool
                  label={t("Удалить", "Delete") + " " + s.name}
                  click={() => ask(s)}
                >
                  <Trash2 />
                </Tool>
              </div>
            ))}
          </div>
          <button
            className="mb-primary"
            disabled={items.length >= 40}
            onClick={() => set({ id: "", name: "", color: 2 })}
          >
            <Plus />
            {t("Добавить статус", "Add status")}
          </button>
        </>
      )}
    </Panel>
  );
}

type Person = { id: string; name: string; selected: boolean; enabled: boolean };
export function Members({
  m,
  t,
  close,
  refresh,
}: Props & { refresh: () => void }) {
  const [people, set] = useState<Person[]>([]),
    [query, search] = useState(""),
    [error, warn] = useState(false),
    [busy, wait] = useState(true);
  const url = endpoint + "/maps/" + m.id + "/members";
  useEffect(() => {
    request<Person[]>(url)
      .then(set)
      .catch(() => warn(true))
      .finally(() => wait(false));
  }, [url]);
  async function toggle(p: Person) {
    wait(true);
    warn(false);
    try {
      await request(url + "/" + p.id, {
        method: p.selected ? "DELETE" : "PUT",
      });
      set(
        people.map((v) =>
          v.id === p.id ? { ...v, selected: !v.selected } : v,
        ),
      );
      refresh();
    } catch {
      warn(true);
    } finally {
      wait(false);
    }
  }
  const shown = people
    .filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort(
      (a, b) =>
        Number(b.selected) - Number(a.selected) ||
        Number(b.enabled) - Number(a.enabled),
    );
  return (
    <Panel title={t("Поделиться картой", "Share map")} t={t} close={close}>
      <p>
        <strong>«{m.title}»</strong><br />
        {t(
          "Участники смогут редактировать карту и оставлять комментарии.",
          "Participants can edit and comment on this map.",
        )}
      </p>
      <input
        type="search"
        placeholder={t("Найти сотрудника", "Search people")}
        aria-label={t("Найти сотрудника", "Search people")}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {error && (
        <p role="alert">
          {t(
            "Не удалось обновить список. Откройте его снова.",
            "Unable to update members. Reopen this list.",
          )}
        </p>
      )}
      <div className="mb-list" aria-busy={busy}>
        {!shown.length && !busy && !error && (
          <p>{t("Нет подходящих сотрудников", "No matching people")}</p>
        )}
        {shown.map((p) => (
          <div key={p.id} className="mb-person">
            <span className="mb-avatar">
              {p.name
                .split(/\s+/)
                .slice(0, 2)
                .map((x) => x[0])
                .join("")}
            </span>
            <div>
              {p.name}
              <small>
                {!p.enabled
                  ? t(
                      "Нужен доступ к странице «Доска»",
                      "Board page access required",
                    )
                  : p.selected
                    ? t("Может редактировать", "Can edit")
                    : ""}
              </small>
            </div>
            {(p.enabled || p.selected) && (
              <button
                disabled={busy}
                aria-label={
                  (p.selected
                    ? t("Отозвать доступ", "Revoke access")
                    : t("Пригласить", "Invite")) +
                  " " +
                  p.name
                }
                onClick={() => toggle(p)}
              >
                {p.selected ? <UserMinus size={16} /> : <UserPlus size={16} />}
                {p.selected ? t("Убрать", "Remove") : t("Добавить", "Add")}
              </button>
            )}
          </div>
        ))}
      </div>
    </Panel>
  );
}
