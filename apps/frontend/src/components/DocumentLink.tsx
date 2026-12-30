import { Link } from "react-router-dom";
import { FileText, FileSignature } from "lucide-react";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { canAccess } from "../lib/access";
import { useQuery } from "@tanstack/react-query";
import { request, retryHRRead } from "../lib/api";
import "./corporate.css";

export function DocumentLink({
  email,
  mine = false,
  active,
}: {
  email?: string;
  mine?: boolean;
  active?: boolean;
}) {
  const { user } = useAuth(),
    ru = useI18n().language === "ru";
  const enabled = canAccess(
    user,
    mine ? "employee_pilot_documents" : "hr_preview_documents",
  );
  const badge = useQuery({
    queryKey: ["corporate-badge", user?.id, !mine],
    queryFn: () =>
      request<{ count: number; reading?: number }>(
        "/corporate/" + (mine ? "mine" : "hr") + "/badge",
      ),
    enabled: enabled && email === undefined,
    staleTime: 30000,
    retry: retryHRRead,
  }).data;
  const count = badge?.count || 0;
  const read = badge?.reading || 0;
  const onlyRead = count > 0 && read === count;
  if (!enabled || (mine && !count) || (email !== undefined && !email?.trim()))
    return null;
  return (
    <Link
      className="co-entry"
      aria-current={active ? "page" : undefined}
      state={{ email }}
      to={
        mine
          ? onlyRead
            ? "/employee-pilot/documents?view=read"
            : "/employee-pilot/documents?view=sign"
          : "/hr-preview/documents?view=corporate"
      }
    >
      {mine && !onlyRead ? <FileSignature size={17} /> : <FileText size={17} />}
      {mine
        ? ru
          ? onlyRead
            ? "Документы к прочтению"
            : read
              ? "Документы от HR"
              : "Документы на подпись"
          : onlyRead
            ? "Documents to read"
            : read
              ? "HR documents"
              : "Pending signatures"
        : email
          ? ru
            ? "Найти документы по email"
            : "Find documents by email"
          : ru
            ? "Корпоративные документы"
            : "Corporate documents"}
      {!!count && !email && <b className="studio-count">{count}</b>}
    </Link>
  );
}
