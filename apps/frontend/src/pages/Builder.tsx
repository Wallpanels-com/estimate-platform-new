import { useStudio } from "../components/studioContext";
import {
  ArrowUpIcon,
  ArrowDownIcon,
  CopySimpleIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { SlideMark } from "../components/SlideMark";
import StableLabel from "../components/StableLabel";
import { estimateHeading, estimateSubtitle } from "../lib/estimateHeading";
import FittedAmount from "../components/FittedAmount";
import ZonePrices, {
  zonePriceLabel,
  zoneTotalLabel,
} from "../components/ZonePrices";
import type { BatchPayload, AIParsedRow } from "../lib/manualBatch";
import { PageGate } from "../components/PageGate";
import { useAuth } from "../lib/auth";
import { canAccess, firstPage } from "../lib/access";
import { LanguageSwitch, useI18n } from "../lib/i18n";
import { useState, useEffect, useCallback, useRef } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Plus,
  Settings2,
  Download,
  FileSpreadsheet,
  FileText,
  Copy,
  Trash2,
  ChevronUp,
  ChevronDown,
  Check,
  Pencil,
  Image,
  List,
  Layers,
  Eye,
  History,
  AlertCircle,
  Loader2,
} from "lucide-react";
import {
  request,
  post,
  patch,
  remove,
  money,
  errorMessage,
  download,
  safeFilename,
} from "../lib/api";
import type { Estimate, Zone, LineItem, CalculatedItem } from "../lib/types";
import { Brand } from "../components/Shell";
import {
  ModalPresence,
  Button,
  Confirm,
  EmptyState,
  ErrorNotice,
  Loading,
  useNotice,
} from "../components/ui";
import EstimateForm from "../components/EstimateForm";
import ZoneForm from "../components/ZoneForm";
import LineItems, { Description } from "../components/LineItems";
import ActionMenu from "../components/ActionMenu";
import AddItems from "../components/AddItems";
import Photos from "../components/Photos";
import EstimateRecords from "../components/EstimateRecords";
import AiInput from "../components/AiInput";
import EstimatePdfPreview from "../components/EstimatePdfPreview";
import ProposalBrandSwitch from "../components/ProposalBrandSwitch";
import PresentationOptions, {
  type PresentationVisibility,
} from "../components/PresentationOptions";
import ManualPresentationTotal from "../components/ManualPresentationTotal";
import ServiceAgreement from "../components/ServiceAgreement";
import PresentationTaxForm from "../components/PresentationTaxForm";
import PresentationNotesForm from "../components/PresentationNotesForm";
import ZoneRangeForm, {
  rangeLabel,
  type RangeSnapshot,
} from "../components/ZoneRangeForm";
import { type ExportChecks } from "../components/PdfChecks";
import {
  createEstimatePdfLoader,
  downloadEstimatePdf,
  estimatePdfFilename,
  type EstimatePdfMode,
} from "../lib/estimatePdf";
const pricingPending = (zone: Zone) =>
  zone.line_items.some((i) => i.is_tbd) && Number(zone.subtotal) === 0;
