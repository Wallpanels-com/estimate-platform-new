import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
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
import { previewInitials } from "../lib/hrPreview";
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
import AgreementAmountInput from "./AgreementAmountInput";
import Select from "./Select";
import "./corporate.css";

type Box = {
  checkbox?: boolean;
  maxWidth?: number;
  literal?: string;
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
  purpose?: "read" | "sign";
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
  signedPages?: number;
  taxForm?: boolean;
  sourceExt?: "pdf" | "doc" | "docx";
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
  if (!value?.trim()) return true;
  if (["trialUSD", "monthlyUSD"].includes(key))
    return /^\d{1,8}([.,]\d{1,2})?$/.test(value);
  return true;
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
        read: "Ознакомлен",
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
        read: "Read",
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
  const taxFields: Record<string, string> = {
    citizenship: word("2. Гражданство", "2. Country of citizenship"),
    residence: word("3. Адрес проживания", "3. Permanent address"),
    residenceCity: word(
      "3. Город, регион, индекс",
      "3. City, state, postal code",
    ),
    residenceCountry: word("3. Страна проживания", "3. Country"),
    mailing: word("4. Почтовый адрес", "4. Mailing address"),
    mailingCity: word(
      "4. Город, регион, индекс",
      "4. City, state, postal code",
    ),
    mailingCountry: word("4. Страна", "4. Country"),
    usTin: word("5. Налоговый номер США", "5. US tax ID"),
    foreignTin: word("6a. Иностранный налоговый номер", "6a. Foreign tax ID"),
    noFTIN: word(
      "6b. FTIN не требуется по закону",
      "6b. FTIN not legally required",
    ),
    references: word("7. Номера для справок", "7. Reference numbers"),
    birthDate: word(
      "8. Дата рождения (ММ-ДД-ГГГГ)",
      "8. Date of birth (MM-DD-YYYY)",
    ),
    treatyCountry: word(
      "9. Страна налогового резидентства",
      "9. Country of tax residence",
    ),
    treatyArticle: word("10. Статья и пункт", "10. Article and paragraph"),
    treatyRate: word("10. Ставка, %", "10. Rate, %"),
    incomeType: word("10. Вид дохода", "10. Type of income"),
    conditions: word("10. Условия", "10. Conditions"),
    conditionsContinued: word(
      "10. Продолжение условий",
      "10. Additional conditions",
    ),
    signerName: word("Имя и фамилия подписанта", "Print name of signer"),
  };
  return {
    word,
    label: (s: string) =>
      Object.hasOwn(words, s)
        ? words[s]
        : Object.hasOwn(taxFields, s)
          ? taxFields[s]
          : s,
  };
}
function jumpTo(key: string) {
  const input = document.getElementById("co-" + key);
  input?.focus({ preventScroll: true });
  input?.scrollIntoView({ block: "center", inline: "nearest" });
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

  const [purpose, setPurpose] = useState("sign");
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
  const reviewing = useRef<Item[]>([]);
  const upload = useRef<HTMLInputElement>(null);
  const q = useQuery({
    queryKey: ["corporate", user?.id, mine],
    queryFn: () => request<Library>(base + "/list"),
    retry: false,
    refetchInterval: 30000,
    refetchOnWindowFocus: "always",
  });
  const { data: portraits } = useQuery({
    queryKey: ["document-portraits", user?.id],
    queryFn: ({ signal }) =>
      request<Record<string, string>>(base + "/portraits", { signal }),
    enabled: !mine && (!!pack.length || current?.status === "template"),
    staleTime: 300000,
    retry: false,
  });
  const data = q.data || { items: [], people: [] };
  const newCount = mine ? 0 : data.items.filter((r) => r.unseen).length;
  const pendingCount = data.items.filter((r) =>
    tasks.includes(r.status),
  ).length;
  const unread = data.items.filter(
    (r) => tasks.includes(r.status) && r.purpose === "read",
  ).length;
  const available = data.items.filter(
    (r) =>
      (r.status === "template") === library &&
      (!mine ||
        (archive
          ? !tasks.includes(r.status)
          : tasks.includes(r.status) && (r.purpose === "read") === reading)),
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
  if (!mine && !library)
    rows.sort((a, b) => Number(!!b.unseen) - Number(!!a.unseen));
  const pending = tasks.includes(current?.status || "");
  const sourceEmail = location.state?.email?.trim().toLowerCase();
  const match =
    sourceEmail &&
    data.people.find((p) => p.email?.toLowerCase() === sourceEmail);
  function recipient(p?: Person) {
    if (p && people[0] === p.id) return;
    select(p ? [p.id] : []);
    fill({
      date: date(),
      ...(p && !people.length ? values : {}),
      name: p?.name || "",
      role: p?.role || (p && !people.length && values.role) || "",
      start:
        officeDate(p?.start || "") ||
        (p && !people.length && values.start) ||
        "",
    });
  }
  function begin(item: Item) {
    if (item.status === "template") {
      if (!people.length && match) recipient(match);
      if (!item.fields.some((f) => f.key === "signature")) setPurpose("read");
      else if (!pack.length) setPurpose("sign");
    }
    open(item);
  }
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
      const error = errorMessage(e);
      const tooLong = error.split("Слишком длинное значение — ")[1];
      if (tooLong && Object.hasOwn(values, tooLong)) {
        fail(
          word(
            "Сократите значение поля или увеличьте его ширину в шаблоне",
            "Shorten the value or widen the template field",
          ) +
            " — " +
            label(tooLong),
        );
        jumpTo(tooLong);
      } else fail(error);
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
      recipient();
      setBatch([]);
      change(false);
      refresh();
      notify(
        word(
          "Документ отправлен в личный кабинет сотрудника.",
          "Sent to the employee’s workspace.",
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
      if (action === "read" || action === "sign") {
        notify(
          action === "sign"
            ? word(
                "Подписанный документ отправлен в HR",
                "Signed document sent to HR",
              )
            : word("Прочтение подтверждено", "Reading confirmed"),
        );
      }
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
      if (!item.fields.some((f) => f.key === "signature")) setPurpose("read");
      choose([...pack.filter((p) => p.family !== r.family), item]);
      if (!people.length) {
        if (match) recipient(match);
        else if (!sourceEmail && data.people.length === 1)
          recipient(data.people[0]);
      }
    });
  }
  function prepareForm(templates: Item[]) {
    const selected = [
      ...new Set(
        templates.flatMap((r) =>
          r.fields.filter((f) => !f.literal).map((f) => f.key),
        ),
      ),
    ].filter((k) => !["signature", "signedDate"].includes(k));

    const invalid = selected.some((k) => !validValue(k, values[k]));
    return (
      <div className="co-fields">
        <label>
          {word("Сотрудник", "Employee")}
          <Select
            className="co-recipients"
            aria-label={word("Сотрудник", "Employee")}
            renderIcon={(id, text) =>
              id ? (
                <span className="co-portrait" aria-hidden="true">
                  {portraits?.[id] ? (
                    <img src={portraits[id]} alt="" />
                  ) : (
                    previewInitials(data.people.find((p) => p.id === id)?.name || text)
                  )}
                </span>
              ) : null
            }
            value={people[0] || ""}
            onChange={(e) => {
              const p = data.people.find((v) => v.id === e.target.value);
              recipient(p);
            }}
          >
            <option value="">
              {word("Выберите сотрудника", "Choose an employee")}
            </option>
            {data.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.email})
              </option>
            ))}
          </Select>
        </label>
        <div className="co-nav">
          <button
            aria-pressed={purpose === "read"}
            onClick={() => setPurpose("read")}
          >
            {word("К прочтению", "To read")}
          </button>
          <button
            aria-pressed={purpose === "sign"}
            onClick={() => setPurpose("sign")}
          >
            {word("На подпись", "To sign")}
          </button>
        </div>
        {purpose === "sign" &&
          templates.some(
            (t) => !t.fields.some((f) => f.key === "signature"),
          ) && (
            <p role="alert">
              {word(
                "Откройте шаблон и добавьте поле подписи на страницу.",
                "Add a signature field to each template.",
              )}
            </p>
          )}
        {!!selected.length && (
          <small className="co-optional">
            {word(
              "Заполните только нужные поля. Остальные останутся пустыми.",
              "Fill only the fields you need. The rest stay blank.",
            )}
          </small>
        )}
        {selected.map((k) => (
          <div className="co-value" data-field={k} key={k}>
            <label htmlFor={"co-" + k}>{label(k)}</label>
            {templates.some((t) =>
              t.fields.some((f) => f.key === k && f.checkbox),
            ) ? (
              <input
                type="checkbox"
                id={"co-" + k}
                checked={values[k] === "X"}
                onChange={(e) =>
                  fill({ ...values, [k]: e.target.checked ? "X" : "" })
                }
              />
            ) : ["start", "date"].includes(k) ? (
              <StudioDate
                id={"co-" + k}
                aria-label={label(k)}
                value={values[k] || ""}
                onChange={(e) => fill({ ...values, [k]: e.target.value })}
              />
            ) : ["trialUSD", "monthlyUSD"].includes(k) ? (
              <AgreementAmountInput
                id={"co-" + k}
                value={values[k] || ""}
                onChange={(v) => fill({ ...values, [k]: v })}
              />
            ) : (
              <input
                autoComplete="off"
                id={"co-" + k}
                inputMode={k.endsWith("USD") ? "decimal" : "text"}
                value={values[k] || ""}
                aria-invalid={!!values[k] && !validValue(k, values[k])}
                onChange={(e) => fill({ ...values, [k]: e.target.value })}
                maxLength={200}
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
            "Проверьте получателя и каждую страницу перед отправкой.",
            "Check the recipient and all pages before sending.",
          )}
        </p>
        <button
          className="co-primary co-prepare"
          disabled={
            busy ||
            !people.length ||
            (purpose === "sign" &&
              templates.some(
                (t) => !t.fields.some((f) => f.key === "signature"),
              )) ||
            invalid
          }
          onClick={() =>
            run(async () => {
              const result = await post<Item[]>(base + "/prepare", {
                templates: templates.map((p) => p.id),
                recipients: people,
                purpose,
                values: normalizedValues(selected, values),
              });
              reviewing.current = templates;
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
    );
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
              count: guides.unreadCount + unread,
              active: reading,
            },
            {
              key: "sign",
              title: word("На подпись", "To sign"),
              count: q.data ? pendingCount - unread : "–",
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
        (!!guides.unreadCount || (!unread && !q.isLoading && !q.isError)) &&
        (guides.unreadCount ? (
          guides.unread
        ) : (
          <p className="ep-empty-inline">
            {word("Все памятки прочитаны", "You’ve read all guides")}
          </p>
        ))}
      {archive && !!guides?.readCount && guides.read}
      {(!reading || !!unread || !!current || q.isError) && (
        <section className="corp">
          {!mine && (
            <div className="co-head">
              <div className="co-nav">
                <button aria-pressed={library} onClick={() => change(true)}>
                  {word("Шаблоны", "Templates")}
                </button>
                <button aria-pressed={!library} onClick={() => change(false)}>
                  {word("Документы сотрудников", "Employee documents")}
                  {newCount > 0 && <b className="studio-count">{newCount}</b>}
                </button>
              </div>
              <input
                hidden
                ref={upload}
                type="file"
                accept=".pdf,.docx,.doc,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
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
                      choose([]);
                      recipient();
                      begin(item);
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
                {busy && !current
                  ? word("Обработка…", "Processing…")
                  : word("Загрузить PDF или Word", "Upload PDF or Word")}
              </button>
            </div>
          )}
          {!mine &&
            sourceEmail &&
            !current &&
            q.data &&
            !library &&
            search === location.state?.email && (
              <div className="co-line">
                {match ? (
                  <button
                    onClick={() => {
                      recipient(match);
                      change(true);
                    }}
                  >
                    <PenLine />
                    {word("Подготовить документ", "Prepare document")} —{" "}
                    {match.name}
                  </button>
                ) : (
                  <p>
                    {word(
                      "Для отправки нужен личный кабинет с доступом к документам. По этому адресу кабинет не найден.",
                      "No workspace with document access was found for this email.",
                    )}
                  </p>
                )}
              </div>
            )}
          {!current && notices}
          {q.isLoading ? (
            <Loading layout={library ? "library" : "responses"} />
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
                    {library && (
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
                          begin(await get(r));
                        })
                      }
                    >
                      <FileText />
                      <span>
                        <strong>{r.title}</strong>
                        {!mine && r.unseen && (
                          <em className="co-unseen">{word("Новое", "New")}</em>
                        )}
                        {r.reminder && (
                          <small>
                            <Bell /> {word("Напоминание от HR", "HR reminder")}
                          </small>
                        )}
                        <small className="meta-parts">
                          <span>{r.name || r.category}</span>
                          <span>{word("Версия", "Version")} {r.revision}</span>
                          {r.updated && (
                            <time>{new Date(r.updated).toLocaleDateString()}</time>
                          )}
                        </small>
                      </span>
                      {!library && <DocumentState row={r} />}
                      <ChevronRight />
                    </button>
                  </div>
                ))}
                {!rows.length && (
                  <p>
                    {search && search === location.state?.email
                      ? word(
                          "Документы по этому адресу не найдены.",
                          "No documents for this email in your account. ",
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
                      "Отметьте нужные шаблоны. Перед отправкой вы сможете проверить заполненный PDF.",
                      "Select templates, then review the completed PDF before sending.",
                    )}
                  </p>
                  {pack.map((r) => (
                    <div className="co-line" key={r.id}>
                      <button className="co-open" onClick={() => begin(r)}>
                        <FileText />
                        <span>
                          <strong>{r.title}</strong>
                          <small>
                            {word(
                              "Заполнить или проверить",
                              "Fill in or review",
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
                  {!!pack.length && !current && prepareForm(pack)}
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
                    if (!pack.length) recipient();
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
                      values={values}
                      purpose={purpose}
                      form={
                        current.status === "template"
                          ? prepareForm([current])
                          : null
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
                          begin(r);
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
                      <DocumentHeader item={current} />
                      {!mine &&
                        current.status === "draft" &&
                        batch.length > 0 && (
                          <button
                            disabled={busy}
                            onClick={() => {
                              setBatch([]);
                              if (reviewing.current.length === 1)
                                open(reviewing.current[0]);
                              else open(undefined);
                            }}
                          >
                            {word("Изменить данные", "Edit details")}
                          </button>
                        )}
                      {!mine && current.status === "draft" && (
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
                          {current.purpose === "read"
                            ? word("Отправить к прочтению", "Send for reading")
                            : word(
                                "Назначить на подпись",
                                "Assign for signature",
                              )}
                          {batch.length > 1 && " (" + batch.length + ")"}
                        </button>
                      )}
                      {!mine && current.status === "template" && (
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
                      {mine &&
                        current.purpose === "read" &&
                        current.status === "viewed" && (
                          <button
                            className="co-primary"
                            disabled={busy}
                            onClick={() => action("read", { sha: current.sha })}
                          >
                            {word("Подтвердить прочтение", "Confirm reading")}
                          </button>
                        )}
                      {mine &&
                        current.purpose !== "read" &&
                        pending &&
                        current.status === "viewed" && (
                          <Signing
                            disabled={busy}
                            perform={action}
                            taxForm={
                              !!current.taxForm || current.family === "W-8BEN"
                            }
                            sha={current.sha!}
                          />
                        )}
                      {!mine && pending && (
                        <button
                          disabled={busy}
                          onClick={() => action("remind")}
                        >
                          <Bell />
                          {word("Напомнить в кабинете", "Remind in workspace")}
                        </button>
                      )}
                      <div className="co-downloads">
                        {[
                          ...(current.signedSha ? ["signed"] : []),
                          "original",
                          ...(current.status === "template" &&
                          current.family !== "W-8BEN"
                            ? ["source"]
                            : []),
                        ].map((mode) => {
                          const ext =
                            mode === "source"
                              ? current.sourceExt ||
                                (standard.includes(current.family)
                                  ? "docx"
                                  : "pdf")
                              : "pdf";
                          return (
                            <button
                              key={mode}
                              className={
                                mode === "signed" ? "co-primary" : undefined
                              }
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
                                ? ext !== "pdf"
                                  ? ext.toUpperCase()
                                  : word("Исходник", "Source")
                                : mode === "signed"
                                  ? word(
                                      "Скачать подписанный PDF",
                                      "Download signed PDF",
                                    )
                                  : current.signedSha
                                    ? word("PDF без подписи", "Unsigned PDF")
                                    : word("Скачать PDF", "Download PDF")}
                            </button>
                          );
                        })}
                      </div>
                      {!mine &&
                        current.email &&
                        /^[\w.+-]+@[\w.-]+\.[a-zA-Z]+$/.test(current.email) &&
                        current.status !== "draft" &&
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
                      <DocumentHistory item={current} />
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
function DocumentState({ row }: { row: Row }) {
  const { word, label } = useWords();
  return (
    <b data-state={row.status}>
      {row.status === "pending" && row.purpose === "read"
        ? word("К прочтению", "To read")
        : label(row.status)}
    </b>
  );
}

function DocumentHeader({ item }: { item: Item }) {
  const { word } = useWords();
  const contact =
    item.email && item.email.toLowerCase() !== item.name?.toLowerCase();
  return (
    <div className="co-summary">
      {item.name && (
        <div className="co-person">
          <span aria-hidden="true">{previewInitials(item.name)}</span>
          <div>
            <strong>{item.name}</strong>
            {contact && <small>{item.email}</small>}
          </div>
        </div>
      )}
      <div className="co-state">
        <DocumentState row={item} />
        {item.status === "viewed" && (
          <span>
            {item.purpose === "read"
              ? word("Ждём подтверждения", "Awaiting confirmation")
              : word("Ждём подписи", "Awaiting signature")}
          </span>
        )}
        <span>
          {word("Версия", "Version")} {item.revision}
        </span>
      </div>
    </div>
  );
}

function DocumentHistory({ item }: { item: Item }) {
  const { word, label } = useWords();
  if (!item.history.length) return null;
  const format = new Intl.DateTimeFormat(word("ru-RU", "en-GB"), {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <details
      className="co-history"
      open={["signed", "read", "declined"].includes(item.status)}
    >
      <summary>
        {word("История", "History")}
        <ChevronDown aria-hidden="true" />
      </summary>
      <ol>
        {[...item.history].reverse().map((entry, index) => (
          <li key={entry.at + index}>
            <strong>{label(entry.action)}</strong>
            <time dateTime={entry.at}>{format.format(new Date(entry.at))}</time>
            <span>{entry.actor}</span>
            {entry.reason && <p>{entry.reason}</p>}
          </li>
        ))}
      </ol>
    </details>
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

// The field is anchored to the PDF, so labels scale with the physical page.
// Never use the full sidebar label for a short printed blank.
function paperLabel(
  key: string,
  fallback: string,
  word: (a: string, b: string) => string,
) {
  switch (key) {
    case "name":
      return word("ФИО", "Name");
    case "start":
      return word("Начало", "Start");
    case "role":
      return word("Должность", "Role");
    case "trialUSD":
      return word("Ставка 1, $", "Trial, $");
    case "monthlyUSD":
      return word("Ставка 2, $", "Regular, $");
    case "date":
      return word("Дата", "Date");
    default:
      return fallback;
  }
}

// Container units keep this ratio stable as the page zooms. Scale only
// once an entry has used up all available space up to the next field.
function EntryText({ text, box }: { text: string; box: Box }) {
  const scale = useMemo(() => {
    const context = document.createElement("canvas").getContext("2d");
    if (!context) return 1;
    context.font = "100px Arial";
    const width = (context.measureText(text).width * box.height) / 100;
    return Math.min(1, (box.maxWidth ?? box.width) / Math.max(1, width));
  }, [text, box]);
  return <i style={{ transform: "scaleX(" + scale + ")" }}>{text}</i>;
}
function Viewer({
  notices,
  form,
  purpose,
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
  form: React.ReactNode;
  purpose: string;
  values: Record<string, string>;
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
  const [zoom, scale] = useState(100);
  const [activeField, focus] = useState(-1);
  const [order, reorder] = useState(() => item.sizes.map((_, i) => i + 1));
  const [undo, remember] = useState<
    { fields: Box[]; order: number[]; page: number }[]
  >([]);
  const sourcePage = order[page - 1] ?? page;
  const [literal, write] = useState("");
  function swap(target: number) {
    const next = [...order];
    [next[page - 1], next[target - 1]] = [next[target - 1], next[page - 1]];
    changeFields(
      fields.map((f) => ({
        ...f,
        page: f.page === page ? target : f.page === target ? page : f.page,
      })),
    );
    reorder(next);
    go(target);
  }
  const drag = useRef<{
    index: number;
    x: number;
    y: number;
    original: Box[];
    rect: DOMRect;
  } | null>(null);
  function changeFields(next: Box[]) {
    remember((history) => [...history.slice(-29), { fields, order, page }]);
    put(next);
  }
  function move(original: Box[], index: number, dx: number, dy: number) {
    return original.map((box, j) =>
      j !== index
        ? box
        : {
            ...box,
            x: Math.max(0, Math.min(w - box.width, Math.round(box.x + dx))),
            y: Math.max(0, Math.min(h - box.height, Math.round(box.y + dy))),
          },
    );
  }
  const pages = useRef<HTMLDivElement>(null);
  useEffect(() => {
    pages.current?.scrollTo(0, 0);
  }, [page]);
  const signed = item.status === "signed",
    total = signed
      ? (item.signedPages ?? item.sizes.length)
      : item.sizes.length;
  const [w, h] = item.sizes[sourcePage - 1] || [595, 842];
  const [proof, setProof] = useState(false);
  const filling = !!form && !proof && !editing;
  const [highlight, mark] = useState("");
  const preview =
    form && proof && !editing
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
        (preview
          ? "/preview/" + page
          : "/page/" +
            sourcePage +
            "?signed=" +
            signed +
            "&editing=" +
            editing),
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
  }, [sourcePage, page, editing, item.id, base, signed, preview]);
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
          <Select
            aria-label={word("Страница", "Page")}
            value={String(page)}
            onChange={(e) => go(Number(e.target.value))}
          >
            {Array.from({ length: total }, (_, i) => (
              <option value={i + 1} key={i}>
                {i + 1} / {total}
              </option>
            ))}
          </Select>
          <button
            disabled={page === total}
            aria-label={word("Далее", "Next page")}
            onClick={() => go(page + 1)}
          >
            <ChevronRight />
          </button>
          <button
            onClick={() => scale(zoom === 100 ? 150 : zoom === 150 ? 200 : 100)}
            aria-label={word("Масштаб", "Zoom")}
          >
            {zoom}%
          </button>
          {editing && total > 1 && !standard.includes(item.family) && (
            <>
              <button disabled={page === 1} onClick={() => swap(page - 1)}>
                {word("Сдвинуть влево", "Move left")}
              </button>
              <button disabled={page === total} onClick={() => swap(page + 1)}>
                {word("Сдвинуть вправо", "Move right")}
              </button>
            </>
          )}
          {editing && (
            <button
              disabled={!undo.length}
              onClick={() => {
                const last = undo[undo.length - 1];
                if (!last) return;
                put(last.fields);
                reorder(last.order);
                go(last.page);
                remember(undo.slice(0, -1));
                focus(-1);
              }}
            >
              {word("Отменить", "Undo")}
            </button>
          )}
        </div>
        <div
          className="co-paper"
          data-editing={editing}
          style={{ aspectRatio: w + "/" + h, width: zoom + "%" }}
          onClick={(e) => {
            if (
              !editing ||
              !key ||
              (type === "text" && !literal.trim()) ||
              !url ||
              fields.length >= 60 ||
              (e.target as HTMLElement).closest("[data-box]")
            )
              return;
            const r = e.currentTarget.getBoundingClientRect(),
              width =
                type === "check"
                  ? 10
                  : key === "signature"
                    ? 125
                    : type === "text"
                      ? Math.min(220, w)
                      : 110,
              height = type === "check" ? 10 : key === "signature" ? 36 : 11;
            const x = Math.min(
              w - width,
              Math.max(0, ((e.clientX - r.left) * w) / r.width),
            );
            const y = Math.min(
              h - height,
              Math.max(0, ((r.bottom - e.clientY) * h) / r.height - height / 2),
            );
            focus(fields.length);
            changeFields([
              ...fields,
              {
                ...(type === "check"
                  ? {
                      key: word("Флажок ", "Check ") + (fields.length + 1),
                      checkbox: true,
                    }
                  : type === "text"
                    ? {
                        key: "text-" + crypto.randomUUID(),
                        literal: literal.trim(),
                      }
                    : { key }),
                page,
                x,
                y,
                width,
                height,
              },
            ]);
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
            <Loading layout="paper" />
          )}
          {fields.map(
            (f, i) =>
              f.page === page &&
              !!url &&
              (editing ||
                (filling &&
                  !f.literal &&
                  !["signature", "signedDate"].includes(f.key)) ||
                (!signed &&
                  f.key === "signature" &&
                  (form ? purpose : item.purpose) !== "read")) && (
                <span
                  key={i}
                  data-box={i}
                  data-entry={
                    filling && f.key !== "signature"
                      ? highlight === f.key
                        ? "active"
                        : "field"
                      : undefined
                  }
                  onClick={() => {
                    if (filling) jumpTo(f.key);
                  }}
                  data-selected={activeField === i}
                  role={editing ? "button" : undefined}
                  tabIndex={editing ? 0 : undefined}
                  aria-label={(f.literal || label(f.key)) + " " + (i + 1)}
                  title={
                    (filling && values[f.key]) || f.literal || label(f.key)
                  }
                  onFocus={() => focus(i)}
                  onKeyDown={(e) => {
                    if (!editing) return;
                    if (e.key === "Delete") {
                      changeFields(fields.filter((_, j) => i !== j));
                      return;
                    }
                    if (
                      ![
                        "ArrowLeft",
                        "ArrowRight",
                        "ArrowUp",
                        "ArrowDown",
                      ].includes(e.key)
                    )
                      return;
                    e.preventDefault();
                    const n = e.shiftKey ? 10 : 1;
                    changeFields(
                      move(
                        fields,
                        i,
                        e.key === "ArrowLeft"
                          ? -n
                          : e.key === "ArrowRight"
                            ? n
                            : 0,
                        e.key === "ArrowDown"
                          ? -n
                          : e.key === "ArrowUp"
                            ? n
                            : 0,
                      ),
                    );
                  }}
                  onPointerDown={(e) => {
                    if (!editing || !e.isPrimary || e.button !== 0) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    focus(i);
                    drag.current = {
                      index: i,
                      x: e.clientX,
                      y: e.clientY,
                      original: fields,
                      rect: e.currentTarget.parentElement!.getBoundingClientRect(),
                    };
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current;
                    if (
                      !d ||
                      d.index !== i ||
                      !e.currentTarget.hasPointerCapture(e.pointerId)
                    )
                      return;
                    put(
                      move(
                        d.original,
                        i,
                        ((e.clientX - d.x) * w) / d.rect.width,
                        ((d.y - e.clientY) * h) / d.rect.height,
                      ),
                    );
                  }}
                  onLostPointerCapture={() => {
                    const d = drag.current;
                    drag.current = null;
                    if (d && d.original !== fields)
                      remember((history) => [
                        ...history.slice(-29),
                        { fields: d.original, order, page },
                      ]);
                  }}
                  style={{
                    left: (f.x / w) * 100 + "%",
                    bottom: (f.y / h) * 100 + "%",
                    width: (f.width / w) * 100 + "%",
                    ...(filling && f.key !== "signature"
                      ? {
                          fontSize:
                            ((values[f.key]
                              ? f.height
                              : Math.min(f.height, 9)) /
                              w) *
                              100 +
                            "cqw",
                          ...(f.maxWidth &&
                            values[f.key] && {
                              width: "max-content",
                              minWidth: (f.width / w) * 100 + "%",
                              maxWidth: (f.maxWidth / w) * 100 + "%",
                            }),
                        }
                      : {}),
                    height: (f.height / h) * 100 + "%",
                  }}
                >
                  {editing ? (
                    i + 1 + ". " + (f.literal || label(f.key))
                  ) : filling ? (
                    <EntryText
                      box={f}
                      text={
                        values[f.key] ||
                        (f.checkbox
                          ? ""
                          : f.width < 35
                            ? "…"
                            : paperLabel(f.key, label(f.key), word))
                      }
                    />
                  ) : (
                    label(f.key)
                  )}
                </span>
              ),
          )}
        </div>
      </div>
      <aside
        className="co-fields"
        onFocus={(e) => {
          if (!filling) return;
          const k =
            e.target.closest<HTMLElement>("[data-field]")?.dataset.field;
          mark(k || "");
          const target =
            fields.find((f) => f.key === k && f.page === page) ||
            fields.find((f) => f.key === k);
          if (target) go(target.page);
        }}
      >
        {notices}
        {form && !editing && (
          <div className="co-nav co-mode">
            <button aria-pressed={!proof} onClick={() => setProof(false)}>
              {word("Заполнить", "Fill in")}
            </button>
            <button aria-pressed={proof} onClick={() => setProof(true)}>
              {word("Предпросмотр", "Preview")}
            </button>
          </div>
        )}
        {!editing && !form && children}
        {item.status === "template" && (
          <>
            <button
              onClick={() => {
                if (editing) {
                  put(item.fields);
                  reorder(item.sizes.map((_, i) => i + 1));
                  titleSet(item.title);
                  categorize(item.category);
                }
                remember([]);
                focus(-1);
                setProof(false);
                edit(!editing);
              }}
            >
              <PenLine />
              {editing
                ? word("Отменить правки", "Cancel edits")
                : word("Редактировать шаблон", "Edit template")}
            </button>
            {filling && item.sourceExt && item.revision === 1 && (
              <small className="co-optional" aria-live="polite">
                {fields.length
                  ? word(
                      `Найдено полей — ${fields.length}. Проверьте их на странице. В редакторе можно переместить или удалить лишние.`,
                      `${fields.length} fields found. Review the page and adjust fields in the editor.`,
                    )
                  : word(
                      "Не нашли полей. Через «Редактировать шаблон» можно добавить текст и подпись в любом месте страницы.",
                      "No fields found. Use Edit template to place text and signatures.",
                    )}
              </small>
            )}
            {filling && form}
            {proof && !editing && children}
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
                  <option value="check">{word("Флажок", "Checkbox")}</option>
                  <option value="text">
                    {word("Текст на странице", "Page text")}
                  </option>
                  <option value="custom">
                    {word("Своё поле", "Custom field")}
                  </option>
                </Select>
                {type === "text" && (
                  <input
                    value={literal}
                    maxLength={200}
                    onChange={(e) => write(e.target.value)}
                    placeholder={word(
                      "Введите текст и нажмите на страницу",
                      "Type text and click the page",
                    )}
                  />
                )}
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
                    "Нажмите на страницу, чтобы поставить поле. Перетащите его мышью или двигайте стрелками.",
                    "Click to place a field. Drag or use the arrow keys to move it.",
                  )}
                </p>
                {fields.length >= 60 && (
                  <small role="alert">
                    {word(
                      "В шаблоне 60 полей. Удалите лишние, чтобы добавить новые.",
                      "This template has 60 fields. Remove an unused field before adding another.",
                    )}
                  </small>
                )}
                <div className="co-placement co-columns">
                  <span>№</span>
                  <span>{word("Поле", "Field")}</span>
                  <span>{word("Ширина", "Width")}</span>
                </div>
                {fields.map(
                  (f, i) =>
                    f.page === page && (
                      <div
                        className="co-placement"
                        key={i}
                        data-selected={activeField === i}
                        onClick={() => focus(i)}
                      >
                        <button
                          type="button"
                          className="co-id"
                          onClick={() => {
                            const field =
                              pages.current?.querySelector<HTMLElement>(
                                '[data-box="' + i + '"]',
                              );
                            field?.focus();
                            field?.scrollIntoView({ block: "center" });
                          }}
                        >
                          {i + 1}
                        </button>
                        {f.literal !== undefined ? (
                          <input
                            aria-label={word("Текст", "Text") + " " + (i + 1)}
                            value={f.literal}
                            maxLength={200}
                            onChange={(e) =>
                              changeFields(
                                fields.map((b, j) =>
                                  i === j
                                    ? { ...b, literal: e.target.value }
                                    : b,
                                ),
                              )
                            }
                          />
                        ) : !standard.includes(item.family) &&
                          item.family !== "W-8BEN" &&
                          !item.taxForm &&
                          !["signature", "signedDate"].includes(f.key) ? (
                          <input
                            aria-label={
                              word("Название поля ", "Field label ") + (i + 1)
                            }
                            value={f.key}
                            maxLength={45}
                            onChange={(e) =>
                              changeFields(
                                fields.map((b, j) =>
                                  i === j ? { ...b, key: e.target.value } : b,
                                ),
                              )
                            }
                          />
                        ) : (
                          <span>{label(f.key)}</span>
                        )}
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
                          min={f.checkbox ? 7 : 18}
                          value={f.width}
                          onChange={(e) =>
                            changeFields(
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
                          onClick={() =>
                            changeFields(fields.filter((_, j) => i !== j))
                          }
                        >
                          <Trash2 />
                        </button>
                      </div>
                    ),
                )}
                <button
                  className="co-primary co-save"
                  disabled={
                    busy ||
                    fields.some(
                      (f) => f.literal !== undefined && !f.literal.trim(),
                    ) ||
                    fields.some(
                      (f) =>
                        !/^[-\p{L}\p{N}_ ]{1,45}$/u.test(f.key) ||
                        !f.key.trim() ||
                        f.key in Object.prototype ||
                        f.key === "signerCapacity",
                    ) ||
                    !title.trim() ||
                    !category.trim() ||
                    fields.some(
                      (f) =>
                        f.width < (f.checkbox ? 7 : 18) ||
                        f.x + f.width > item.sizes[order[f.page - 1] - 1][0],
                    )
                  }
                  onClick={() => save({ title, category, fields, order })}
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
  taxForm,
  sha,
  disabled,
  perform,
}: {
  taxForm: boolean;
  sha: string;
  disabled: boolean;
  perform: (action: string, extra: object) => void;
}) {
  const { word } = useWords();
  const ref = useRef<HTMLCanvasElement>(null),
    pad = useRef<SignaturePad>();
  const [capacity, certify] = useState(false);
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
      {taxForm && (
        <label>
          <input
            type="checkbox"
            checked={capacity}
            onChange={(e) => certify(e.target.checked)}
          />
          {word(
            "Подтверждаю, что могу подписать W-8BEN за указанное в форме лицо.",
            "I certify that I have the capacity to sign for the person identified on this form.",
          )}
        </label>
      )}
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
        disabled={disabled || !agreed || !ink || (taxForm && !capacity)}
        onClick={() =>
          perform("sign", {
            sha,
            consent: agreed,
            capacity,
            png: pad.current?.toDataURL(),
          })
        }
      >
        {word("Подписать и отправить в HR", "Sign and return to HR")}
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
