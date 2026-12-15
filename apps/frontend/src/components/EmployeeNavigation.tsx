import { usePopupDismiss } from "./Popup";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, NavLink, useLocation } from "react-router-dom";
import { ChevronDown, UserRound } from "lucide-react";
import { useAuth } from "../lib/auth";
import { firstPage, EMPLOYEE_PAGES, employeeAllowed } from "../lib/access";
import { useI18n } from "../lib/i18n";
import { isEmbedded } from "../lib/portal";
import "./employee-navigation.css";

export { EMPLOYEE_PAGES };
export function EmployeeGate({
  children,
  section,
}: {
  children: ReactNode;
  section?: string;
}) {
  const { user } = useAuth();
  return employeeAllowed(user, section) ? (
    children
  ) : (
    <Navigate to={firstPage(user)} replace />
  );
}

export function EmployeeLanding() {
  const { user } = useAuth();
  const first = EMPLOYEE_PAGES.find((p) => employeeAllowed(user, p.section));
  return (
    <Navigate
      to={first ? "/employee-pilot/" + first.section : firstPage(user)}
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
  usePopupDismiss(
    open && popup,
    () => [group.current],
    (reason) => {
      setOpen(false);
      if (reason === "escape") trigger.current?.focus();
    },
  );
  if (!employeeAllowed(user)) return null;
  const title = language === "ru" ? "Личный кабинет" : "My workspace";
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
          {EMPLOYEE_PAGES.filter((page) =>
            employeeAllowed(user, page.section),
          ).map((page) => (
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
