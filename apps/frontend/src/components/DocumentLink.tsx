import { Link } from "react-router-dom";
import { Files } from "lucide-react";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { useQuery } from "@tanstack/react-query";
import { request } from "../lib/api";

export function DocumentLink({
  email,
  mine = false,
}: {
  email?: string;
  mine?: boolean;
}) {
  const { user } = useAuth(),
    ru = useI18n().language === "ru";
  const count =
    useQuery({
      queryKey: ["corporate-badge", user?.id, !mine],
      queryFn: () =>
        request<{ count: number }>(
          "/corporate/" + (mine ? "mine" : "hr") + "/badge",
        ),
      enabled: !!user?.owner_preview,
      staleTime: 30000,
      retry: false,
    }).data?.count || 0;
  if (!user?.owner_preview || (mine && !count)) return null;
  return (
    <Link
      className="btn btn-secondary"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        marginBlock: 10,
      }}
      state={{ email }}
      to={mine ? "/employee-pilot/documents" : "/hr-preview/documents/library"}
    >
      <Files size={17} />
      {mine
        ? ru
          ? "Документы на подпись"
          : "Pending signatures"
        : ru
          ? "Корпоративные документы"
          : "Corporate documents"}
      {!!count && !email && <b className="studio-count">{count}</b>}
    </Link>
  );
}
