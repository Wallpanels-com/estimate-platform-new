import { useContext } from "react";
import { HRCounts } from "./ReplyNotice";
import { NavLink, useLocation } from "react-router-dom";
import { canAccess, HR_PREVIEW_PAGES, EMPLOYEE_GRANTS } from "../lib/access";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { TabLine, useRevealCurrent } from "./PortalDesign";
import { useQueryClient } from "@tanstack/react-query";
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
  if (!hr && !pathname.startsWith("/employee-pilot/")) return null;
  const pages = hr ? HR_PREVIEW_PAGES : EMPLOYEE_GRANTS;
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
              if (hr && p.section !== "profile" && p.section !== "tasks")
                warmSection(client, user, p.section);
            }}
            onPointerDown={() => {
              if (hr && p.section !== "profile" && p.section !== "tasks")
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
            {pathname === p.path && <TabLine />}
          </NavLink>
        ))}
    </nav>
  );
}
