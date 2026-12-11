import { useEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, NavLink, useLocation } from "react-router-dom";
import { ChevronDown, UserRound } from "lucide-react";
import { useAuth } from "../lib/auth";
import { firstPage } from "../lib/access";
import { useI18n } from "../lib/i18n";
import { isEmbedded } from "../lib/portal";
import "./employee-navigation.css";

export const EMPLOYEE_PAGES = [
  { section: "overview", ru: "Обзор", label: "Overview" },
  { section: "leave", ru: "Отпуск и больничный", label: "Leave & sick leave" },
  { section: "tasks", ru: "Мои задачи", label: "My tasks" },
  { section: "documents", ru: "Документы", label: "Documents" },
  { section: "onboarding", ru: "Адаптация", label: "Onboarding" },
  { section: "profile", ru: "Мой профиль", label: "My profile" },
] as const;

/** Employee pilot access is an explicit server flag, not an administrator grant. */
export function EmployeeGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user?.employee_pilot_enabled === true ? (
    children
  ) : (
    <Navigate to={firstPage(user)} replace />
  );
}

export function EmployeeLanding() {
  const { user } = useAuth();
  return (
    <Navigate
      to={
        user?.employee_pilot_enabled === true
          ? "/employee-pilot/overview"
          : firstPage(user)
      }
      replace
    />
  );
}

export default function EmployeeNavigation({
  collapsed = false,
}: {
  collapsed?: boolean;
}) {
  const { user } = useAuth();
  const { language } = useI18n();
  const { pathname } = useLocation();
  const active =
    pathname === "/employee-pilot" || pathname.startsWith("/employee-pilot/");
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
    const outside = (event: PointerEvent) => {
      if (!group.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, popup]);
  if (user?.employee_pilot_enabled !== true) return null;
  const title = language === "ru" ? "Для сотрудника" : "For employee";
  return (
    <div
      ref={group}
      className={`hr2-nav-group employee-nav-group${active ? " is-active" : ""}${collapsed ? " is-collapsed" : ""}`}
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
        className="hr2-nav-trigger employee-nav-trigger"
        title={collapsed ? title : undefined}
        aria-label={title}
        aria-expanded={open}
        aria-controls="employee-navigation"
        onClick={() => setOpen((value) => !value)}
      >
        <UserRound size={18} strokeWidth={1.5} />
        <span className="nav-label">{title}</span>
        <ChevronDown
          size={14}
          className={`hr2-nav-chevron${open ? " is-open" : ""}`}
        />
      </button>
      {open && (
        <div
          className="hr2-nav-children employee-nav-children"
          id="employee-navigation"
        >
          {collapsed && <strong>{title}</strong>}
          {EMPLOYEE_PAGES.map((page) => (
            <NavLink
              key={page.section}
              to={`/employee-pilot/${page.section}`}
              onClick={() => {
                if (popup) setOpen(false);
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
