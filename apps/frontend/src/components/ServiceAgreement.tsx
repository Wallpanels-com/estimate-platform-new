import { useEffect, useRef, useState } from "react";
import { RefreshCw, Undo2, Plus, Trash2, Eye } from "lucide-react";
import { Modal, Button, Field, ErrorNotice, Loading } from "./ui";
import {
  request,
  API_ORIGIN,
  TOKEN_KEY,
  errorMessage,
  money,
} from "../lib/api";
import { tokenStorage } from "../lib/portal";
import { useI18n } from "../lib/i18n";
import Select from "./Select";
import "./ServiceAgreement.css";
import AgreementAmountInput from "./AgreementAmountInput";

type Fields = {
  client: string;
  address: string;
  date: string;
  total: string;
  deposit: string;
  deposit_date: string;
  deposit_reference: string;
  credit_stage: number;
};
type Payment = {
  title: string;
  percent: string;
  condition: string;
  mode?: "percent" | "amount";
  amount?: string;
};
type Doc = {
  enabled: boolean;
  fields: Fields;
  payments: Payment[];
  overrides: Record<string, string>;
  selected: Record<string, number[]>;
};
type Block = {
  id: string;
  text: string;
  html: string;
  part: string;
  section: string;
  heading: boolean;
  center: boolean;
};
type Snapshot = {
  id: string;
  at: string;
  title: string;
  pages: Record<string, { index: number; label: string }[]>;
};
type Data = {
  id: string;
  revision: string;
  document: Doc;
  template: Block[];
  autofilled: boolean;
  snapshot?: Snapshot;
  source_changed: boolean;
};
type Tab = "details" | "payments" | "text" | "preview";

