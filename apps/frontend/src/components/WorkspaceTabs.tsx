import { useContext } from "react";
import { HRCounts } from "./ReplyNotice";
import { NavLink, useLocation } from "react-router-dom";
import { canAccess, HR_PREVIEW_PAGES, EMPLOYEE_GRANTS } from "../lib/access";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { TabLine, useRevealCurrent } from "./PortalDesign";
import { request } from "../lib/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { warmSection } from "../lib/hrQuery";
import { useStudio } from "../components/studioContext";
export function WorkspaceTabs() {
  if (!useStudio()) return null;

  return <ActiveTabs />;
}
function ActiveTabs() {
  const { user } = useAuth();
  const counts = useContext(HRCounts);
  const { language } = useI18n();
  const { pathname } = useLocation();
  const client = useQueryClient();
  const ref = useRevealCurrent();
  const hr = pathname.startsWith("/hr-preview/");
  const video = useQuery({
    queryKey: ["interview-badge", user?.id],
    queryFn: () => request<{ pending: number }>("/hr/video-interviews/badge"),
    enabled:
      !!(user?.owner_preview || user?.hr_preview_pilot) &&
      hr &&
      canAccess(user, "hr_preview_recruitment"),
    refetchInterval: 60000,
    staleTime: 30000,
    retry: false,
  });
  const docs = useQuery({
    queryKey: ["corporate-badge", user?.id, hr],
    queryFn: () =>
      request<{ count: number }>(
        "/corporate/" + (hr ? "hr" : "mine") + "/badge",
      ),
    enabled:
      (hr || pathname.startsWith("/employee-pilot/")) &&
      canAccess(user, hr ? "hr_preview_documents" : "employee_pilot_documents"),
    refetchInterval: 20000,
    refetchOnWindowFocus: "always",
    staleTime: 10000,
    retry: false,
  });
  if (!hr && !pathname.startsWith("/employee-pilot/")) return null;
  type HRPage = (typeof HR_PREVIEW_PAGES)[number];
  type Tab = Omit<HRPage, "section" | "path" | "ru" | "label"> & {
    section: HRPage["section"] | "video" | "reports";
    path: string;
    ru: string;
    label: string;
  };
  const pages = hr
    ? HR_PREVIEW_PAGES.flatMap<Tab>((p) =>
        (user?.owner_preview || user?.hr_preview_pilot) &&
        p.section === "recruitment"
          ? [
              p,
              {
                ...p,
                section: "video" as const,
                path: "/hr-preview/video-interviews",
                ru: "Видеоинтервью",
                label: "Video interviews",
              },
              {
                ...p,
                section: "reports" as const,
                path: "/hr-preview/reports",
                ru: "Отчёты",
                label: "Reports",
              },
            ]
          : [p],
      )
    : EMPLOYEE_GRANTS;
  const ru = language === "ru";
  return (
    <nav
      className="design-tabs"
      ref={ref}
      aria-label={
        hr
          ? ru
            ? "HR отдел"
            : "HR department"
          : ru
            ? "Личный кабинет"
            : "My workspace"
      }
    >
      {pages
        .filter((p) => canAccess(user, p.key))
        .map((p) => (
          <NavLink
            key={p.path}
            to={p.path}
            onFocus={() => {
              if (
                hr &&
                p.section !== "video" &&
                p.section !== "reports" &&
                p.section !== "profile" &&
                p.section !== "tasks"
              )
                warmSection(client, user, p.section);
            }}
            onPointerDown={() => {
              if (
                hr &&
                p.section !== "video" &&
                p.section !== "reports" &&
                p.section !== "profile" &&
                p.section !== "tasks"
              )
                warmSection(client, user, p.section);
            }}
          >
            <span data-en={p.label} data-ru={p.ru}>
              {ru ? p.ru : p.label}
            </span>
            {hr && p.section === "recruitment" && counts.mail > 0 && (
              <b className="studio-count">{counts.mail}</b>
            )}
            {hr && p.section === "leave" && counts.leave > 0 && (
              <b className="studio-count">{counts.leave}</b>
            )}
            {hr && p.section === "video" && !!video.data?.pending && (
              <b className="studio-count">{video.data.pending}</b>
            )}
            {p.section === "documents" && !!docs.data?.count && (
              <b className="studio-count">{docs.data.count}</b>
            )}
            {(pathname === p.path ||
              (hr &&
                p.section === "documents" &&
                pathname === p.path + "/library")) && <TabLine />}
          </NavLink>
        ))}
      {!hr && user?.owner_preview && (
        <NavLink to="/employee-pilot/board">
          <span data-en="Board" data-ru="Доска">{ru ? "Доска" : "Board"}</span>
          {pathname === "/employee-pilot/board" && <TabLine />}
        </NavLink>
      )}
    </nav>
  );
}