export default function Builder() {
  const { t, n } = useI18n();
  const { user: me } = useAuth();
  const studio = useStudio();
  const preview = !!me?.workspace_preview_enabled;

  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const notify = useNotice();
  const [panel, setPanel] = useState("estimate");
  const [expandedZone, setExpandedZone] = useState<string | null>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [panel]);
  const [proposal, setProposal] = useState(false);
  const [details, setDetails] = useState(false);
  const [taxForm, setTaxForm] = useState(false);
  const [agreementForm, setAgreementForm] = useState(false);
  const [notesZone, setNotesZone] = useState<string | null>(null);
  const [rangeZone, setRangeZone] = useState<string | null>(null);
  const [records, setRecords] = useState(false);
  const [zoneForm, setZoneForm] = useState<"new" | "edit" | null>(null);
  const [adding, setAdding] = useState<
    "calculator" | "manual" | "services" | null
  >(null);
  const [ai, setAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingVisibility, setPendingVisibility] =
    useState<PresentationVisibility | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const drafts = useRef(new Set<string>());
  const [hasDrafts, setHasDrafts] = useState(false);
  const onPendingChange = useCallback((key: string, pending: boolean) => {
    pending ? drafts.current.add(key) : drafts.current.delete(key);
    setHasDrafts(drafts.current.size > 0);
    if (!drafts.current.size) setSaveFailed(false);
  }, []);
  const writeQueue = useRef(Promise.resolve());
  const writeCount = useRef(0);
  const [exporting, setExporting] = useState<"pdf" | "xlsx" | null>(null);
  const [deletingZone, setDeletingZone] = useState<Zone | null>(null);
  const [deletingItem, setDeletingItem] = useState<LineItem | null>(null);
  const query = useQuery({
    queryKey: ["estimate", id],
    queryFn: ({ signal }) => request<Estimate>(`/estimates/${id}`, { signal }),
    refetchInterval: () =>
      busy ||
      saveFailed ||
      hasDrafts ||
      document.querySelector(
        "dialog[open], input:focus, textarea:focus, select:focus",
      )
        ? false
        : 8000,
  });
  const estimate = query.data;
  const zonePrices = estimate?.zone_price_presentation;
  const zoneOnly = zonePrices?.enabled === true;
  const manualTotalActive = estimate?.manual_total_trial?.amount != null;
  const allowedEstimate =
    !estimate ||
    canAccess(me, "estimates") ||
    (estimate.type === "quick" && canAccess(me, "quick_estimate"));
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (busy || saveFailed || hasDrafts) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy, saveFailed, hasDrafts]);
  const agreementEnabled = !!me?.service_agreement_trial_enabled && !!estimate;
  const agreementState = estimate?.pdf_layout?.service_agreement_pilot as
    { document?: { enabled?: boolean }; saved_at?: string } | undefined;
  const pdfMode: EstimatePdfMode = estimate?.type === "final" ? "final" : "pre";
  const pdfId = estimate?.id;
  const notesEnabled =
    !!me?.presentation_notes_enabled &&
    ["pre", "final"].includes(estimate?.type || "");
  const noteTarget = estimate?.zones.find((z) => z.id === notesZone);
  const rangeTrial =
    !!me?.zone_ranges_enabled && estimate?.type === "pre" && !zoneOnly;
  const rangeQuery = useQuery({
    queryKey: ["zone-ranges", id, estimate?.updated_at, me?.id],
    queryFn: ({ signal }) =>
      request<RangeSnapshot>(`/estimates/${id}/zone-ranges`, { signal }),
    enabled: rangeTrial && !!id,
  });
  const selectedRangeZone = estimate?.zones.find((z) => z.id === rangeZone);
  const selectedRange = rangeZone
    ? rangeQuery.data?.zones[rangeZone]
    : undefined;
  const proposalBrand =
    estimate?.pdf_layout?.proposal_brand === "verona" ? "verona" : "wallpanels";
  const presentationVisibility = {
    show_prices:
      estimate?.pdf_layout?.presentation_options?.show_prices !== false,
    show_grand_total:
      estimate?.pdf_layout?.presentation_options?.show_grand_total !== false,
    show_calculations:
      estimate?.pdf_layout?.presentation_options?.show_calculations !== false,
  };
  const pdfRevision = estimate?.updated_at
    ? JSON.stringify([
        estimate.updated_at,
        Number(estimate.markup_pct || 0),
        Number(estimate.discount_pct || 0),
        pdfMode === "final" ? "final-corporate-v15" : "pre-corporate-v11",
        "flat-pages-2560-q84-v2",
        proposalBrand,
        agreementEnabled ? agreementState?.saved_at : null,
        presentationVisibility.show_prices,
        presentationVisibility.show_grand_total,
        presentationVisibility.show_calculations,
        estimate.pdf_layout?.presentation_tax,
        estimate.work_groups_trial,
        notesEnabled ? "zone-notes-v1" : null,
        notesEnabled
          ? estimate.pdf_layout?.zone_presentation_notes_trial
          : null,
        me?.photo_pair_trial_enabled ? "photo-pair-v1" : null,
        me?.photo_pair_trial_enabled
          ? estimate.pdf_layout?.final_zone_photo_pairs_trial
          : null,
        rangeTrial ? me?.id : null,
        rangeTrial ? estimate.pdf_layout?.pre_zone_ranges_trial : null,
      ])
    : undefined;
  const pdfFilename = estimatePdfFilename(
    pdfMode,
    estimate?.client_name || "Client",
    proposalBrand,
  );
  const pdfLoader = useRef<ReturnType<typeof createEstimatePdfLoader> | null>(
    null,
  );
  if (!pdfLoader.current) pdfLoader.current = createEstimatePdfLoader();
  const finalChecks = useQuery({
    queryKey: ["final-check", pdfId, pdfRevision],
    queryFn: ({ signal }) =>
      request<ExportChecks>(`/pdf/${pdfId}/final-check`, { signal }),
    enabled: !!pdfId && pdfMode === "final",
  });
  const loadPdf = useCallback(async () => {
    if (saveFailed || busy || drafts.current.size > 0)
      throw new Error(t("Save your changes before exporting."));
    if (!pdfId || !pdfRevision)
      return Promise.reject(new Error("Estimate is not loaded."));
    if (pdfMode === "final") {
      const checks = await client.fetchQuery({
        queryKey: ["final-check", pdfId, pdfRevision],
        queryFn: () => request<ExportChecks>(`/pdf/${pdfId}/final-check`),
        staleTime: 0,
      });
      if (checks.errors.length)
        throw new Error(checks.errors.map((issue) => t(issue)).join(" "));
    }
    return pdfLoader.current!({
      id: pdfId,
      mode: pdfMode,
      revision: pdfRevision,
      brand: proposalBrand,
    });
  }, [pdfId, pdfMode, pdfRevision, proposalBrand, client, t, saveFailed, busy]);
  const warmedPdf = useRef<string | null>(null);
  const preparePdf = () => {
    if (busy || saveFailed || drafts.current.size > 0 || !pdfId || !pdfRevision)
      return;
    const key = JSON.stringify([pdfId, pdfMode, pdfRevision]);
    if (warmedPdf.current === key) return;
    warmedPdf.current = key;
    // Intent-only preparation: never render on every keystroke or autosave.
    void loadPdf().catch(() => {
      if (warmedPdf.current === key) warmedPdf.current = null;
    });
  };
  const zones = estimate?.zones || [];
  const zone = zones.find((z) => z.id === params.get("zone")) || zones[0];
  async function refresh() {
    await client.invalidateQueries({ queryKey: ["estimate", id] });
    await client.invalidateQueries({ queryKey: ["estimates"] });
  }
  function selectZone(id: string) {
    if (drafts.current.size) {
      notify("Save your changes before continuing.", true);
      return;
    }
    setParams(
      (p) => {
        p.set("zone", id);
        return p;
      },
      { replace: true },
    );
  }
  async function mutate(
    task: () => Promise<unknown>,
    message = "Changes saved",
    returnsEstimate = false,
  ) {
    writeCount.current += 1;
    setBusy(true);
    const previous = writeQueue.current;
    let release!: () => void;
    writeQueue.current = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      if (returnsEstimate)
        await client.cancelQueries({ queryKey: ["estimate", id] });
      const saved = await task();
      if (returnsEstimate) {
        // This endpoint already returns the authoritative estimate and revision.
        client.setQueryData(["estimate", id], saved as Estimate);
        void client.invalidateQueries({ queryKey: ["estimates"] });
      } else await refresh();
      setSaveFailed(false);
      notify(message);
      return true;
    } catch (err) {
      setSaveFailed(drafts.current.size > 0);
      notify(errorMessage(err), true);
      return false;
    } finally {
      writeCount.current -= 1;
      setBusy(writeCount.current > 0);
      release();
    }
  }
  async function switchMode(mode: "pre" | "final") {
    if (estimate?.type === mode) return;
    if (drafts.current.size || writeCount.current) {
      notify("Save your changes before continuing.", true);
      return;
    }
    setBusy(true);
    try {
      const next = await post<Estimate>(`/estimates/${id}/mode`, { mode });
      client.setQueryData(["estimate", next.id], next);
      await client.invalidateQueries({ queryKey: ["estimates"] });
      navigate(`/estimates/${next.id}`, { replace: true });
    } catch (err) {
      notify(errorMessage(err), true);
    } finally {
      setBusy(false);
    }
  }
  async function addItems(items: CalculatedItem[]) {
    if (!zone) return;
    for (let i = 0; i < items.length; i++)
      await post(`/estimates/${id}/line-items`, {
        ...items[i],
        zone_id: zone.id,
        sort_order: zone.line_items.length + i,
      });
    await refresh();
    notify("Line items added");
  }
  async function addBatch(data: BatchPayload) {
    if (!zone) throw new Error("Select a zone first.");
    let failure: unknown;
    const saved = await mutate(async () => {
      try {
        const next = await post<Estimate>(`/estimates/${id}/manual-batch`, {
          ...data,
          zone_id: zone.id,
        });
        client.setQueryData(["estimate", next.id], next);
      } catch (error) {
        failure = error;
        throw error;
      }
    }, "Line items added");
    if (!saved)
      throw (
        failure ||
        new Error("The request could not be completed. Please try again.")
      );
  }
  async function exportFile(kind: "pdf" | "xlsx") {
    if (!estimate) return;
    if (busy || saveFailed || hasDrafts)
      return notify("Save your changes before exporting.", true);
    setExporting(kind);
    try {
      if (kind === "pdf") {
        downloadEstimatePdf(await loadPdf(), pdfFilename);
      } else
        await download(
          `/pdf/${id}/passport`,
          `Project passport - Wallpanels - ${safeFilename(estimate.client_name || "Client")}.xlsx`,
        );
      notify(kind === "pdf" ? "PDF downloaded" : "Project passport downloaded");
    } catch (err) {
      notify(errorMessage(err), true);
    } finally {
      setExporting(null);
    }
  }
  function moveZone(target: string, direction: number) {
    const order = zones.map((z) => z.id);
    const i = order.indexOf(target);
    const j = i + direction;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    mutate(() => post(`/estimates/${id}/zones/reorder`, order));
  }
  function moveItem(target: string, direction: number) {
    if (!zone) return;
    const order = [...zone.line_items]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((i) => i.id);
    const i = order.indexOf(target);
    const j = i + direction;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    mutate(() =>
      post(`/estimates/${id}/line-items/reorder`, { ordered_ids: order }),
    );
  }
  if (!allowedEstimate)
    return (
      <PageGate
        page={estimate?.type === "quick" ? "quick_estimate" : "estimates"}
      >
        {null}
      </PageGate>
    );
  if (query.isLoading) return <Loading layout="builder" label={t("Opening estimate…")} />;
  if (!estimate)
    return (
      <div className="error-page">
        <Link to={firstPage(me)} className="button secondary">
          <ArrowLeft size={16} />
          <StableLabel text="Estimates" />
        </Link>
        <ErrorNotice retry={() => query.refetch()}>
          {errorMessage(query.error)}
        </ErrorNotice>
      </div>
    );
  const subtotal = zones.reduce((sum, z) => sum + Number(z.subtotal), 0);
  // Saved base totals stay visible in the workspace. PDF adjustments are display-only.
  const heading =
    (preview ? estimateHeading(estimate.title) : estimate.title) ||
    t("Untitled estimate");
  const subtitle = estimateSubtitle(
    heading,
    estimate.client_name,
    estimate.project_name,
  );
  const total = Number(estimate.final_total ?? subtotal);
  const prePdfTotal = subtotal * (1 - Number(estimate.discount_pct || 0) / 100);
  const pendingZoneCount = zones.filter((z) =>
    z.line_items.some((i) => i.is_tbd),
  ).length;
  return (
    <div
      className="builder-root"
      onClickCapture={(event) => {
        if (
          drafts.current.size &&
          (event.target as HTMLElement).closest("a[href]")
        ) {
          event.preventDefault();
          event.stopPropagation();
          notify("Save your changes before continuing.", true);
        }
      }}
    >
      <a href="#estimate-content" className="skip-link">
        {t("Skip to estimate")}
      </a>
      <header className="builder-header">
        <Link
          to={firstPage(me)}
          className="brand-link"
          aria-label={t("WallPanels home")}
        >
          <Brand />
        </Link>
        <div className="builder-heading">
          <Link to={firstPage(me)} className="back-link">
            <ArrowLeft size={17} />
            <span>
              <StableLabel text="Estimates" />
            </span>
          </Link>
          <div className="min-zero">
            <h1 title={estimate.title || ""}>{heading}</h1>
            {preview ? (
              subtitle && <span>{subtitle}</span>
            ) : (
              <span>
                {estimate.client_name || t("No client")}
                {estimate.project_name ? `, ${estimate.project_name}` : ""}
              </span>
            )}
            {studio ? (
              <>
                {" "}
                <span className="studio-preparer">
                  <i>{t("Prepared by")}</i>{" "}
                  {estimate.prepared_by || estimate.created_by_name || "—"}
                </span>
              </>
            ) : (
              <>
                {" "}
                <details className="estimate-authorship">
                  <summary>
                    {t("Prepared by")}:{" "}
                    {estimate.prepared_by || estimate.created_by_name || "—"}
                  </summary>
                  <span>
                    {t("Created by")}: {estimate.created_by_name || "—"}
                    <br />
                    {t("Created at")}:{" "}
                    {new Date(estimate.created_at).toLocaleString()}
                    <br />
                    {t("Last edited by")}: {estimate.updated_by_name || "—"}
                  </span>
                </details>
              </>
            )}
          </div>
        </div>
        <div className="builder-top-actions">
          {!studio && (
            <Button
              variant="ghost"
              aria-label={t("History & saved documents")}
              title={t("History & saved documents")}
              onClick={() => setRecords(true)}
              disabled={busy}
            >
              <History size={18} />
            </Button>
          )}
          <LanguageSwitch />
          <span
            className={`save-state ${saveFailed ? "save-failed" : hasDrafts ? "save-pending" : ""}`}
            role="status"
          >
            {busy ? (
              <Loader2 size={14} className="spin" aria-hidden="true" />
            ) : saveFailed ? (
              <AlertCircle size={14} aria-hidden="true" />
            ) : (
              <Check size={14} aria-hidden="true" />
            )}
            <StableLabel
              text={
                busy
                  ? "Saving…"
                  : saveFailed
                    ? "Not saved"
                    : hasDrafts
                      ? "Unsaved changes"
                      : "Saved"
              }
            />
          </span>
          {canAccess(me, "estimates") ? (
            <div
              className={
                studio
                  ? "segments type-switch studio-switch"
                  : "segments type-switch"
              }
              aria-label={t("Estimate type")}
            >
              {studio && <SlideMark second={pdfMode === "final"} />}
              <button
                aria-pressed={pdfMode === "pre"}
                disabled={busy || hasDrafts || exporting === "pdf"}
                onClick={() => switchMode("pre")}
              >
                <StableLabel text="Pre-estimate" />
              </button>
              <button
                aria-pressed={pdfMode === "final"}
                disabled={busy || hasDrafts || exporting === "pdf"}
                onClick={() => switchMode("final")}
              >
                <StableLabel text="Final" />
              </button>
            </div>
          ) : null}
        </div>
      </header>
      <ModalPresence>
        {records ? (
          <EstimateRecords id={estimate.id} onClose={() => setRecords(false)} />
        ) : null}
      </ModalPresence>
      {query.isError ? (
        <ErrorNotice retry={() => query.refetch()}>
          {t("Unable to refresh. Showing the last loaded version.")}
        </ErrorNotice>
      ) : null}
      <nav className="workspace-tabs" aria-label={t("Builder panels")}>
        {[
          ["estimate", "Estimate", List],
          ["photos", "Photos", Image],
          ["zones", "Zones & summary", Layers],
        ].map(([value, label, Icon]) => {
          const I = Icon as typeof List;
          return (
            <button
              key={String(value)}
              aria-label={t(String(label))}
              aria-pressed={panel === value}
              onClick={() => setPanel(String(value))}
            >
              <I size={17} />
              <StableLabel text={value === "zones" ? "Zones" : String(label)} />
            </button>
          );
        })}
      </nav>
      <div className="builder-workspace">
        <aside
          className={`photo-rail ${panel !== "photos" ? "mobile-panel-hidden" : ""}`}
        >
          {zone ? (
            <Photos
              key={zone.id}
              zone={zone}
              busy={busy}
              finalMode={pdfMode === "final"}
              coverImageId={estimate.cover_image_id}
              onSelectCover={(image_id) =>
                mutate(
                  () =>
                    request(`/estimates/${id}/cover-photo`, {
                      method: "PUT",
                      body: JSON.stringify({ image_id }),
                    }),
                  "Title slide photo saved",
                )
              }
              pairMode={!!me?.photo_pair_trial_enabled}
              presentationSlots={
                estimate.pdf_layout?.final_zone_photo_pairs_trial?.[zone.id]
              }
              onSelectPresentationPhotos={(slots) =>
                mutate(
                  () =>
                    request(
                      `/estimates/${id}/zones/${zone.id}/presentation-photos`,
                      {
                        method: "PUT",
                        body: JSON.stringify({ slots }),
                      },
                    ),
                  "Zone presentation photos saved",
                )
              }
              presentationSlot={
                estimate?.pdf_layout?.final_zone_photos?.[zone.id]
              }
              onSelectPresentationPhoto={(slot) =>
                mutate(
                  () =>
                    request(
                      `/estimates/${id}/zones/${zone.id}/presentation-photo`,
                      {
                        method: "PUT",
                        body: JSON.stringify({ slot }),
                      },
                    ),
                  "Zone presentation photo saved",
                )
              }
              onReference={(slot, photoId) =>
                mutate(
                  () =>
                    request(
                      `/estimates/${id}/zones/${zone.id}/images/${slot}/reference`,
                      {
                        method: "POST",
                        body: JSON.stringify({ photo_id: photoId }),
                      },
                    ),
                  "Photo uploaded",
                )
              }
              onUpload={(slot, file) =>
                mutate(async () => {
                  const body = new FormData();
                  body.append("file", file);
                  await request(
                    `/estimates/${id}/zones/${zone.id}/images/${slot}`,
                    { method: "POST", body },
                  );
                }, "Photo uploaded")
              }
              onDelete={(slot) =>
                mutate(
                  () =>
                    remove(`/estimates/${id}/zones/${zone.id}/images/${slot}`),
                  "Photo removed",
                )
              }
            />
          ) : (
            <div className="rail-empty">
              {t("Add a zone to attach photos.")}
            </div>
          )}
        </aside>
        <main
          id="estimate-content"
          className={`builder-main ${panel !== "estimate" ? "mobile-panel-hidden" : ""}`}
        >
          {zonePrices && (
            <div className="zone-price-mode">
              {!studio && <span>{t("Presentation format")}</span>}
              <div
                className={
                  studio
                    ? "manual-total-mode studio-switch"
                    : "manual-total-mode"
                }
                role="group"
                aria-label={t("Presentation format")}
              >
                {studio && <SlideMark second={zoneOnly} />}
                {[false, true].map((enabled) => (
                  <button
                    key={String(enabled)}
                    type="button"
                    aria-pressed={zoneOnly === enabled}
                    disabled={busy || hasDrafts || saveFailed || !!exporting}
                    onClick={() => {
                      if (enabled !== zoneOnly)
                        void mutate(() =>
                          patch(`/estimates/${id}/zone-price-presentation`, {
                            enabled,
                          }),
                        );
                    }}
                  >
                    {t(
                      preview
                        ? enabled
                          ? "By zone"
                          : "Detailed"
                        : enabled
                          ? "Zones and prices only"
                          : "Detailed estimate",
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
          {zoneOnly && zonePrices ? (
            <>
              <div className="scope-toolbar">
                <div>
                  <h2>
                    <StableLabel text="Zone prices" />
                  </h2>
                  {!preview && (
                    <span>{t("Grand total is calculated automatically")}</span>
                  )}
                </div>
                <Button onClick={() => setZoneForm("new")}>
                  <Plus size={16} />
                  <StableLabel text="Add zone" />
                </Button>
              </div>
              <ZonePrices
                zones={zone ? [zone] : []}
                onEditZone={(zoneId) => {
                  selectZone(zoneId);
                  setZoneForm("edit");
                }}
                summary={zonePrices}
                busy={busy || !!exporting}
                hasDrafts={hasDrafts}
                onPendingChange={onPendingChange}
                onSave={(zoneId, value) =>
                  mutate(() =>
                    patch(
                      `/estimates/${id}/zones/${zoneId}/presentation-price`,
                      value,
                    ),
                  )
                }
              />
            </>
          ) : zone ? (
            <>
              <header className="zone-overview">
                <div className="zone-overview-title">
                  <div>
                    <span className="subtle-label">
                      {zone.zone_type === "cabinet"
                        ? t("Cabinetry")
                        : zone.zone_type === "mirror"
                          ? t("Mirror")
                          : t("Wall panels")}
                    </span>
                    <h2
                      id={`zone-title-${zone.id}`}
                      className={
                        expandedZone === zone.id
                          ? undefined
                          : "zone-title-collapsed"
                      }
                    >
                      {zone.label}
                    </h2>
                    {zone.label.length > 80 ? (
                      <button
                        type="button"
                        className="text-action"
                        aria-expanded={expandedZone === zone.id}
                        aria-controls={`zone-title-${zone.id}`}
                        onClick={() =>
                          setExpandedZone(
                            expandedZone === zone.id ? null : zone.id,
                          )
                        }
                      >
                        {expandedZone === zone.id
                          ? t("Show less")
                          : t("Read zone name")}
                      </button>
                    ) : null}
                    {zone.room_name || zone.wall_name ? (
                      <p>
                        {[zone.room_name, zone.wall_name]
                          .filter(Boolean)
                          .join(" / ")}
                      </p>
                    ) : null}
                  </div>
                  <Button
                    variant="ghost"
                    aria-label={t("Edit zone")}
                    onClick={() => setZoneForm("edit")}
                  >
                    <Pencil size={15} />
                    <span>
                      <StableLabel text="Edit zone" />
                    </span>
                  </Button>
                </div>
                {[
                  zone.wall_width_ft,
                  zone.wall_height_ft,
                  zone.square_footage,
                  zone.linear_footage,
                ].some((v) => v != null) ? (
                  <dl className="zone-dimensions">
                    {[
                      [t("Width"), zone.wall_width_ft, "ft"],
                      [t("Height"), zone.wall_height_ft, "ft"],
                      [t("Area"), zone.square_footage, "SF"],
                      [t("Length"), zone.linear_footage, "LF"],
                    ].map(([label, value, unit]) => (
                      <div key={String(label)}>
                        <dt>{t(String(label))}</dt>
                        <dd>
                          {value != null ? (
                            <>
                              {Number(value).toLocaleString("en-US")}{" "}
                              <span>{unit}</span>
                            </>
                          ) : (
                            "—"
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {zone.notes ? (
                  <div className="zone-notes">
                    <Description text={zone.notes} />
                  </div>
                ) : null}
              </header>
              <div className="scope-toolbar">
                <div>
                  <h2>{t("Scope of work")}</h2>
                  {studio ? (
                    <>
                      {" "}
                      <span className="studio-subtotal">
                        {n(zone.line_items.length, "line items")}
                        <strong aria-label={t("Zone subtotal")}>
                          {pricingPending(zone)
                            ? t("Pricing pending")
                            : money(zone.subtotal)}
                        </strong>
                      </span>
                    </>
                  ) : (
                    <>
                      {" "}
                      <span>{n(zone.line_items.length, "line items")}</span>
                    </>
                  )}
                </div>
                <div className="button-row">
                  <Button
                    variant="primary"
                    onClick={() => setAdding("calculator")}
                  >
                    <Plus size={16} />
                    <StableLabel text="Add items" />
                  </Button>
                </div>
              </div>
              {zone.line_items.length ? (
                <LineItems
                  key={zone.id}
                  items={[...zone.line_items].sort(
                    (a, b) => a.sort_order - b.sort_order,
                  )}
                  busy={busy}
                  onUpdate={(itemId, data) =>
                    mutate(() =>
                      patch(`/estimates/${id}/line-items/${itemId}`, data),
                    )
                  }
                  onPendingChange={onPendingChange}
                  onDuplicate={(itemId) =>
                    mutate(() =>
                      post(
                        `/estimates/${id}/line-items/${itemId}/duplicate`,
                        {},
                      ),
                    )
                  }
                  duplicateDisabled={hasDrafts || saveFailed}
                  onDelete={setDeletingItem}
                  onMove={moveItem}
                />
              ) : (
                <EmptyState title={t("Build the scope for this zone")}>
                  {t(
                    "Calculate panels, cabinetry, or mirrors with your price book, or add a manual item.",
                  )}
                </EmptyState>
              )}
              {notesEnabled ? (
                <section
                  className="presentation-notes-section"
                  aria-label={t("Presentation notes")}
                >
                  <div className="presentation-notes-heading">
                    <h3>{t("Presentation notes")}</h3>
                    <Button
                      disabled={busy || hasDrafts || saveFailed}
                      onClick={() => setNotesZone(zone.id)}
                    >
                      <Pencil size={16} />
                      <StableLabel
                        text={
                          estimate.pdf_layout?.zone_presentation_notes_trial?.[
                            zone.id
                          ]?.notes.length
                            ? "Edit notes"
                            : "Add note"
                        }
                      />
                    </Button>
                  </div>
                  {estimate.pdf_layout?.zone_presentation_notes_trial?.[zone.id]
                    ?.notes.length ? (
                    <ul>
                      {estimate.pdf_layout.zone_presentation_notes_trial[
                        zone.id
                      ].notes.map((note, index) => (
                        <li key={index}>{note}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="form-hint">
                      <StableLabel text="Add exclusions or other notes without a price." />
                    </p>
                  )}
                </section>
              ) : null}
              {rangeTrial ? (
                <div className="zone-range-control">
                  <div>
                    <span>{t("Zone price in PDF")}</span>
                    <strong>
                      {rangeQuery.data?.zones[zone.id]
                        ? rangeLabel(
                            rangeQuery.data.zones[zone.id].lower,
                            rangeQuery.data.zones[zone.id].upper,
                          )
                        : "…"}
                    </strong>
                    {rangeQuery.data?.zones[zone.id]?.stale ? (
                      <small>
                        {t(
                          "Review manual range: the zone or discount changed.",
                        )}
                      </small>
                    ) : null}
                  </div>
                  <Button
                    disabled={
                      busy ||
                      hasDrafts ||
                      !rangeQuery.data ||
                      rangeQuery.isFetching
                    }
                    onClick={() => setRangeZone(zone.id)}
                  >
                    <Settings2 size={16} />
                    <StableLabel text="Price range" />
                  </Button>
                  {rangeQuery.isError ? (
                    <ErrorNotice retry={() => void rangeQuery.refetch()}>
                      {t("Could not load zone ranges.")}
                    </ErrorNotice>
                  ) : null}
                </div>
              ) : null}
              {!studio && (
                <div className="scope-footer">
                  <div>
                    <span>{t("Zone subtotal")}</span>
                    <strong>
                      {pricingPending(zone)
                        ? t("Pricing pending")
                        : money(zone.subtotal)}
                    </strong>
                  </div>
                </div>
              )}
            </>
          ) : (
            <EmptyState
              title={t("Define your first zone")}
              action={
                <Button variant="primary" onClick={() => setZoneForm("new")}>
                  <Plus size={16} />
                  <StableLabel text="Add zone" />
                </Button>
              }
            >
              {t("Organize the estimate by wall, room, or installation area.")}
            </EmptyState>
          )}
        </main>
        <aside
          className={`zones-rail ${panel !== "zones" ? "mobile-panel-hidden" : ""}`}
        >
          <section className="zones-list">
            <div className="rail-heading">
              <h2>{t("Project zones")}</h2>
              <span>{zones.length}</span>
            </div>
            <div className="zone-list-items">
              {zones.map((z, index) => (
                <div
                  className={`zone-card ${z.id === zone?.id ? "selected" : ""}`}
                  key={z.id}
                >
                  <button
                    className="zone-select"
                    title={z.label}
                    aria-current={z.id === zone?.id ? "true" : undefined}
                    onClick={() => {
                      selectZone(z.id);
                      setPanel("estimate");
                    }}
                  >
                    <span className="zone-card-index">
                      {t("Zone")} {index + 1}
                    </span>
                    <strong>{z.label}</strong>
                    <span className="zone-card-bottom">
                      <span>
                        {preview
                          ? t("{0} items", z.line_items.length)
                          : zoneOnly
                            ? t("Zone price in PDF")
                            : z.square_footage != null
                              ? `${Number(z.square_footage)} SF`
                              : z.linear_footage != null
                                ? `${Number(z.linear_footage)} LF`
                                : t("{0} items", z.line_items.length)}
                      </span>
                      <b>
                        {zoneOnly
                          ? (zonePriceLabel(zonePrices?.prices[z.id]) ??
                            t("Price not set"))
                          : pricingPending(z)
                            ? t("Pricing pending")
                            : money(z.subtotal)}
                      </b>
                    </span>
                  </button>
                  {studio ? (
                    <>
                      {" "}
                      <div
                        className="zone-card-actions"
                        role="group"
                        aria-label={t("Actions for zone {0}", z.label)}
                      >
                        {(
                          [
                            [
                              "Move up",
                              ArrowUpIcon,
                              index === 0,
                              () => moveZone(z.id, -1),
                            ],
                            [
                              "Move down",
                              ArrowDownIcon,
                              index === zones.length - 1,
                              () => moveZone(z.id, 1),
                            ],
                            [
                              "Duplicate zone",
                              CopySimpleIcon,
                              false,
                              () =>
                                void mutate(async () => {
                                  const copy = await post<Zone>(
                                    `/estimates/${id}/zones/${z.id}/duplicate`,
                                  );
                                  selectZone(copy.id);
                                }, "Zone duplicated"),
                            ],
                            [
                              "Delete zone",
                              TrashIcon,
                              false,
                              () => setDeletingZone(z),
                            ],
                          ] as const
                        ).map(([label, Icon, blocked, action]) => (
                          <button
                            key={label}
                            type="button"
                            title={t(label)}
                            aria-label={t(label) + " — " + z.label}
                            disabled={busy || blocked}
                            className={
                              label === "Delete zone"
                                ? "studio-remove"
                                : undefined
                            }
                            onClick={action}
                          >
                            <Icon
                              weight={
                                Icon === ArrowUpIcon || Icon === ArrowDownIcon
                                  ? "regular"
                                  : "duotone"
                              }
                              size={18}
                              aria-hidden
                            />
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <>
                      {" "}
                      <div className="zone-card-actions">
                        <ActionMenu
                          label={t("Actions for zone {0}", z.label)}
                          disabled={busy}
                          actions={[
                            {
                              label: "Move up",
                              icon: <ChevronUp size={15} />,
                              disabled: index === 0,
                              onSelect: () => moveZone(z.id, -1),
                            },
                            {
                              label: "Move down",
                              icon: <ChevronDown size={15} />,
                              disabled: index === zones.length - 1,
                              onSelect: () => moveZone(z.id, 1),
                            },
                            {
                              label: "Duplicate zone",
                              icon: <Copy size={15} />,
                              onSelect: () => {
                                void mutate(async () => {
                                  const copy = await post<Zone>(
                                    `/estimates/${id}/zones/${z.id}/duplicate`,
                                  );
                                  selectZone(copy.id);
                                }, "Zone duplicated");
                              },
                            },
                            {
                              label: "Delete zone",
                              icon: <Trash2 size={15} />,
                              danger: true,
                              onSelect: () => setDeletingZone(z),
                            },
                          ]}
                        />
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
            <Button
              className="full-width"
              onClick={() => setZoneForm("new")}
              disabled={busy}
            >
              <Plus size={16} />
              <StableLabel text="Add zone" />
            </Button>
          </section>
          <section
            className="project-summary"
            aria-label={t("Project summary")}
          >
            <div className="grand-total builder-grand-total">
              <span>{t("Grand total")}</span>
              <Button
                className="grand-total-settings"
                variant="ghost"
                aria-label={t("Adjust markup and discount")}
                title={t("Markup & discount")}
                onClick={() => setDetails(true)}
                disabled={busy}
              >
                <Settings2 size={16} aria-hidden="true" />
              </Button>
              {zoneOnly && zonePrices ? (
                <div className="zone-price-total">
                  {zonePrices.complete ? (
                    <FittedAmount value={zoneTotalLabel(zonePrices)!} />
                  ) : (
                    <strong>{t("Total pending")}</strong>
                  )}
                  <p className="form-hint">
                    <StableLabel
                      text={
                        zonePrices.complete
                          ? "Sum of zone prices. Updates automatically."
                          : "Set a price for every zone to complete the total."
                      }
                    />
                  </p>
                </div>
              ) : estimate.manual_total_trial ? (
                <ManualPresentationTotal
                  key={estimate.id}
                  amount={estimate.manual_total_trial.amount}
                  upper={estimate.manual_total_trial.upper}
                  automatic={total}
                  disabled={
                    busy ||
                    !!exporting ||
                    (hasDrafts && !drafts.current.has("manual-total"))
                  }
                  onPendingChange={onPendingChange}
                  onSave={(value) =>
                    mutate(() =>
                      patch(
                        `/estimates/${id}/manual-presentation-total`,
                        value,
                      ),
                    )
                  }
                />
              ) : (
                <strong>{money(total)}</strong>
              )}
            </div>
            <div className="presentation-controls">
              <div
                className={
                  agreementEnabled ? "presentation-brand-actions" : undefined
                }
              >
                <ProposalBrandSwitch
                  value={proposalBrand}
                  disabled={busy || hasDrafts || saveFailed || !!exporting}
                  onChange={(brand) => {
                    if (brand === proposalBrand) return;
                    void mutate(
                      () => patch(`/estimates/${id}/proposal-brand`, { brand }),
                      "Changes saved",
                      preview,
                    );
                  }}
                />
                {agreementEnabled && (
                  <Button
                    aria-label={t("Service Agreement")}
                    title={t("Edit Service Agreement")}
                    aria-pressed={!!agreementState?.document?.enabled}
                    disabled={
                      zoneOnly || busy || hasDrafts || saveFailed || !!exporting
                    }
                    onClick={() => setAgreementForm(true)}
                  >
                    <FileText size={17} />
                  </Button>
                )}
              </div>
              <PresentationOptions
                workGroups={
                  estimate.work_groups_trial
                    ? {
                        enabled: estimate.work_groups_trial.enabled,
                        disabled:
                          zoneOnly ||
                          busy ||
                          hasDrafts ||
                          saveFailed ||
                          !!exporting,
                        onChange: () => {
                          if (writeCount.current) return;
                          void mutate(
                            () =>
                              patch<Estimate>(
                                `/estimates/${id}/presentation-work-groups`,
                                {
                                  enabled: !estimate.work_groups_trial?.enabled,
                                },
                              ),
                            "Changes saved",
                            preview,
                          );
                        },
                      }
                    : undefined
                }
                value={
                  manualTotalActive || zoneOnly
                    ? {
                        show_prices: false,
                        show_grand_total: true,
                        show_calculations: false,
                      }
                    : (pendingVisibility ?? presentationVisibility)
                }
                taxEnabled={
                  !manualTotalActive &&
                  !zoneOnly &&
                  estimate.pdf_layout?.presentation_tax?.enabled === true
                }
                onTax={() => setTaxForm(true)}
                disabled={
                  manualTotalActive ||
                  zoneOnly ||
                  busy ||
                  hasDrafts ||
                  saveFailed ||
                  !!exporting
                }
                onChange={(value) => {
                  if (writeCount.current) return;
                  if (preview) setPendingVisibility(value);
                  void mutate(
                    () =>
                      patch<Estimate>(
                        `/estimates/${id}/presentation-options`,
                        value,
                      ),
                    "Changes saved",
                    preview,
                  ).finally(() => setPendingVisibility(null));
                }}
              />
            </div>
            {pendingZoneCount && !manualTotalActive && !zoneOnly ? (
              <p className="pending-scope-note">
                {t("Zones with unconfirmed pricing: {0}.", pendingZoneCount)}
              </p>
            ) : null}
            {pdfMode === "pre" && !manualTotalActive && !zoneOnly ? (
              <p className="summary-note">
                {t(preview ? "PDF price range" : "Pre-estimate PDF range")}
                <br />
                {rangeTrial && rangeQuery.data?.active
                  ? rangeLabel(
                      rangeQuery.data.grand_lower,
                      rangeQuery.data.grand_upper,
                    )
                  : `${money(prePdfTotal * 0.9)} – ${money(prePdfTotal * 1.15)}`}
                {rangeTrial &&
                rangeQuery.data?.active &&
                estimate.pdf_layout?.presentation_tax?.enabled ? (
                  <>
                    <br />
                    {t("Including tax")}
                  </>
                ) : null}
              </p>
            ) : null}
            <div
              className="summary-document-actions"
              role="group"
              aria-label={t("Estimate documents")}
            >
              <Button
                variant="primary"
                onClick={() => {
                  if (drafts.current.size || saveFailed)
                    return notify("Save your changes before exporting.", true);
                  setProposal(true);
                }}
                onPointerEnter={preparePdf}
                onFocus={preparePdf}
                disabled={busy}
                aria-label={
                  pdfMode === "pre"
                    ? t("Preview Pre-estimate")
                    : t("Preview Final Estimate")
                }
                title={
                  pdfMode === "pre"
                    ? t("Preview Pre-estimate")
                    : t("Preview Final Estimate")
                }
              >
                <Eye size={20} aria-hidden="true" />
              </Button>
              <Button
                className={preview ? "export-pdf" : undefined}
                busy={exporting === "pdf"}
                disabled={!!exporting || busy}
                onClick={() => exportFile("pdf")}
                aria-label={
                  pdfMode === "pre"
                    ? t("Download estimate PDF")
                    : t("Download Final PDF")
                }
                title={
                  pdfMode === "pre"
                    ? t("Download estimate PDF")
                    : t("Download Final PDF")
                }
              >
                {preview ? (
                  <FileText
                    className="export-pdf-icon"
                    size={20}
                    aria-hidden="true"
                  />
                ) : (
                  <Download size={20} aria-hidden="true" />
                )}
                {preview && <span>PDF</span>}
              </Button>
              <Button
                className={preview ? "export-excel" : undefined}
                busy={exporting === "xlsx"}
                disabled={!!exporting || busy}
                onClick={() => exportFile("xlsx")}
                aria-label={t("Project passport (XLSX)")}
                title={t("Project passport (XLSX)")}
              >
                <FileSpreadsheet
                  className={preview ? "export-excel-icon" : undefined}
                  size={20}
                  aria-hidden="true"
                />
                {preview && <span>Excel</span>}
              </Button>
            </div>
          </section>
        </aside>
      </div>
      <ModalPresence>
        {proposal ? (
          <EstimatePdfPreview
            key={`${estimate.id}:${pdfMode}:${pdfRevision}`}
            mode={pdfMode}
            filename={pdfFilename}
            loadPdf={loadPdf}
            checks={pdfMode === "final" ? finalChecks.data : undefined}
            onClose={() => setProposal(false)}
          />
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {rangeTrial && selectedRangeZone && selectedRange ? (
          <ZoneRangeForm
            key={selectedRangeZone.id}
            label={selectedRangeZone.label}
            value={selectedRange}
            onClose={() => setRangeZone(null)}
            onSave={(options) =>
              mutate(() =>
                patch(
                  `/estimates/${id}/zones/${selectedRangeZone.id}/price-range`,
                  options,
                ),
              )
            }
          />
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {notesEnabled && noteTarget ? (
          <PresentationNotesForm
            key={noteTarget.id}
            label={noteTarget.label}
            notes={
              estimate.pdf_layout?.zone_presentation_notes_trial?.[
                noteTarget.id
              ]?.notes || []
            }
            onClose={() => setNotesZone(null)}
            onSave={(notes) =>
              mutate(() =>
                patch(
                  `/estimates/${id}/zones/${noteTarget.id}/presentation-notes`,
                  { notes },
                ),
              )
            }
          />
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {agreementForm && agreementEnabled ? (
          <ServiceAgreement
            estimateId={estimate.id}
            mode={pdfMode}
            onClose={() => setAgreementForm(false)}
            onSaved={refresh}
          />
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {taxForm ? (
          <PresentationTaxForm
            estimateId={estimate.id}
            showTotal={presentationVisibility.show_grand_total}
            onClose={() => setTaxForm(false)}
            onSave={(value) =>
              mutate(() => patch(`/estimates/${id}/presentation-tax`, value))
            }
          />
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {details ? (
          <EstimateForm
            estimate={estimate}
            onClose={() => setDetails(false)}
            onSave={async (data) => {
              await patch(`/estimates/${id}`, data);
              await refresh();
              notify("Estimate details saved");
            }}
          />
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {zoneForm ? (
          <ZoneForm
            zone={zoneForm === "edit" ? zone : undefined}
            count={zones.length}
            onClose={() => setZoneForm(null)}
            onSave={async (data) => {
              const saved =
                zoneForm === "edit" && zone
                  ? await patch<Zone>(`/estimates/${id}/zones/${zone.id}`, data)
                  : await post<Zone>(`/estimates/${id}/zones`, data);
              await refresh();
              selectZone(saved.id);
              setPanel("estimate");
              notify("Zone saved");
            }}
          />
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {adding && zone ? (
          <AddItems
            canEditPriceBook={canAccess(me, "price_book")}
            zone={zone}
            initial={adding}
            onClose={() => setAdding(null)}
            onAdd={addItems}
            onBatch={addBatch}
            onParseBatch={(text) =>
              post<{ rows: AIParsedRow[] }>(`/estimates/${id}/manual-parse`, {
                text,
              })
            }
          />
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {ai && zone ? (
          <AiInput
            estimateId={estimate.id}
            zoneId={zone.id}
            onClose={() => setAi(false)}
            onApplied={refresh}
          />
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {deletingZone ? (
          <Confirm
            title={t("Delete this zone?")}
            action={t("Delete zone")}
            busy={busy}
            onClose={() => setDeletingZone(null)}
            onConfirm={() =>
              mutate(async () => {
                await remove(`/estimates/${id}/zones/${deletingZone.id}`);
                setDeletingZone(null);
              }, "Zone deleted")
            }
          >
            {t(
              "“{0}” and its line items will be permanently removed. This cannot be restored from Trash.",
              deletingZone.label,
            )}
          </Confirm>
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {deletingItem ? (
          <Confirm
            title={t("Remove this line item?")}
            action={t("Remove item")}
            busy={busy}
            onClose={() => setDeletingItem(null)}
            onConfirm={() =>
              mutate(async () => {
                await remove(`/estimates/${id}/line-items/${deletingItem.id}`);
                setDeletingItem(null);
              }, "Line item removed")
            }
          >
            {t("“{0}” will be removed from this zone.", deletingItem.name)}
          </Confirm>
        ) : null}
      </ModalPresence>
    </div>
  );
}
