import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Download,
  Upload,
  Mail,
  PenLine,
  Bell,
  Trash2,
  Check,
  FolderOpen,
} from "lucide-react";
import SignaturePad from "signature_pad";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import {
  authorizedBlob,
  request,
  post,
  errorMessage,
  download,
} from "../lib/api";
import { Modal, Loading, ErrorNotice } from "./ui";
import { WorkspaceTabs } from "./WorkspaceTabs";
import Select from "./Select";
import "./corporate.css";

type Box = {
  key: string;
  x: number;
  y: number;
  page: number;
  width: number;
  height: number;
};
type Row = {
  id: string;
  title: string;
  family: string;
  revision: number;
  category: string;
  status: string;
  unseen: boolean;
  name?: string;
  email?: string;
  updated?: string;
  reminder?: boolean;
};
type Item = Row & {
  fields: Box[];
  sizes: [number, number][];
  sha?: string;
  signedSha?: string;
  history: { at: string; actor: string; action: string; reason?: string }[];
};
type Person = {
  id: string;
  email: string;
  name: string;
  start: string;
  role: string;
};
type Library = { items: Row[]; people: Person[] };
const tasks = ["pending", "viewed"];
const code = [
  "name",
  "date",
  "role",
  "start",
  "trialUSD",
  "monthlyUSD",
  "signature",
  "signedDate",
];
const date = () => new Date().toISOString().slice(0, 10);
const standard = ["Offer", "NDA", "Non-solicitation"];
function useWords() {
  const ru = useI18n().language === "ru";
  const word = (a: string, b: string) => (ru ? a : b);
  const words: Record<string, string> = ru
    ? {
        name: "Имя и фамилия",
        date: "Дата оффера",
        role: "Должность",
        start: "Начало работы",
        trialUSD: "На испытательный срок, $ / мес.",
        monthlyUSD: "После испытания, $ / мес.",
        signature: "Подпись",
        signedDate: "Дата подписи",
        template: "Шаблон",
        draft: "Подготовлен",
        pending: "На подпись",
        viewed: "Просмотрен",
        signed: "Подписан",
        declined: "Отклонён",
        upload: "Файл загружен",
        revision: "Версия сохранена",
        prepare: "Подготовлен",
        assign: "Назначен",
        view: "Открыт",
        sign: "Подписан",
        decline: "Отказ",
        remind: "Напоминание",
        sending: "Попытка отправки",
        email: "Передан почте",
        ack: "Уведомление прочитано",
      }
    : {
        name: "Full name",
        date: "Offer date",
        role: "Position",
        start: "Start date",
        trialUSD: "Trial, USD / month",
        monthlyUSD: "Regular, USD / month",
        signature: "Signature",
        signedDate: "Signature date",
        template: "Template",
        draft: "Prepared",
        pending: "Pending",
        viewed: "Viewed",
        signed: "Signed",
        declined: "Declined",
        upload: "Uploaded",
        revision: "New version",
        prepare: "Prepared",
        assign: "Assigned",
        view: "Opened",
        sign: "Signed",
        decline: "Declined",
        remind: "Reminder",
        sending: "Delivery attempt",
        email: "Sent to mailbox",
        ack: "Acknowledged",
      };
  return { word, label: (s: string) => words[s] || s };
}
export default function CorporateDocuments({
  mine = false,
}: {
  mine?: boolean;
}) {
  const { word, label } = useWords(),
    { user } = useAuth(),
    client = useQueryClient(),
    location = useLocation();
  const base = "/corporate/" + (mine ? "mine" : "hr");
  const [library, tab] = useState(!mine && !location.state?.email),
    [search, find] = useState<string>(location.state?.email || ""),
    [group, filter] = useState(""),
    [versions, toggle] = useState(false);
  const [current, open] = useState<Item>(),
    [pack, choose] = useState<Item[]>([]),
    [batch, setBatch] = useState<Item[]>([]);
  const [values, fill] = useState<Record<string, string>>({ date: date() }),
    [people, select] = useState<string[]>([]);
  const [busy, wait] = useState(false),
    [err, fail] = useState(""),
    [message, notify] = useState("");
  const upload = useRef<HTMLInputElement>(null);
  const q = useQuery({
    queryKey: ["corporate", user?.id, mine],
    queryFn: () => request<Library>(base + "/list"),
    retry: false,
    refetchInterval: 60000,
  });
  const data = q.data || { items: [], people: [] };
  const groups = [
    ...new Set(
      data.items
        .filter((r) => (r.status === "template") === library)
        .map((r) => (library ? r.category : r.status)),
    ),
  ];
  const rows = data.items.filter(
    (r) =>
      (r.status === "template") === library &&
      (library
        ? !group || r.category === group
        : !group || r.status === group) &&
      (versions ||
        !library ||
        !data.items.some(
          (z) =>
            z.status === "template" &&
            z.family === r.family &&
            z.revision > r.revision,
        )) &&
      [r.title, r.name, r.email, r.category]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const pending = tasks.includes(current?.status || "");
  const selected = [
    ...new Set(pack.flatMap((r) => r.fields.map((f) => f.key))),
  ].filter((k) => !["signature", "signedDate"].includes(k));
  const title = word("Корпоративные документы", "Corporate documents");
  function refresh() {
    void client.invalidateQueries({ queryKey: ["corporate"] });
    void client.invalidateQueries({ queryKey: ["corporate-badge"] });
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    wait(true);
    fail("");
    notify("");
    try {
      await fn();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  function change(next: boolean) {
    tab(next);
    filter("");
    find("");
    fail("");
  }
  const get = (r: Row) => request<Item>(base + "/item/" + r.id);
  function assign(ids: string[]) {
    return run(async () => {
      await post(base + "/assign", { ids });
      open(undefined);
      choose([]);
      setBatch([]);
      change(false);
      refresh();
      notify(
        word("Задача появилась в личном кабинете", "Assigned to workspace"),
      );
    });
  }
  function action(action: string, extra: object = {}) {
    return run(async () => {
      const item = await post<Item>(base + "/item/" + current!.id + "/action", {
        action,
        ...extra,
      });
      open(item);
      refresh();
      if (action === "email" || action === "remind") notify(label(action));
    });
  }
  function add(r: Row) {
    void run(async () => {
      if (pack.some((p) => p.id === r.id)) {
        choose(pack.filter((p) => p.id !== r.id));
        return;
      }
      const item = await get(r);
      if (!item.fields.some((f) => f.key === "signature")) {
        open(item);
        return;
      }
      choose([...pack.filter((p) => p.family !== r.family), item]);
      if (!people.length && data.people.length === 1) {
        const p = data.people[0];
        select([p.id]);
        fill({ date: date(), role: p.role, name: p.name, start: p.start });
      }
    });
  }
  const notices = (
    <>
      {err && <div role="alert">{err}</div>}
      {message && <div role="status">{message}</div>}
    </>
  );
  return (
    <section className="corp">
      {!mine && <WorkspaceTabs />}
      <div className="co-head">
        <h2>{title}</h2>
        {!mine && (
          <>
            <input
              hidden
              ref={upload}
              type="file"
              accept="application/pdf"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file)
                  void run(async () => {
                    const form = new FormData();
                    form.append("document", file);
                    const item = await request<Item>(base + "/upload", {
                      method: "POST",
                      body: form,
                    });
                    change(true);
                    open(item);
                    refresh();
                  });
              }}
            />
            <button
              className="co-primary"
              onClick={() => upload.current?.click()}
              disabled={busy}
            >
              <Upload />
              {word("Загрузить PDF", "Upload PDF")}
            </button>
          </>
        )}
      </div>
      {!mine && (
        <div className="co-nav">
          <button aria-pressed={library} onClick={() => change(true)}>
            {word("Шаблоны", "Templates")}
          </button>
          <button aria-pressed={!library} onClick={() => change(false)}>
            {word("Документы сотрудников", "Employee documents")}
          </button>
        </div>
      )}
      {!current && notices}
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice>{errorMessage(q.error)}</ErrorNotice>
      ) : (
        <div className={"co-frame" + (library ? " co-two" : "")}>
          <div className="co-panel">
            <div className="co-line">
              <input
                type="search"
                aria-label={word("Поиск", "Search")}
                placeholder={word("Найти документ", "Find a document")}
                value={search}
                onChange={(e) => find(e.target.value)}
              />
              <Select
                value={group}
                aria-label={word("Фильтр", "Filter")}
                onChange={(e) => filter(e.target.value)}
              >
                <option value="">
                  {library
                    ? word("Все категории", "All categories")
                    : word("Все статусы", "All statuses")}
                </option>
                {groups.map((k) => (
                  <option key={k} value={k}>
                    {library ? k : label(k)}
                  </option>
                ))}
              </Select>
              {library && (
                <label>
                  <input
                    type="checkbox"
                    checked={versions}
                    onChange={() => toggle(!versions)}
                  />
                  {word("Все версии", "All versions")}
                </label>
              )}
            </div>
            {rows.map((r) => (
              <div key={r.id} className="co-row">
                {library && r.family !== "W-8BEN" && (
                  <input
                    disabled={busy}
                    aria-label={word("В комплект ", "Include ") + r.title}
                    type="checkbox"
                    checked={pack.some((p) => p.id === r.id)}
                    onChange={() => add(r)}
                  />
                )}
                <button
                  className="co-open"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      setBatch([]);
                      open(await get(r));
                    })
                  }
                >
                  <FileText />
                  <span>
                    <strong>{r.title}</strong>
                    {r.reminder && (
                      <small>
                        <Bell />{" "}
                        {word("Напоминание о подписи", "Signature reminder")}
                      </small>
                    )}
                    <small>
                      {r.name || r.category}　v{r.revision}
                      {r.updated
                        ? "　" + new Date(r.updated).toLocaleDateString()
                        : ""}
                    </small>
                  </span>
                  {!library && (
                    <b data-state={r.status}>
                      {r.unseen && !mine ? "● " : ""}
                      {label(r.status)}
                    </b>
                  )}
                  <ChevronRight />
                </button>
              </div>
            ))}
            {!rows.length && (
              <p>
                {word(
                  "Нет документов по выбранным условиям",
                  "No matching documents",
                )}
              </p>
            )}
          </div>
          {library && (
            <aside className="co-panel">
              <h3>{word("Подготовить комплект", "Prepare a packet")}</h3>
              <p>
                {word(
                  "Отметьте шаблоны в списке. В тестовом режиме документы доступны только вам.",
                  "Select templates from the list. Only your own account is available during the trial.",
                )}
              </p>
              {pack.map((r) => (
                <div className="co-line" key={r.id}>
                  <Check />
                  {r.title}
                  <button
                    onClick={() => add(r)}
                    aria-label={word("Убрать", "Remove")}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
              {!!pack.length && (
                <div className="co-fields">
                  {data.people.map((p) => (
                    <label key={p.id}>
                      <input
                        type="checkbox"
                        checked={people.includes(p.id)}
                        onChange={(e) => {
                          select(
                            e.target.checked
                              ? [...people, p.id]
                              : people.filter((k) => k !== p.id),
                          );
                          if (e.target.checked)
                            fill({
                              ...values,
                              name: p.name,
                              role: p.role,
                              start: p.start,
                            });
                        }}
                      />
                      {p.email}
                    </label>
                  ))}
                  {selected.map((k) => (
                    <label key={k}>
                      {label(k)}
                      <input
                        value={values[k] || ""}
                        onChange={(e) =>
                          fill({ ...values, [k]: e.target.value })
                        }
                        maxLength={150}
                      />
                    </label>
                  ))}
                  <p>
                    {word(
                      "Проверьте ФИО, условия и применимость положений о Флориде. Подпись компании оформляется отдельно.",
                      "Verify legal name, terms and Florida provisions. Company countersignature is separate.",
                    )}
                  </p>
                  <button
                    className="co-primary"
                    disabled={
                      busy ||
                      !people.length ||
                      selected.some((k) => !values[k]?.trim())
                    }
                    onClick={() =>
                      run(async () => {
                        const result = await post<Item[]>(base + "/prepare", {
                          templates: pack.map((p) => p.id),
                          recipients: people,
                          values,
                        });
                        setBatch(result);
                        open(result[0]);
                        refresh();
                      })
                    }
                  >
                    <FolderOpen />
                    {word("Подготовить и проверить", "Prepare and review")}
                  </button>
                </div>
              )}
            </aside>
          )}
        </div>
      )}
      {current && (
        <Modal
          wide
          title={current.title}
          className="co-modal"
          onClose={() => {
            if (!busy) {
              open(undefined);
              fail("");
              setBatch([]);
            }
          }}
          dismissible={!busy}
        >
          <div className="corp">
            <div className="co-review">
              <Viewer
                key={current.id + current.status}
                item={current}
                base={base}
                busy={busy}
                fail={fail}
                onView={() => {
                  if (mine && current.status === "pending") void action("view");
                }}
                save={(payload) =>
                  run(async () => {
                    const r = await post<Item>(
                      base + "/item/" + current.id + "/revision",
                      payload,
                    );
                    open(r);
                    choose(pack.filter((p) => p.family !== r.family));
                    refresh();
                  })
                }
              >
                {notices}
                {batch.length > 1 && (
                  <div className="co-line">
                    {batch.map((r, i) => (
                      <button
                        key={r.id}
                        aria-pressed={r.id === current.id}
                        title={r.title}
                        onClick={() => open(r)}
                      >
                        {i + 1}
                      </button>
                    ))}
                  </div>
                )}
                <div className="co-line">
                  <b data-state={current.status}>{label(current.status)}</b>v
                  {current.revision}
                </div>
                {current.name && (
                  <p>
                    {current.name}
                    <br />
                    {current.email}
                  </p>
                )}
                {current.family === "W-8BEN" && (
                  <p>
                    {word(
                      "Скачайте оригинал IRS и оформите по инструкции к форме. Графическая подпись отключена.",
                      "Download and complete the original IRS form per its instructions. Drawn signing is disabled.",
                    )}
                  </p>
                )}
                {!mine && current.status === "draft" && (
                  <button
                    className="co-primary"
                    disabled={busy}
                    onClick={() =>
                      assign(
                        batch.length ? batch.map((b) => b.id) : [current.id],
                      )
                    }
                  >
                    <PenLine />
                    {word("Назначить на подпись", "Assign for signature")} (
                    {batch.length || 1})
                  </button>
                )}
                {!mine &&
                  current.status === "template" &&
                  current.fields.some((f) => f.key === "signature") && (
                    <button
                      className="co-primary"
                      onClick={() => {
                        add(current);
                        open(undefined);
                      }}
                    >
                      {pack.some((p) => p.id === current.id)
                        ? word("Убрать из комплекта", "Remove from packet")
                        : word("В комплект", "Include in packet")}
                    </button>
                  )}
                {mine && pending && current.status === "viewed" && (
                  <Signing
                    disabled={busy}
                    perform={action}
                    sha={current.sha!}
                  />
                )}
                {!mine && pending && (
                  <button disabled={busy} onClick={() => action("remind")}>
                    <Bell />
                    {word("Напомнить в кабинете", "Remind in workspace")}
                  </button>
                )}
                {!mine && current.email && current.status !== "declined" && (
                  <ConfirmEmail
                    email={current.email}
                    disabled={busy}
                    send={() => action("email")}
                  />
                )}
                {!mine && current.unseen && (
                  <button disabled={busy} onClick={() => action("ack")}>
                    <Check />
                    {word("Отметить прочитанным", "Mark as read")}
                  </button>
                )}
                <div className="co-line">
                  {[
                    "original",
                    ...(current.signedSha ? ["signed"] : []),
                    ...(current.status === "template" &&
                    current.family !== "W-8BEN"
                      ? ["source"]
                      : []),
                  ].map((mode) => {
                    const ext =
                      mode === "source" && standard.includes(current.family)
                        ? "docx"
                        : "pdf";
                    return (
                      <button
                        key={mode}
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await download(
                              base + "/item/" + current.id + "/file/" + mode,
                              current.title +
                                (mode === "signed" ? " Signed" : "") +
                                "." +
                                ext,
                            );
                          })
                        }
                      >
                        <Download />
                        {mode === "source"
                          ? ext === "docx"
                            ? "DOCX"
                            : word("Исходник", "Source")
                          : mode === "signed"
                            ? word("Подписанный PDF", "Signed PDF")
                            : "PDF"}
                      </button>
                    );
                  })}
                </div>
                {!!current.history.length && (
                  <details open>
                    <summary>{word("История", "History")}</summary>
                    {[...current.history].reverse().map((e, i) => (
                      <p key={i}>
                        <strong>{label(e.action)}</strong>　{e.actor}
                        <br />
                        {new Date(e.at).toLocaleString()} {e.reason}
                      </p>
                    ))}
                  </details>
                )}
                {current.signedSha && (
                  <small>SHA-256　{current.signedSha}</small>
                )}
              </Viewer>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
