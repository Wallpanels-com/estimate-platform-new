import RecordFields from "../RecordFields";
import { useAuth } from "../../lib/auth";
import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { request, errorMessage } from "../../lib/api";
import { Button, ErrorNotice, Loading } from "../ui";
import { Blank, Pagination, useSalesText, when } from "./shared";

export const SAMPLE_NOTE = `Kitchen cabinets lower and upper - 17,6 Lin x 1200 = 21120
Upper cabinets glass doors - 1500
Tall cabinetry - 7 Lin x 1100 = 7700
Bar :
Lower cabinetry - 4 x 550 = 2200
2 shelves with led - 600
Bar pocket doors - 3000?
Panels for fridge doors - 40 sq ft x 80 = 3200
Island base - 9 Lin x 550 = 4950
Table base - 5 Lin x 500 = 2500`;

type Import = {
  id: string;
  client_name: string | null;
  source_kind: string;
  source_text: string;
  status: string;
  queue?: { reason: string; next_run: string | null } | null;
  estimate_id: string | null;
  deleted: boolean;
  created_at: string;
  details: {
    error?: string;
    reason?: string;
    warnings?: string[];
    zones?: number;
    items?: number;
    total?: string;
  };
};
type Imports = {
  test_import_enabled: boolean;
  enabled: boolean;
  automation_state: string;
  automatic_since: string;
  photo_count: number;
  ai_usage?: { tokens: number; daily_limit: number; reserved: number } | null;
  items: Import[];
  total: number;
  page_size: number;
};

export function ImportNoteButton({
  kind,
  id,
}: {
  kind: "notes" | "messages";
  id: string;
}) {
  const s = useSalesText();
  const cache = useQueryClient();
  const action = useMutation({
    mutationFn: () =>
      request("/sales/preestimates/source", {
        method: "POST",
        body: JSON.stringify({ kind, id }),
      }),
    onSuccess: () =>
      cache.invalidateQueries({ queryKey: ["sales", "preestimates"] }),
  });
  if (useAuth().user?.estimate_mode === "view") return null;
  return (
    <div className="sales-import-action">
      <Button
        variant="secondary"
        disabled={action.isPending || action.isSuccess}
        onClick={() => action.mutate()}
      >
        {action.isSuccess
          ? s("В очереди AI pre-estimates", "Queued in AI pre-estimates")
          : action.isPending
            ? s("Добавляем…", "Adding…")
            : s("Создать pre-estimate", "Create pre-estimate")}
      </Button>
      {action.error && <ErrorNotice>{errorMessage(action.error)}</ErrorNotice>}
    </div>
  );
}

function AutomationStatus({ data }: { data: Imports }) {
  const s = useSalesText();
  const since = when(data.automatic_since);
  const states: Record<string, string> = {
    disabled: s(
      "Автоматическое создание выключено",
      "Automatic creation is disabled",
    ),
    sync_paused: s("Синхронизация CRM приостановлена", "CRM sync is paused"),
    setup: s(
      "Нужно настроить обработку заметок",
      "Note processing needs configuration",
    ),
    provider: s(
      "Сервис обработки смет не настроен",
      "Estimate service is not configured",
    ),
    missing_start: s(
      "Дата запуска не задана",
      "Automatic start date is missing",
    ),
    scheduled: s("Запуск запланирован на ", "Scheduled to start on ") + since,
    enabled:
      s(
        "Автоматическое создание включено с ",
        "Automatic creation enabled since ",
      ) + since,
  };
  return (
    <p className="sales-muted">
      {states[data.automation_state] ||
        s("Статус неизвестен", "Status unknown")}
      . {s("Фото в библиотеке", "Reference photos")} {data.photo_count ?? "—"}
      {data.test_import_enabled &&
        data.ai_usage &&
        data.ai_usage.daily_limit > 0 && (
          <span>
            {". "}
            {s("Токены за сутки (UTC)", "Daily tokens (UTC)")}{" "}
            {data.ai_usage.tokens.toLocaleString()} /{" "}
            {data.ai_usage.daily_limit.toLocaleString()}
            {data.ai_usage.reserved > 0 &&
              " (" +
                s("зарезервировано ", "reserved ") +
                data.ai_usage.reserved.toLocaleString() +
                ")"}
          </span>
        )}
    </p>
  );
}

