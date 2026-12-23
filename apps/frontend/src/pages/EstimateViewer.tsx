import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Eye } from "lucide-react";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { request, money, dateLabel, errorMessage } from "../lib/api";
import type { Estimate, LineItem } from "../lib/types";
import { estimateHeading, estimateSubtitle } from "../lib/estimateHeading";
import { zonePriceLabel, zoneTotalLabel } from "../components/ZonePrices";
import ProtectedImage from "../components/ProtectedImage";
import { Loading, ErrorNotice } from "../components/ui";
import "./estimate-viewer.css";

function Items({ items }: { items: LineItem[] }) {
  return (
    <>
      {items.map((item) => (
        <div key={item.id} className="ev-item">
          <div>
            <strong>{item.name}</strong>
            {item.description && <p>{item.description}</p>}
          </div>
          <span>
            {Number(item.quantity)} {item.unit}
            {!item.is_tbd && <> × {money(item.unit_price)}</>}
          </span>
          <strong>{item.is_tbd ? "TBD" : money(item.total_price)}</strong>
        </div>
      ))}
    </>
  );
}

// No builder effects, autosave, generated documents or editable inputs in this route.
export default function EstimateViewer() {
  const { id } = useParams();
  const { user } = useAuth();
  const { language, t } = useI18n();
  const ru = language === "ru";
  const query = useQuery({
    queryKey: ["estimate-view", user?.id, id],
    queryFn: ({ signal }) => request<Estimate>(`/estimates/${id}`, { signal }),
    retry: false,
  });
  const e = query.data;
  const title = estimateHeading(e?.title) || e?.project_name || t("Estimate");
  const prices = e?.zone_price_presentation?.enabled
    ? e.zone_price_presentation
    : null;
  const general = e?.line_items.filter((item) => !item.zone_id) ?? [];
  return (
    <main className="estimate-viewer">
      <nav>
        <Link to="/" className="button secondary">
          <ArrowLeft size={16} />
          {t("Estimates")}
        </Link>
        <span>
          <Eye size={16} />
          {ru ? "Только обзор" : "View only"}
        </span>
      </nav>
      {query.isLoading ? (
        <Loading layout="viewer" />
      ) : query.error ? (
        <ErrorNotice retry={() => void query.refetch()}>
          {errorMessage(query.error)}
        </ErrorNotice>
      ) : (
        e && (
          <>
            <header>
              <div>
                <h1>{title}</h1>
                <p>{estimateSubtitle(title, e.client_name, e.project_name)}</p>
              </div>
              <div className="ev-total">
                <span>{ru ? "Общая сумма" : "Total"}</span>
                <strong>
                  {prices
                    ? prices.complete
                      ? zoneTotalLabel(prices)
                      : t("Total pending")
                    : (zonePriceLabel(e.manual_total_trial ?? undefined) ??
                      money(e.final_total))}
                </strong>
              </div>
            </header>
            <div className="ev-meta">
              <strong>
                {t(
                  e.type === "final"
                    ? "Final"
                    : e.type === "quick"
                      ? "Quick estimate"
                      : "Pre-estimate",
                )}
              </strong>
              <span>
                {ru ? "Подготовил" : "Prepared by"}{" "}
                {e.prepared_by || e.created_by_name || "—"}
              </span>
              <time>{dateLabel(e.updated_at)}</time>
            </div>
            {e.description && <p>{e.description}</p>}
            {e.images?.some((photo) => !photo.zone_id) && (
              <div className="ev-photos">
                {e.images
                  .filter((photo) => !photo.zone_id)
                  .map((photo) => (
                    <ProtectedImage
                      key={photo.id}
                      imageId={photo.id}
                      alt={title}
                    />
                  ))}
              </div>
            )}
            {e.zones.map((z) => (
              <section key={z.id}>
                <h2>
                  {z.label || z.room_name || z.wall_name}
                  <span>
                    {prices
                      ? (zonePriceLabel(prices.prices[z.id]) ?? "—")
                      : money(z.subtotal)}
                  </span>
                </h2>
                {z.notes && <p>{z.notes}</p>}
                {z.images.length > 0 && (
                  <div className="ev-photos">
                    {z.images.map((photo) => (
                      <ProtectedImage
                        key={photo.id}
                        imageId={photo.id}
                        alt={z.label}
                      />
                    ))}
                  </div>
                )}
                <Items items={z.line_items} />
              </section>
            ))}
            {!!general.length && (
              <section>
                <h2>{ru ? "Общие работы" : "General work"}</h2>
                <Items items={general} />
              </section>
            )}
            {e.notes && (
              <section>
                <h2>{ru ? "Примечания" : "Notes"}</h2>
                <p>{e.notes}</p>
              </section>
            )}
          </>
        )
      )}
    </main>
  );
}