function ConfirmEmail({
  email,
  send,
  disabled,
}: {
  email: string;
  send: () => void;
  disabled: boolean;
}) {
  const [sure, set] = useState(false),
    { word } = useWords();
  return sure ? (
    <div className="co-line">
      {email}
      <button
        disabled={disabled}
        onClick={() => {
          set(false);
          send();
        }}
      >
        {word("Подтвердить отправку", "Confirm send")}
      </button>
      <button onClick={() => set(false)}>{word("Отмена", "Cancel")}</button>
    </div>
  ) : (
    <button disabled={disabled} onClick={() => set(true)}>
      <Mail />
      {word("Отправить PDF", "Email PDF")}
    </button>
  );
}

function Viewer({
  base,
  item,
  busy,
  fail,
  save,
  onView,
  children,
}: {
  base: string;
  item: Item;
  busy: boolean;
  fail: (s: string) => void;
  save: (data: object) => void;
  onView: () => void;
  children: React.ReactNode;
}) {
  const { label, word } = useWords();
  const [page, go] = useState(1),
    [url, show] = useState(""),
    [editing, edit] = useState(false),
    [fields, put] = useState(item.fields),
    [title, titleSet] = useState(item.title),
    [category, categorize] = useState(item.category),
    [type, pick] = useState("signature"),
    [custom, name] = useState("");
  const signed = item.status === "signed",
    total = item.sizes.length + Number(signed);
  const [w, h] = item.sizes[page - 1] || [595, 842];
  useEffect(() => {
    let active = true,
      source = "";
    show("");
    authorizedBlob(
      base + "/item/" + item.id + "/page/" + page + "?signed=" + signed,
    )
      .then((blob) => {
        if (active) {
          source = URL.createObjectURL(blob);
          show(source);
        }
      })
      .catch((e) => {
        if (active) fail(errorMessage(e));
      });
    return () => {
      active = false;
      if (source) URL.revokeObjectURL(source);
    };
  }, [page, item.id, base, signed]);
  const key = type === "custom" ? custom.trim() : type;
  return (
    <>
      <div className="co-pages">
        <div className="co-line">
          <button
            disabled={page === 1}
            aria-label={word("Назад", "Previous page")}
            onClick={() => go(page - 1)}
          >
            <ChevronLeft />
          </button>
          {page} / {total}
          <button
            disabled={page === total}
            aria-label={word("Далее", "Next page")}
            onClick={() => go(page + 1)}
          >
            <ChevronRight />
          </button>
        </div>
        <div
          className="co-paper"
          data-editing={editing}
          style={{ aspectRatio: w + "/" + h }}
          onClick={(e) => {
            if (!editing || !key || !url) return;
            const r = e.currentTarget.getBoundingClientRect(),
              width = key === "signature" ? 125 : 110,
              height = key === "signature" ? 36 : 11;
            const x = Math.min(
              w - width,
              Math.max(0, ((e.clientX - r.left) * w) / r.width),
            );
            const y = Math.min(
              h - height,
              Math.max(0, ((r.bottom - e.clientY) * h) / r.height - height / 2),
            );
            put([...fields, { key, page, x, y, width, height }]);
          }}
        >
          {url ? (
            <img key={url} alt={item.title} src={url} onLoad={onView} />
          ) : (
            <Loading />
          )}
          {fields.map(
            (f, i) =>
              f.page === page &&
              (editing || (!signed && f.key === "signature")) && (
                <span
                  key={i}
                  style={{
                    left: (f.x / w) * 100 + "%",
                    bottom: (f.y / h) * 100 + "%",
                    width: (f.width / w) * 100 + "%",
                    height: (f.height / h) * 100 + "%",
                  }}
                >
                  {editing ? i + 1 : label(f.key)}
                </span>
              ),
          )}
        </div>
      </div>
      <aside className="co-fields">
        {children}
        {item.status === "template" && item.family !== "W-8BEN" && (
          <>
            <button onClick={() => edit(!editing)}>
              <PenLine />
              {editing
                ? word("Закрыть редактор", "Close editor")
                : word("Редактировать шаблон", "Edit template")}
            </button>
            {editing && (
              <>
                <label>
                  {word("Название", "Title")}
                  <input
                    value={title}
                    onChange={(e) => titleSet(e.target.value)}
                  />
                </label>
                <label>
                  {word("Категория", "Category")}
                  <input
                    value={category}
                    onChange={(e) => categorize(e.target.value)}
                  />
                </label>
                <Select
                  aria-label={word("Поле", "Field")}
                  value={type}
                  onChange={(e) => pick(e.target.value)}
                >
                  {code.map((k) => (
                    <option key={k} value={k}>
                      {label(k)}
                    </option>
                  ))}
                  <option value="custom">
                    {word("Своё поле", "Custom field")}
                  </option>
                </Select>
                {type === "custom" && (
                  <input
                    aria-label={word("Имя поля", "Field label")}
                    value={custom}
                    maxLength={45}
                    onChange={(e) => name(e.target.value)}
                  />
                )}
                <p>
                  {word(
                    "Нажмите на страницу в месте начала поля. Удалите лишние поля из списка.",
                    "Click the page where the field should start. Remove unused fields below.",
                  )}
                </p>
                {fields.map(
                  (f, i) =>
                    f.page === page && (
                      <div className="co-line" key={i}>
                        <b className="co-id">{i + 1}</b> {label(f.key)}
                        <input
                          type="number"
                          aria-label={
                            word("Ширина", "Width") +
                            " " +
                            label(f.key) +
                            " " +
                            (i + 1)
                          }
                          style={{ width: 80 }}
                          min={30}
                          value={f.width}
                          onChange={(e) =>
                            put(
                              fields.map((b, j) =>
                                i === j ? { ...b, width: +e.target.value } : b,
                              ),
                            )
                          }
                        />
                        <button
                          aria-label={word("Удалить поле", "Remove field")}
                          onClick={() => put(fields.filter((_, j) => i !== j))}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    ),
                )}
                <button
                  className="co-primary"
                  disabled={busy || !title.trim() || !category.trim()}
                  onClick={() => save({ title, category, fields })}
                >
                  {word("Сохранить новую версию", "Save new version")}
                </button>
              </>
            )}
          </>
        )}
      </aside>
    </>
  );
}
function Signing({
  sha,
  disabled,
  perform,
}: {
  sha: string;
  disabled: boolean;
  perform: (action: string, extra: object) => void;
}) {
  const { word } = useWords();
  const ref = useRef<HTMLCanvasElement>(null),
    pad = useRef<SignaturePad>();
  const [agreed, agree] = useState(false),
    [ink, draw] = useState(false),
    [reason, why] = useState("");
  useEffect(() => {
    const canvas = ref.current!;
    const pen = (pad.current = new SignaturePad(canvas, {
      penColor: "#132947",
    }));
    const resize = () => {
      const w = canvas.clientWidth * 2,
        h = canvas.clientHeight * 2;
      if (!w || !h || (canvas.width === w && canvas.height === h)) return;
      const data = pen.toData(),
        ratio = w / canvas.width;
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")?.scale(2, 2);
      pen.fromData(
        data.map((g) => ({
          ...g,
          points: g.points.map((p) => ({
            ...p,
            x: p.x * ratio,
            y: p.y * ratio,
          })),
        })),
      );
    };
    resize();
    const change = () => draw(!pen.isEmpty());
    pen.addEventListener("endStroke", change);
    const watcher = new ResizeObserver(resize);
    watcher.observe(canvas);
    return () => {
      watcher.disconnect();
      pen.removeEventListener("endStroke", change);
      pen.off();
    };
  }, []);
  return (
    <>
      <strong>{word("Ваша подпись", "Your signature")}</strong>
      <canvas
        aria-label={word("Нарисуйте подпись", "Draw your signature")}
        ref={ref}
      />
      <button
        onClick={() => {
          pad.current?.clear();
          draw(false);
        }}
      >
        {word("Очистить", "Clear")}
      </button>
      <label>
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => agree(e.target.checked)}
        />
        {word(
          "Я прочитал документ и согласен подписать этот экземпляр электронной подписью.",
          "I have read this document and agree to sign this exact copy electronically.",
        )}
      </label>
      <button
        className="co-primary"
        disabled={disabled || !agreed || !ink}
        onClick={() =>
          perform("sign", {
            sha,
            consent: agreed,
            png: pad.current?.toDataURL(),
          })
        }
      >
        {word("Подписать PDF", "Sign PDF")}
      </button>
      <details>
        <summary>{word("Отклонить документ", "Decline document")}</summary>
        <input
          aria-label={word("Причина отказа", "Reason for declining")}
          placeholder={word("Причина", "Reason")}
          value={reason}
          onChange={(e) => why(e.target.value)}
          maxLength={500}
        />
        <button
          disabled={disabled || !reason.trim()}
          onClick={() => perform("decline", { reason })}
        >
          {word("Подтвердить отказ", "Confirm decline")}
        </button>
      </details>
    </>
  );
}