function QueueStatus({ queue }: { queue: NonNullable<Import["queue"]> }) {
  const s = useSalesText();
  const reasons: Record<string, string> = {
    no_job: s(
      "Активное задание не найдено.",
      "No active processing job was found.",
    ),
    paused: s("Обработка приостановлена.", "Processing is paused."),
    contact: s(
      "У заметки нет привязки к контакту CRM.",
      "The note has no linked CRM contact.",
    ),
    name: s("Ждём имя клиента из CRM.", "Waiting for the CRM client name."),
    budget: s(
      "Исчерпан дневной лимит обработки.",
      "The daily processing budget is exhausted.",
    ),
    limited: s(
      "Сервис временно ограничил частоту запросов.",
      "The provider is rate-limiting requests.",
    ),
    scheduled: s("Обработка отложена.", "Processing deferred."),
    retry: s("Запланирована повторная попытка.", "Retry scheduled."),
    due: s("Задание ожидает обработки.", "Waiting for a worker."),
  };
  return (
    <p className="sales-muted">
      {reasons[queue.reason]}{" "}
      {queue.next_run && (
        <>
          {s("Следующая попытка не раньше ", "Next attempt no earlier than ")}
          <time dateTime={queue.next_run}>
            {new Date(queue.next_run).toLocaleString(s("ru-RU", "en-US"), {
              dateStyle: "short",
              timeStyle: "medium",
            })}
          </time>
        </>
      )}
    </p>
  );
}

