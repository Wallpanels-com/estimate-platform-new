import { useEffect, useState } from "react";
import { NavLink, Navigate, useLocation } from "react-router-dom";
import { BriefcaseBusiness, ChevronDown } from "lucide-react";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { HR_PREVIEW_PAGES, canAccess, firstPage } from "../lib/access";
import "./hr-preview-navigation.css";

export function HRPreviewLanding() {
  const { user } = useAuth();
  const first = HR_PREVIEW_PAGES.find((page) => canAccess(user, page.key));
  return <Navigate to={first?.path || firstPage(user)} replace />;
}

export default function HRPreviewNavigation({
  collapsed = false,
}: {
  collapsed?: boolean;
}) {
  const { user } = useAuth();
  const { language } = useI18n();
  const { pathname } = useLocation();
  const active = pathname.startsWith("/hr-preview");
  const [open, setOpen] = useState(active);
  useEffect(() => {
    const popup = collapsed || window.matchMedia("(max-width: 767px)").matches;
    setOpen(active && !popup);
  }, [pathname, collapsed, active]);
  const pages = HR_PREVIEW_PAGES.filter((page) => canAccess(user, page.key));
  if (!pages.length) return null;
  const title = language === "ru" ? "HR отдел 2" : "HR department 2";
  return (
    <div
      className={`hr2-nav-group${active ? " is-active" : ""}${collapsed ? " is-collapsed" : ""}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setOpen(false);
          event.stopPropagation();
        }
      }}
    >
      <button
        type="button"
        className="hr2-nav-trigger"
        title={collapsed ? title : undefined}
        aria-label={title}
        aria-expanded={open}
        aria-controls="hr2-navigation"
        onClick={() => setOpen((value) => !value)}
      >
        <BriefcaseBusiness size={18} />
        <span className="nav-label">{title}</span>
        <ChevronDown
          size={14}
          className={`hr2-nav-chevron${open ? " is-open" : ""}`}
        />
      </button>
      {open && (
        <div className="hr2-nav-children" id="hr2-navigation">
          {collapsed && <strong>{title}</strong>}
          {pages.map((page) => (
            <NavLink
              key={page.key}
              to={page.path}
              onClick={() => {
                if (
                  collapsed ||
                  window.matchMedia("(max-width: 767px)").matches
                )
                  setOpen(false);
              }}
            >
              <span>{language === "ru" ? page.ru : page.label}</span>
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}
