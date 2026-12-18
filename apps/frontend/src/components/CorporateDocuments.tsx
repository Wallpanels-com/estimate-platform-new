import { useEffect, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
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
import { Modal, Loading, ErrorNotice, ModalPresence } from "./ui";
import StudioDate, { dateKey } from "./StudioDate";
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
const date = () => dateKey(new Date());
function officeDate(raw: string) {
  const value = raw?.trim() || "";
  const parts = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(value);
  const iso = parts
    ? [parts[3], parts[2].padStart(2, "0"), parts[1].padStart(2, "0")].join("-")
    : value.slice(0, 10);
  return /^\d{4}-\d\d-\d\d$/.test(iso) &&
    dateKey(new Date(iso + "T12:00:00")) === iso
    ? iso
    : "";
}
function validValue(key: string, value: string) {
  if (["trialUSD", "monthlyUSD"].includes(key))
    return /^\d{1,8}([.,]\d{1,2})?$/.test(value);
  return !!value?.trim();
}
const standard = ["Offer", "NDA", "Non-solicitation"];
function normalizedValues(keys: string[], values: Record<string, string>) {
  return Object.fromEntries(
    keys
      .filter((k) => values[k]?.trim())
      .map((k) => [
        k,
        k === "trialUSD" || k === "monthlyUSD"
          ? values[k].replace(",", ".")
          : values[k].trim(),
      ]),
  );
}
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
  guides,
}: {
  mine?: boolean;
  guides?: {
    unread: React.ReactNode;
    read: React.ReactNode;
    unreadCount: number;
    readCount: number;
  };
}) {
  const { word, label } = useWords(),
    { user } = useAuth(),
    client = useQueryClient(),
    location = useLocation();
  const [params, setParams] = useSearchParams();
  const view = params.get("view");
  const reading = mine && view !== "sign" && view !== "archive";
  const archive = mine && view === "archive";
  const mayAssign =
    !!user?.employee_sections?.includes("documents");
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
  const pendingCount = data.items.filter((r) =>
    tasks.includes(r.status),
  ).length;
  const available = data.items.filter(
    (r) =>
      (r.status === "template") === library &&
      (!mine || (!reading && tasks.includes(r.status) !== archive)),
  );
  const groups = [
    ...new Set(available.map((r) => (library ? r.category : r.status))),
  ];
  const rows = available.filter(
    (r) =>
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
      (search && search === location.state?.email
        ? r.email?.toLowerCase() === search.trim().toLowerCase()
        : [r.title, r.name, r.email, r.category]
            .join(" ")
            .toLowerCase()
            .includes(search.trim().toLowerCase())),
  );
  const pending = tasks.includes(current?.status || "");
  const selected = [
    ...new Set(pack.flatMap((r) => r.fields.map((f) => f.key))),
  ].filter((k) => !["signature", "signedDate"].includes(k));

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
        word(
          "Назначено. Документ доступен в личном кабинете во вкладке «На подпись». Письмо не отправлялось.",
          "Assigned in My workspace under To sign. No email was sent.",
        ),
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
        fill({
          date: date(),
          role: p.role,
          name: p.name,
          start: officeDate(p.start),
        });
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
    <>
      {mine && guides && (
        <div
          className="co-mine-tabs"
          role="group"
          aria-label={word("Документы", "Documents")}
        >
          {[
            {
              key: "read",
              title: word("К прочтению", "To read"),
              count: guides.unreadCount,
              active: reading,
            },
            {
              key: "sign",
              title: word("На подпись", "To sign"),
              count: q.data ? pendingCount : "–",
              active: !reading && !archive,
            },
            {
              key: "archive",
              title: word("Мои документы", "My documents"),
              count: q.data
                ? data.items.length - pendingCount + guides.readCount
                : "–",
              active: archive,
            },
          ].map((t) => (
            <button
              key={t.key}
              aria-pressed={t.active}
              onClick={() => {
                change(false);
                setParams(t.key === "read" ? {} : { view: t.key }, {
                  replace: true,
                });
              }}
            >
              {t.title}
              <b>{t.count}</b>
            </button>
          ))}
        </div>
      )}
      {reading &&
        guides &&
        (guides.unreadCount ? (
          guides.unread
        ) : (
          <p className="ep-empty-inline">
            {word("Все памятки прочитаны", "You’ve read all guides")}
          </p>
        ))}
      {archive && !!guides?.readCount && guides.read}
      {!reading && (
        <section className="corp">
          {!mine && (
            <div className="co-head">
              <div className="co-nav">
                <button aria-pressed={library} onClick={() => change(true)}>
                  {word("Шаблоны", "Templates")}
                </button>
                <button aria-pressed={!library} onClick={() => change(false)}>
                  {word("Документы сотрудников", "Employee documents")}
                </button>
              </div>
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
            </div>
          )}
          {!current && notices}
          {q.isLoading ? (
            <Loading />
          ) : q.error ? (
            <ErrorNotice>{errorMessage(q.error)}</ErrorNotice>
          ) : archive && !!guides?.readCount && !available.length ? null : (
            <div className={"co-frame" + (library ? " co-two" : "")}>
              <div className="co-panel">
                {(!!available.length || !!search || !!group) && (
                  <div className="co-line">
                    <input
                      type="search"
                      aria-label={word("Поиск", "Search")}
                      placeholder={
                        library || mine
                          ? word("Поиск по названию", "Search by title")
                          : word(
                              "Имя, email или название",
                              "Name, email or title",
                            )
                      }
                      value={search}
                      onChange={(e) => find(e.target.value)}
                    />
                    {(groups.length > 1 || !!group) && (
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
                    )}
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
                )}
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
                            {word(
                              "Напоминание о подписи",
                              "Signature reminder",
                            )}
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
                    {search && search === location.state?.email
                      ? word(
                          "У этого адреса нет документов в вашем аккаунте. Вы можете назначать документы только себе.",
                          "No documents for this email in your account. You can assign documents to yourself only.",
                        )
                      : search || group
                        ? word(
                            "Документы не найдены. Измените запрос или сбросьте фильтры.",
                            "No matches. Try a different search or clear filters.",
                          )
                        : mine
                          ? archive
                            ? word(
                                "Здесь появятся прочитанные памятки и завершённые документы.",
                                "Read guides and completed documents will appear here.",
                              )
                            : word(
                                "Нет документов, которые нужно подписать.",
                                "Nothing to sign.",
                              )
                          : word(
                              "Подготовьте документ во вкладке «Шаблоны».",
                              "Start with a template to prepare a document.",
                            )}
                    {(search || group) && (
                      <button onClick={() => change(library)}>
                        {word("Сбросить", "Reset")}
                      </button>
                    )}
                  </p>
                )}
              </div>
              {library && (
                <aside className="co-panel">
                  <h3>{word("Подготовить комплект", "Prepare a packet")}</h3>
                  <p>
                    {word(
                      "Выберите шаблоны и заполните поля. Проверить PDF можно до назначения. Назначить документ можно только себе.",
                      "Select templates and fill in the fields to review the PDFs. You can assign documents to yourself only.",
                    )}
                  </p>
                  {pack.map((r) => (
                    <div className="co-line" key={r.id}>
                      <button className="co-open" onClick={() => open(r)}>
                        <FileText />
                        <span>
                          <strong>{r.title}</strong>
                          <small>
                            {word(
                              "Предпросмотр с моими данными",
                              "Preview with entered values",
                            )}
                          </small>
                        </span>
                      </button>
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
                                  start: officeDate(p.start),
                                });
                            }}
                          />
                          {p.email}
                        </label>
                      ))}
                      {selected.map((k) => (
                        <div className="co-value" key={k}>
                          <label htmlFor={"co-" + k}>{label(k)}</label>
                          {["start", "date"].includes(k) ? (
                            <StudioDate
                              id={"co-" + k}
                              aria-label={label(k)}
                              required
                              value={values[k] || ""}
                              onChange={(e) =>
                                fill({ ...values, [k]: e.target.value })
                              }
                            />
                          ) : (
                            <input
                              id={"co-" + k}
                              inputMode={k.endsWith("USD") ? "decimal" : "text"}
                              value={values[k] || ""}
                              aria-invalid={
                                !!values[k] && !validValue(k, values[k])
                              }
                              onChange={(e) =>
                                fill({ ...values, [k]: e.target.value })
                              }
                              maxLength={150}
                            />
                          )}
                          {!!values[k] && !validValue(k, values[k]) && (
                            <small role="alert">
                              {word(
                                "Укажите сумму, например 2500,00",
                                "Enter an amount, e.g. 2500.00",
                              )}
                            </small>
                          )}
                        </div>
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
                          selected.some((k) => !validValue(k, values[k]))
                        }
                        onClick={() =>
                          run(async () => {
                            const result = await post<Item[]>(
                              base + "/prepare",
                              {
                                templates: pack.map((p) => p.id),
                                recipients: people,
                                values: normalizedValues(selected, values),
                              },
                            );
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
          <ModalPresence>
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
                      notices={notices}
                      key={current.id + current.status}
                      item={current}
                      values={
                        pack.some((p) => p.id === current.id) ? values : undefined
                      }
                      base={base}
                      busy={busy}
                      fail={fail}
                      onView={() => {
                        if (mine && current.status === "pending")
                          void action("view");
                      }}
                      save={(payload) =>
                        run(async () => {
                          const r = await post<Item>(
                            base + "/item/" + current.id + "/revision",
                            payload,
                          );
                          open(r);
                          choose(pack.filter((p) => p.family !== r.family));
                          notify(word("Версия сохранена", "Revision saved"));
                          refresh();
                        })
                      }
                    >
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
                        <b data-state={current.status}>{label(current.status)}</b>
                        v{current.revision}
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
                      {!mine && !mayAssign && current.status === "draft" && (
                        <p>
                          {word(
                            "PDF сохранён. В этом аккаунте доступны просмотр и скачивание.",
                            "Saved. You can review and download the PDF in this account.",
                          )}
                        </p>
                      )}
                      {!mine && mayAssign && current.status === "draft" && (
                        <button
                          className="co-primary"
                          disabled={busy}
                          onClick={() =>
                            assign(
                              batch.length
                                ? batch.map((b) => b.id)
                                : [current.id],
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
                      {!mine &&
                        mayAssign &&
                        current.email &&
                        current.status !== "declined" && (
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
                                    base +
                                      "/item/" +
                                      current.id +
                                      "/file/" +
                                      mode,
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
          </ModalPresence>
        </section>
      )}
    </>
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
  notices,
  values,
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
  notices: React.ReactNode;
  values?: Record<string, string>;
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
  const pages = useRef<HTMLDivElement>(null);
  useEffect(() => {
    pages.current?.scrollTo(0, 0);
  }, [page]);
  const signed = item.status === "signed",
    total = item.sizes.length + Number(signed);
  const [w, h] = item.sizes[page - 1] || [595, 842];
  const preview =
    values && !editing
      ? JSON.stringify({
          values: normalizedValues(
            item.fields.filter((f) => f.page === page).map((f) => f.key),
            values,
          ),
        })
      : "";
  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    let active = true,
      source = "";
    show("");
    setLoadError(false);
    const controller = new AbortController();
    authorizedBlob(
      base +
        "/item/" +
        item.id +
        (preview ? "/preview/" + page : "/page/" + page + "?signed=" + signed),
      {
        signal: controller.signal,
        ...(preview ? { method: "POST", body: preview } : {}),
      },
    )
      .then((blob) => {
        if (active) {
          source = URL.createObjectURL(blob);
          show(source);
        }
      })
      .catch((e) => {
        if (active) {
          setLoadError(true);
          if (!preview) fail(errorMessage(e));
        }
      });
    return () => {
      active = false;
      controller.abort();
      if (source) URL.revokeObjectURL(source);
    };
  }, [page, item.id, base, signed, preview]);
  const key = type === "custom" ? custom.trim() : type;
  return (
    <>
      <div className="co-pages" ref={pages}>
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
          {loadError ? (
            <p role="alert">
              {preview
                ? word(
                    "Не удалось собрать предпросмотр. Проверьте длину введённых значений или ширину полей.",
                    "Could not render preview. Check the input lengths or field widths.",
                  )
                : word("Страница не загрузилась", "Page could not be loaded")}
            </p>
          ) : url ? (
            <img key={url} alt={item.title} src={url} onLoad={onView} />
          ) : (
            <Loading />
          )}
          {fields.map(
            (f, i) =>
              f.page === page &&
              !!url &&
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
        {notices}
        {!editing && children}
        {item.status === "template" && item.family !== "W-8BEN" && (
          <>
            <button
              onClick={() => {
                if (editing) {
                  put(item.fields);
                  titleSet(item.title);
                  categorize(item.category);
                }
                edit(!editing);
              }}
            >
              <PenLine />
              {editing
                ? word("Отменить правки", "Cancel edits")
                : word("Редактировать шаблон", "Edit template")}
            </button>
            {editing && (
              <>
                <label>
                  {word("Название", "Title")}
                  <input
                    maxLength={100}
                    value={title}
                    onChange={(e) => titleSet(e.target.value)}
                  />
                </label>
                <label>
                  {word("Категория", "Category")}
                  <input
                    maxLength={48}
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
                <div className="co-placement co-columns">
                  <span>№</span>
                  <span>{word("Поле", "Field")}</span>
                  <span>{word("Ширина", "Width")}</span>
                </div>
                {fields.map(
                  (f, i) =>
                    f.page === page && (
                      <div className="co-placement" key={i}>
                        <b className="co-id">{i + 1}</b>
                        <span>{label(f.key)}</span>
                        <input
                          type="number"
                          aria-label={
                            word("Ширина", "Width") +
                            " " +
                            label(f.key) +
                            " " +
                            (i + 1)
                          }
                          max={Math.floor(w - f.x)}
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
                          aria-label={
                            word("Удалить поле ", "Remove field ") + (i + 1)
                          }
                          onClick={() => put(fields.filter((_, j) => i !== j))}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    ),
                )}
                <button
                  className="co-primary"
                  disabled={
                    busy ||
                    !title.trim() ||
                    !category.trim() ||
                    fields.some(
                      (f) =>
                        f.width < 30 ||
                        f.x + f.width > item.sizes[f.page - 1][0],
                    )
                  }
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