function ImportCard({
  item,
  retry,
  busy,
}: {
  item: Import;
  retry: () => void;
  busy: boolean;
}) {
  const s = useSalesText();
  const viewer = useAuth().user?.estimate_mode === "view";
  const labels: Record<string, string> = {
    queued: s("В очереди", "Queued"),
    ready: s("Готов к проверке", "Ready for review"),
    skipped: s("Без создания сметы", "No estimate created"),
    error: s("Требуется внимание", "Needs attention"),
  };
  const state = item.queue?.reason;
  const status =
    state === "no_job"
      ? labels.error
      : state === "paused"
        ? s("Приостановлено", "Paused")
        : item.queue?.next_run
          ? s("Ожидает", "Waiting")
          : state === "due"
            ? labels.queued
            : labels[item.status] || item.status;
  return (
    <article className="sales-message sales-estimate-import">
      <header className="sales-row">
        <strong>
          {item.client_name ||
            s("Имя клиента не указано", "Client name unavailable")}
        </strong>
        <span className="sales-badge">{status}</span>
      </header>
      <p className="sales-muted">
        {when(item.created_at)},{" "}
        {item.source_kind === "test"
          ? s("Тестовая заметка", "Test note")
          : item.source_kind === "messages"
            ? s("Внутренняя заметка в переписке", "Internal conversation note")
            : s("Заметка CRM", "CRM note")}
      </p>
      {item.status === "ready" && (
        <RecordFields
          fields={[
            { label: s("Зон", "Zones"), value: item.details.zones },
            { label: s("Позиций", "Items"), value: item.details.items },
            {
              label: s("Сумма без TBD", "Total excluding TBD"),
              value: Number(item.details.total || 0).toLocaleString(undefined, {
                minimumFractionDigits: 2,
              }),
            },
          ]}
        />
      )}
      {item.queue && <QueueStatus queue={item.queue} />}
      {item.details.error &&
        !(
          item.client_name &&
          item.details.error === "Waiting for CRM client name."
        ) &&
        !["name", "contact", "budget", "limited", "paused"].includes(
          state || "",
        ) && <ErrorNotice>{item.details.error}</ErrorNotice>}
      {item.details.reason && <p>{item.details.reason}</p>}
      {!!item.details.warnings?.length && (
        <details open>
          <summary>
            {s("Проверить", "Review")} ({item.details.warnings.length})
          </summary>
          <ul>
            {item.details.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </details>
      )}
      <details>
        <summary>{s("Исходная заметка", "Original note")}</summary>
        <pre>{item.source_text}</pre>
      </details>
      <footer className="sales-row">
        {item.estimate_id && !item.deleted && (
          <Link
            className="button primary"
            to={`/estimates/${item.estimate_id}`}
          >
            {s("Открыть pre-estimate", "Open pre-estimate")}
          </Link>
        )}
        {item.deleted && (
          <span>{s("Смета в корзине", "Estimate is in Trash")}</span>
        )}
        {!viewer && item.status === "error" && (
          <Button variant="secondary" disabled={busy} onClick={retry}>
            {s("Повторить", "Retry")}
          </Button>
        )}
      </footer>
    </article>
  );
}

export default function PreEstimates({ contactId }: { contactId?: string }) {
  const s = useSalesText();
  const formId = useId();
  const [page, setPage] = useState(1);
  const [name, setName] = useState("TEST — Kitchen & Bar");
  const [text, setText] = useState(SAMPLE_NOTE);
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ["sales", "preestimates", contactId, page],
    queryFn: () =>
      request<Imports>(
        `/sales/preestimates?page=${page}${contactId ? `&contact_id=${encodeURIComponent(contactId)}` : ""}`,
      ),
    refetchInterval: 5000,
  });
  const submit = useMutation({
    mutationFn: () =>
      request("/sales/preestimates/test", {
        method: "POST",
        body: JSON.stringify({ client_name: name, text }),
      }),
    onSuccess: () => {
      setPage(1);
      cache.invalidateQueries({ queryKey: ["sales", "preestimates"] });
      cache.invalidateQueries({ queryKey: ["estimates"] });
    },
  });
  const retry = useMutation({
    mutationFn: (id: string) =>
      request(`/sales/preestimates/${id}/retry`, { method: "POST" }),
    onSuccess: () =>
      cache.invalidateQueries({ queryKey: ["sales", "preestimates"] }),
  });
  return (
    <div className="sales-preestimates">
      <div className="sales-import-intro">
        <h2>
          {s(
            "AI pre-estimates — для команды",
            "AI pre-estimates — team drafts",
          )}
        </h2>
        <p>
          {s(
            "Новые внутренние заметки с расчётами создают черновики в общем списке смет. Проверь зоны, размеры, цены и фотографии перед использованием.",
            "New internal pricing notes create drafts in the shared estimate register. Review zones, measurements, prices and photos before use.",
          )}
        </p>
        {query.data && !query.isError && <AutomationStatus data={query.data} />}
      </div>
      {!contactId && query.data?.test_import_enabled && (
        <details className="sales-import-test">
          <summary>
            {s(
              "Проверить на своей заметке — только для тебя",
              "Test a note — owner only",
            )}
          </summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit.mutate();
            }}
          >
            <label htmlFor={formId + "-client"}>
              {s("Название тестового клиента", "Test client name")}
              <input
                id={formId + "-client"}
                required
                maxLength={300}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label htmlFor={formId + "-note"}>
              {s("Заметка sales", "Sales note")}
              <textarea
                id={formId + "-note"}
                required
                maxLength={20000}
                rows={12}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <Button
              variant="primary"
              type="submit"
              disabled={
                !query.data?.enabled ||
                submit.isPending ||
                !name.trim() ||
                !text.trim()
              }
            >
              {submit.isPending
                ? s("Добавляем…", "Adding…")
                : s("Создать тестовый черновик", "Create test draft")}
            </Button>
            {submit.isSuccess && (
              <p role="status">
                {s(
                  "Заметка принята. Результат появится в списке ниже после обработки.",
                  "Note accepted. The result will appear below after processing.",
                )}
              </p>
            )}
            {submit.error && (
              <ErrorNotice>{errorMessage(submit.error)}</ErrorNotice>
            )}
          </form>
        </details>
      )}
      {retry.error && <ErrorNotice>{errorMessage(retry.error)}</ErrorNotice>}
      {query.isLoading ? (
        <Loading layout="items" />
      ) : query.error ? (
        <ErrorNotice>{errorMessage(query.error)}</ErrorNotice>
      ) : (
        <>
          {!query.data?.items.length && (
            <Blank>{s("Черновиков пока нет.", "No drafts yet.")}</Blank>
          )}
          <div className="sales-import-list">
            {query.data?.items.map((item) => (
              <ImportCard
                key={item.id}
                item={item}
                retry={() => retry.mutate(item.id)}
                busy={retry.isPending}
              />
            ))}
          </div>
          {query.data && (
            <Pagination
              page={page}
              total={query.data.total}
              limit={query.data.page_size}
              onPage={setPage}
            />
          )}
        </>
      )}
    </div>
  );
}