function paymentValues(doc: Doc) {
  const total = Math.round(Number(doc.fields.total || 0) * 100);
  const values = doc.payments.map((p) =>
    p.mode === "amount"
      ? Math.round(Number(p.amount || 0) * 100)
      : Math.round((total * Number(p.percent || 0)) / 100),
  );
  if (
    values.length &&
    doc.payments.every((p) => p.mode !== "amount") &&
    doc.payments.reduce((s, p) => s + Number(p.percent || 0), 0) === 100
  ) {
    const difference = total - values.reduce((a, b) => a + b, 0);
    const index =
      values[values.length - 1] + difference >= 0
        ? values.length - 1
        : values.indexOf(Math.max(...values));
    values[index] += difference;
  }
  return values.map((n) => n / 100);
}
function resolved(block: Block, doc: Doc) {
  const f = doc.fields,
    amounts = paymentValues(doc);
  const schedule = [
    "Payments shall be made as follows (each, a “Payment”):",
    ...doc.payments.map(
      (p, i) =>
        `${i + 1}. ${p.mode === "amount" ? money(amounts[i]) : `${p.percent}% (${f.total ? money(amounts[i]) : "________"})`} — ${p.title}. ${p.condition}${Number(f.deposit) && i === f.credit_stage ? ` Prior deposit credited toward this payment: ${money(f.deposit)}.${f.total ? ` Remaining Balance Due: ${money(amounts[i] - Number(f.deposit))}.` : ""}` : ""}`,
    ),
  ];
  if (Number(f.deposit))
    schedule.push(
      `Deposit of ${money(f.deposit)} received on: ${f.deposit_date || "________"}. Receipt/reference: ${f.deposit_reference || "________"}.`,
    );
  const values: Record<string, string> = {
    ...f,
    credit_stage: String(f.credit_stage),
    client: f.client || "____________________",
    address: f.address || "____________________",
    date: f.date || "____/____/________",
    total: f.total ? money(f.total) : "$________",
    payment_schedule: schedule.join("\n\n"),
  };
  return (
    doc.overrides[block.id] ??
    block.text.replace(/\{\{(\w+)\}\}/g, (m, k) => values[k] ?? m)
  );
}
function ParagraphEditor({
  value,
  label,
  heading,
  onChange,
}: {
  value: string;
  label: string;
  heading: boolean;
  onChange: (text: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 2}px`;
    }
  }, [value]);
  return (
    <textarea
      ref={ref}
      className={heading ? "agreement-heading-text" : ""}
      aria-label={label}
      value={value}
      maxLength={20000}
      rows={2}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export default function ServiceAgreement({
  estimateId,
  mode,
  onClose,
  onSaved,
}: {
  estimateId: string;
  mode: "pre" | "final";
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<Data | null>(null),
    [doc, setDoc] = useState<Doc | null>(null);
  const [tab, setTab] = useState<Tab>("details"),
    [section, setSection] = useState("Introduction");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [preview, setPreview] = useState<string | null>(null),
    [pageMode, setPageMode] = useState(mode);
  const dirty =
    !!data && !!doc && JSON.stringify(data.document) !== JSON.stringify(doc);
  const revision = useRef("");
  const path = `/estimates/${estimateId}/service-agreement`;
  useEffect(() => {
    const controller = new AbortController();
    void request<Data>(path, { signal: controller.signal })
      .then((d) => {
        setData(d);
        setDoc(d.document);
        revision.current = d.revision;
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorMessage(e));
      });
    return () => controller.abort();
  }, [path]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  function close() {
    if (
      !busy &&
      (!dirty || window.confirm(t("Discard unsaved agreement changes?")))
    )
      onClose();
  }
  async function perform(
    action: "save" | "fill" | "refresh",
    next = doc,
    closeAfter = false,
  ) {
    if (!next || busy) return;
    if (
      action === "refresh" &&
      !window.confirm(
        t(
          "Update the saved estimate pages? Manual text and edited fields will be kept.",
        ),
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const result = await request<Data>(
        path,
        {
          method: "PUT",
          headers: { "If-Match": revision.current },
          body: JSON.stringify({ action, document: next }),
        },
        180000,
      );
      revision.current = result.revision;
      setData(result);
      setDoc(result.document);
      setPreview(null);
      if (tab === "preview") setTab("details");
      await onSaved();
      if (closeAfter) onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function showPreview() {
    if (!doc || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await fetch(
        `${API_ORIGIN}/api/v1${path}/preview?mode=${pageMode}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokenStorage.getItem(TOKEN_KEY) || ""}`,
            "Content-Type": "application/json",
            "If-Match": revision.current,
          },
          body: JSON.stringify(doc),
          signal: AbortSignal.timeout(180000),
        },
      );
      if (!result.ok) {
        const body = await result.json();
        throw new Error(
          typeof body.detail === "string"
            ? body.detail
            : t("Could not prepare the agreement preview."),
        );
      }
      setPreview(URL.createObjectURL(await result.blob()));
      setTab("preview");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function field<K extends keyof Fields>(key: K, value: Fields[K]) {
    setDoc((d) => d && { ...d, fields: { ...d.fields, [key]: value } });
    setPreview(null);
  }
  const tabs: [Tab, string][] = [
    ["details", "Agreement details"],
    ["payments", "Payment schedule"],
    ["text", "Agreement text"],
  ];
  const sections = Array.from(new Set(data?.template.map((b) => b.section)));
  const fieldLabels: [keyof Fields, string][] = [
    ["client", "Client name"],
    ["address", "Project address"],
    ["date", "Agreement date"],
    ["total", "Contract price ($)"],
  ];
  return (
    <Modal
      title="Service Agreement"
      wide
      className="agreement-modal"
      onClose={close}
    >
      {!doc || !data ? (
        <div className="modal-body">
          {error ? <ErrorNotice>{t(error)}</ErrorNotice> : <Loading />}
        </div>
      ) : (
        <>
          <div className="agreement-actions">
            <Button disabled={busy} onClick={() => void perform("fill")}>
              <Undo2 size={15} />
              {t(data.autofilled ? "Undo estimate fill" : "Fill from estimate")}
            </Button>
            <Button disabled={busy} onClick={() => void perform("refresh")}>
              <RefreshCw size={15} />
              {t("Update from estimate")}
            </Button>
            <Button
              disabled={busy || !data.snapshot}
              aria-pressed={tab === "preview"}
              onClick={() => void showPreview()}
              title={t(
                "Preview the current agreement text and saved estimate pages",
              )}
            >
              <Eye size={15} />
              {t("Preview")}
            </Button>
          </div>
          <nav className="agreement-tabs" aria-label={t("Service Agreement")}>
            {tabs.map(([key, label]) => (
              <button
                type="button"
                key={key}
                aria-current={tab === key ? "page" : undefined}
                onClick={() => setTab(key)}
              >
                {t(label)}
              </button>
            ))}
          </nav>
          <div className="modal-body agreement-body" aria-busy={busy}>
            {error && <ErrorNotice>{t(error)}</ErrorNotice>}
            {busy && (
              <p role="status" className="form-hint">
                {t("Preparing the agreement. Please keep this window open…")}
              </p>
            )}
            {data.source_changed && (
              <p className="agreement-changed">
                {t(
                  "The estimate has changed. The agreement has not been updated.",
                )}
              </p>
            )}
            <fieldset disabled={busy} className="agreement-fields">
              {tab === "details" && (
                <>
                  <div className="form-grid">
                    {fieldLabels.map(([key, label]) => (
                      <Field key={key} label={t(label)}>
                        {key === "total" ? (
                          <AgreementAmountInput
                            value={doc.fields.total}
                            onChange={(value) => field("total", value)}
                          />
                        ) : (
                          <input
                            value={String(doc.fields[key])}
                            type="text"
                            maxLength={key === "address" ? 1500 : 500}
                            onChange={(e) => field(key, e.target.value)}
                          />
                        )}
                      </Field>
                    ))}
                  </div>
                  <details className="agreement-scope">
                    <summary>
                      <strong>{t("Estimate pages")}</strong>
                      {data.snapshot && (
                        <span>
                          {t(
                            "{0} of {1} selected",
                            (
                              doc.selected[pageMode] ??
                              data.snapshot.pages[pageMode]
                            ).length,
                            data.snapshot.pages[pageMode].length,
                          )}
                        </span>
                      )}
                    </summary>
                    <div className="agreement-scope-content">
                      <div className="agreement-presets">
                        <Button
                          aria-pressed={pageMode === "pre"}
                          onClick={() => setPageMode("pre")}
                        >
                          Pre-estimate
                        </Button>
                        <Button
                          aria-pressed={pageMode === "final"}
                          onClick={() => setPageMode("final")}
                        >
                          Final Estimate
                        </Button>
                      </div>
                      {!data.snapshot ? (
                        <p>
                          {t(
                            "Enable the agreement and save, or use Update from estimate, to prepare the pages.",
                          )}
                        </p>
                      ) : (
                        <>
                          <div className="agreement-pages">
                            {data.snapshot.pages[pageMode].map((p) => (
                              <label key={p.index}>
                                <input
                                  type="checkbox"
                                  checked={(
                                    doc.selected[pageMode] ??
                                    data.snapshot!.pages[pageMode].map(
                                      (x) => x.index,
                                    )
                                  ).includes(p.index)}
                                  onChange={(e) => {
                                    const list =
                                      doc.selected[pageMode] ??
                                      data.snapshot!.pages[pageMode].map(
                                        (x) => x.index,
                                      );
                                    setDoc({
                                      ...doc,
                                      selected: {
                                        ...doc.selected,
                                        [pageMode]: e.target.checked
                                          ? [...list, p.index].sort(
                                              (a, b) => a - b,
                                            )
                                          : list.filter((x) => x !== p.index),
                                      },
                                    });
                                    setPreview(null);
                                  }}
                                />
                                <span>
                                  {p.index + 1}. {p.label}
                                </span>
                              </label>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  </details>
                  <label className="agreement-enabled">
                    <input
                      type="checkbox"
                      checked={doc.enabled}
                      onChange={(e) => {
                        const next = { ...doc, enabled: e.target.checked };
                        setDoc(next);
                        void perform("save", next, true);
                      }}
                    />
                    <span>
                      {t("Include Service Agreement in preview and download")}
                    </span>
                  </label>
                </>
              )}
              {tab === "payments" && (
                <>
                  <div className="agreement-payment-setup">
                    <Field
                      label={t("Contract price ($)")}
                      className="agreement-contract-amount"
                    >
                      <AgreementAmountInput
                        value={doc.fields.total}
                        onChange={(value) => field("total", value)}
                      />
                    </Field>
                    <div className="agreement-presets">
                      <strong>{t("Payment split")}</strong>
                      {[
                        [10, 50, 30, 10],
                        [60, 20, 20],
                      ].map((preset) => (
                        <Button
                          key={preset.join("/")}
                          aria-pressed={
                            doc.payments.length === preset.length &&
                            doc.payments.every(
                              (p, i) =>
                                p.mode !== "amount" &&
                                Number(p.percent) === preset[i],
                            )
                          }
                          onClick={() => {
                            const names =
                              preset.length === 3
                                ? [
                                    "Project Confirmation / Technical Drawings & Production Initiation Payment",
                                    "Delivery Payment",
                                    "Final Balance (Substantial Completion Payment)",
                                  ]
                                : [
                                    "Project Confirmation Fee",
                                    "Production Deposit",
                                    "First Delivery Payment",
                                    "Final Balance (Substantial Completion Payment)",
                                  ];
                            const conditions =
                              preset.length === 3
                                ? [
                                    "Due upon signing the Agreement.",
                                    "Due prior to the scheduled delivery and commencement of installation.",
                                    "Due upon substantial completion of the Project.",
                                  ]
                                : [
                                    "Due upon signing the Agreement.",
                                    "Due upon signing Exhibit B – Final Approval Form.",
                                    "Due upon the first delivery of Materials to the Project site.",
                                    "Due upon substantial completion of the Project.",
                                  ];
                            setDoc({
                              ...doc,
                              fields: { ...doc.fields, credit_stage: 0 },
                              payments: preset.map((p, i) => ({
                                title: names[i],
                                percent: String(p),
                                condition: conditions[i],
                              })),
                            });
                          }}
                        >
                          {preset.join(" / ")}
                        </Button>
                      ))}
                    </div>
                  </div>
                  {doc.payments.map((p, i) => (
                    <section
                      className="agreement-payment"
                      key={i}
                      aria-label={t("Payment stage {0}", i + 1)}
                    >
                      <header className="agreement-payment-title">
                        <h3>{t("Payment stage {0}", i + 1)}</h3>
                        <div className="agreement-payment-amount">
                          <span>{t("Stage total")}</span>
                          <strong>
                            {doc.fields.total || p.mode === "amount" ? (
                              money(paymentValues(doc)[i]).replace(/,/g, " ")
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  document
                                    .querySelector<HTMLInputElement>(
                                      ".agreement-contract-amount input",
                                    )
                                    ?.focus()
                                }
                              >
                                {t("Enter contract price")}
                              </button>
                            )}
                          </strong>
                        </div>
                        <Button
                          aria-label={t("Remove payment stage {0}", i + 1)}
                          title={t("Remove payment stage {0}", i + 1)}
                          variant="ghost"
                          disabled={doc.payments.length === 1}
                          onClick={() =>
                            setDoc({
                              ...doc,
                              fields: { ...doc.fields, credit_stage: 0 },
                              payments: doc.payments.filter((_, j) => j !== i),
                            })
                          }
                        >
                          <Trash2 size={16} />
                        </Button>
                      </header>
                      <div className="agreement-payment-head">
                        <Field
                          label={t("Payment name")}
                          className="agreement-payment-name"
                        >
                          <input
                            value={p.title}
                            maxLength={200}
                            onChange={(e) =>
                              setDoc({
                                ...doc,
                                payments: doc.payments.map((x, j) =>
                                  j === i ? { ...x, title: e.target.value } : x,
                                ),
                              })
                            }
                          />
                        </Field>
                        <Field label={t("Payment calculation")}>
                          <Select
                            value={p.mode || "percent"}
                            onChange={(e) =>
                              setDoc({
                                ...doc,
                                payments: doc.payments.map((x, j) =>
                                  j === i
                                    ? {
                                        ...x,
                                        mode: e.target.value as
                                          "percent" | "amount",
                                        amount: String(paymentValues(doc)[i]),
                                      }
                                    : x,
                                ),
                              })
                            }
                          >
                            <option value="percent">{t("Percent (%)")}</option>
                            <option value="amount">{t("Amount ($)")}</option>
                          </Select>
                        </Field>
                        <Field
                          label={t(
                            p.mode === "amount" ? "Amount ($)" : "Percent (%)",
                          )}
                        >
                          {p.mode === "amount" ? (
                            <AgreementAmountInput
                              value={p.amount || ""}
                              onChange={(value) =>
                                setDoc({
                                  ...doc,
                                  payments: doc.payments.map((x, j) =>
                                    j === i ? { ...x, amount: value } : x,
                                  ),
                                })
                              }
                            />
                          ) : (
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step="0.0001"
                              value={p.percent}
                              onChange={(e) =>
                                setDoc({
                                  ...doc,
                                  payments: doc.payments.map((x, j) =>
                                    j === i
                                      ? { ...x, percent: e.target.value }
                                      : x,
                                  ),
                                })
                              }
                            />
                          )}
                        </Field>
                      </div>
                      <Field label={t("When payment is due")}>
                        <textarea
                          rows={1}
                          value={p.condition}
                          maxLength={3000}
                          onChange={(e) =>
                            setDoc({
                              ...doc,
                              payments: doc.payments.map((x, j) =>
                                j === i
                                  ? { ...x, condition: e.target.value }
                                  : x,
                              ),
                            })
                          }
                        />
                      </Field>
                    </section>
                  ))}
                  <div className="agreement-presets">
                    <Button
                      disabled={doc.payments.length >= 12}
                      onClick={() =>
                        setDoc({
                          ...doc,
                          payments: [
                            ...doc.payments,
                            { title: "Payment", percent: "0", condition: "" },
                          ],
                        })
                      }
                    >
                      <Plus size={15} />
                      {t("Add payment stage")}
                    </Button>
                    <strong className="agreement-payment-total">
                      {t("Schedule total")}:{" "}
                      {doc.payments.every((p) => p.mode !== "amount")
                        ? `${Number(doc.payments.reduce((n, p) => n + Number(p.percent || 0), 0).toFixed(4))}%`
                        : money(
                            paymentValues(doc).reduce(
                              (n, value) => n + value,
                              0,
                            ),
                          )}
                      {doc.fields.total &&
                      doc.payments.every((p) => p.mode !== "amount")
                        ? ` · ${money(paymentValues(doc).reduce((n, value) => n + value, 0))}`
                        : ""}
                    </strong>
                  </div>
                  <section className="agreement-deposit">
                    <h3>{t("Paid deposit")}</h3>
                    <div className="form-grid">
                      <Field label={t("Deposit already paid ($)")}>
                        <AgreementAmountInput
                          value={doc.fields.deposit}
                          onChange={(value) => field("deposit", value)}
                        />
                      </Field>
                      <Field label={t("Credit deposit toward")}>
                        <Select
                          value={doc.fields.credit_stage}
                          onChange={(e) =>
                            field("credit_stage", Number(e.target.value))
                          }
                        >
                          {doc.payments.map((p, i) => (
                            <option key={i} value={i}>
                              {i + 1}. {p.title}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label={t("Deposit date")}>
                        <input
                          value={doc.fields.deposit_date}
                          onChange={(e) =>
                            field("deposit_date", e.target.value)
                          }
                        />
                      </Field>
                      <Field label={t("Receipt / reference")}>
                        <input
                          value={doc.fields.deposit_reference}
                          onChange={(e) =>
                            field("deposit_reference", e.target.value)
                          }
                        />
                      </Field>
                    </div>
                  </section>
                </>
              )}
              {tab === "text" && (
                <>
                  <Field label={t("Contract section")}>
                    <Select
                      value={section}
                      onChange={(e) => setSection(e.target.value)}
                    >
                      {sections.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <div className="agreement-paper">
                    {data.template
                      .filter((b) => b.section === section)
                      .map((b, i) => (
                        <div
                          key={b.id}
                          className={b.center ? "agreement-center" : ""}
                        >
                          <ParagraphEditor
                            value={resolved(b, doc)}
                            label={t("Paragraph {0}", i + 1)}
                            heading={b.heading || b.center}
                            onChange={(text) => {
                              setDoc({
                                ...doc,
                                overrides: { ...doc.overrides, [b.id]: text },
                              });
                              setPreview(null);
                            }}
                          />
                          {b.id in doc.overrides && (
                            <button
                              className="agreement-reset"
                              type="button"
                              onClick={() => {
                                const overrides = { ...doc.overrides };
                                delete overrides[b.id];
                                setDoc({ ...doc, overrides });
                              }}
                            >
                              {t("Reset paragraph")}
                            </button>
                          )}
                        </div>
                      ))}
                  </div>
                </>
              )}
              {tab === "preview" && preview && (
                <iframe
                  className="agreement-preview"
                  title={t("Service Agreement preview")}
                  src={preview}
                />
              )}
            </fieldset>
          </div>
          <footer className="modal-footer">
            {dirty && (
              <span role="status" className="agreement-save-state">
                {t("Unsaved changes")}
              </span>
            )}
            <Button disabled={busy} onClick={close}>
              {t("Close")}
            </Button>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => void perform("save", doc, true)}
            >
              {t("Save and close")}
            </Button>
          </footer>
        </>
      )}
    </Modal>
  );
}
