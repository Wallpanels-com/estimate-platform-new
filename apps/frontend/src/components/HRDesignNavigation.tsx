import { useEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, NavLink, useLocation } from "react-router-dom";
import {
  BarChart3,
  BriefcaseBusiness,
  CalendarDays,
  ChevronDown,
  ClipboardCheck,
  Files,
  LayoutDashboard,
  Settings2,
  Users,
  Wallet,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { HR_PREVIEW_PAGES, firstPage } from "../lib/access";
import { useI18n } from "../lib/i18n";
import { isEmbedded } from "../lib/portal";
import "./hr-design-navigation.css";

const sectionIcons = {
  overview: LayoutDashboard,
  recruitment: BriefcaseBusiness,
  employees: Users,
  leave: CalendarDays,
  documents: Files,
  onboarding: ClipboardCheck,
  compensation: Wallet,
  analytics: BarChart3,
  settings: Settings2,
};

/** HR3's private trial flag is independent of HR2 grants and administrator roles. */
export function HRDesignGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user?.hr_design_enabled === true ? (
    children
  ) : (
    <Navigate to={firstPage(user)} replace />
  );
}

export function HRDesignLanding() {
  const { user } = useAuth();
  return (
    <Navigate
      to={
        user?.hr_design_enabled === true
          ? "/hr-design/overview"
          : firstPage(user)
      }
      replace
    />
  );
}

export default function HRDesignNavigation({
  collapsed = false,
  pendingCount = 0,
}: {
  collapsed?: boolean;
  pendingCount?: number;
}) {
  const { user } = useAuth();
  const { language } = useI18n();
  const { pathname } = useLocation();
  const active =
    pathname === "/hr-design" || pathname.startsWith("/hr-design/");
  const group = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [mobile, setMobile] = useState(
    () => window.matchMedia("(max-width: 767px)").matches,
  );
  const popup = collapsed || mobile || isEmbedded;
  const [open, setOpen] = useState(active && !popup);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const update = () => setMobile(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => setOpen(active && !popup), [pathname, active, popup]);
  useEffect(() => {
    if (!open || !popup) return;
    const closeOutside = (event: PointerEvent) => {
      if (!group.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open, popup]);
  if (user?.hr_design_enabled !== true) return null;
  const title = language === "ru" ? "Для Марьяны 2" : "For Marianna 2";
  return (
    <div
      ref={group}
      className={`hr3-nav-group${active ? " is-active" : ""}${collapsed ? " is-collapsed" : ""}`}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          trigger.current?.focus();
          event.stopPropagation();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="hr3-nav-trigger"
        title={collapsed ? title : undefined}
        aria-label={
          pendingCount
            ? title +
              (language === "ru" ? " · на согласовании " : " · pending ") +
              pendingCount
            : title
        }
        aria-expanded={open}
        aria-controls="hr3-navigation"
        onClick={() => setOpen((value) => !value)}
      >
        <BriefcaseBusiness size={18} strokeWidth={1.5} />
        <span className="nav-label">{title}</span>
        {pendingCount > 0 && (
          <span
            aria-hidden
            className="hr-queue-count"
            title={language === "ru" ? "На согласовании" : "Pending"}
          >
            {pendingCount > 99 ? "99+" : pendingCount}
          </span>
        )}
        <ChevronDown
          size={14}
          className={`hr3-nav-chevron${open ? " is-open" : ""}`}
        />
      </button>
      {open && (
        <div className="hr3-nav-children" id="hr3-navigation">
          {collapsed && <strong>{title}</strong>}
          {HR_PREVIEW_PAGES.map((page) => {
            const Icon = sectionIcons[page.section];
            return (
              <NavLink
                key={page.section}
                to={`/hr-design/${page.section}`}
                onClick={() => {
                  if (popup) setOpen(false);
                }}
              >
                <Icon size={16} strokeWidth={1.5} />
                <span>{language === "ru" ? page.ru : page.label}</span>
              </NavLink>
            );
          })}
        </div>
      )}
    </div>
  );
}
