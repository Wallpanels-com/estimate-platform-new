import { useQueryClient } from "@tanstack/react-query";
import { warmSection } from "../lib/hrQuery";
import { usePopupDismiss } from "./Popup";
import { isEmbedded } from "../lib/portal";
import { useEffect, useRef, useState } from "react";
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
  pendingCount = 0,
}: {
  collapsed?: boolean;
  pendingCount?: number;
}) {
  const { user } = useAuth();
  const { language } = useI18n();
  const client = useQueryClient();
  const { pathname } = useLocation();
  const active = pathname.startsWith("/hr-preview");
  const popup =
    isEmbedded || collapsed || window.matchMedia("(max-width: 767px)").matches;
  const [open, setOpen] = useState(active && !popup);
  useEffect(() => setOpen(active && !popup), [pathname, active, popup]);
  const group = useRef<HTMLDivElement>(null);
  const hover = useRef<number | undefined>(undefined);
  const cancelHint = () => window.clearTimeout(hover.current);
  useEffect(() => cancelHint, [user, open]);
  const trigger = useRef<HTMLButtonElement>(null);
  usePopupDismiss(
    open && popup,
    () => [group.current],
    (reason) => {
      setOpen(false);
      if (reason === "escape") trigger.current?.focus();
    },
  );
  const pages = HR_PREVIEW_PAGES.filter((page) => canAccess(user, page.key));
  if (!pages.length) return null;
  const title = language === "ru" ? "Для Марьяны" : "For Marianna";
  return (
    <div
      ref={group}
      className={`hr2-nav-group${active ? " is-active" : ""}${collapsed ? " is-collapsed" : ""}`}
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
        className="hr2-nav-trigger"
        title={collapsed ? title : undefined}
        aria-label={
          pendingCount
            ? title +
              (language === "ru" ? " · на согласовании " : " · pending ") +
              pendingCount
            : title
        }
        aria-expanded={open}
        aria-controls="hr2-navigation"
        onClick={() => {
          if (!open) {
            warmSection(client, user, "employees");
            warmSection(client, user, "overview");
          }
          setOpen((value) => !value);
        }}
      >
        <BriefcaseBusiness size={18} />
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
              onPointerEnter={() => {
                cancelHint();
                hover.current = window.setTimeout(
                  () => warmSection(client, user, page.section),
                  page.section === "recruitment" ? 180 : 80,
                );
              }}
              onPointerLeave={cancelHint}
              onFocus={() => warmSection(client, user, page.section)}
              onPointerDown={() => warmSection(client, user, page.section)}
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
