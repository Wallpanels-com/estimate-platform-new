import StableLabel, { Pair } from "./StableLabel";
import { SignOutIcon } from "@phosphor-icons/react";
import { NavLink, useLocation } from "react-router-dom";

import { motion } from "motion/react";
import {
  UserCircleIcon,
  BriefcaseIcon,
  ChartBarIcon,
  ReceiptIcon,
  FilesIcon,
  BookOpenIcon,
  TrashIcon,
  UsersThreeIcon,
  ChatCircleIcon,
} from "@phosphor-icons/react";
import { canAccess, firstPage } from "../lib/access";
import { useI18n, LanguageSwitch } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { useRevealCurrent } from "./PortalDesign";

function Active() {
  return (
    <motion.span
      layoutId="studio-section"
      className="studio-indicator"
      aria-hidden
    />
  );
}
export function WorkspaceLinks({
  pendingCount = 0,
}: {
  pendingCount?: number;
}) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const workspace = canAccess(user, "hr_workspace");
  return workspace || canAccess(user, "hr") ? (
    <NavLink
      to={workspace ? "/hr-preview" : "/hr"}
      className={pathname === "/hr/staff" ? "active" : undefined}
    >
      {(pathname.startsWith("/hr-preview") ||
        pathname === "/hr/staff" ||
        pathname === "/hr") && <Active />}
      <BriefcaseIcon size={19} />
      <Pair ru="HR отдел" en="HR team" />
      {pendingCount > 0 && <b className="studio-count">{pendingCount}</b>}
    </NavLink>
  ) : null;
}
export function DesignHeader({
  pendingCount,
  warmPayments,
}: {
  pendingCount: number;
  warmPayments: () => void;
}) {
  const { user, signOut } = useAuth();
  const { t, language } = useI18n();
  const ref = useRevealCurrent();
  const { pathname } = useLocation();
  const ru = language === "ru";

  const estimateChild = [
    "/trash",
    "/price-book",
    "/quick-estimate",
    "/pricing-config",
  ].includes(pathname);
  const entries = [
    [canAccess(user, "estimates"), "/", t("Estimates"), FilesIcon],
    // Price book and trash normally live in Estimates. Keep standalone grants reachable.
    [
      !canAccess(user, "estimates") && canAccess(user, "price_book"),
      "/price-book",
      t("Price book"),
      BookOpenIcon,
    ],
    [
      !canAccess(user, "estimates") && canAccess(user, "trash"),
      "/trash",
      t("Trash"),
      TrashIcon,
    ],
    [
      user?.sales_control_enabled,
      "/sales-control",
      "Sales Control",
      ChatCircleIcon,
    ],
    [
      user?.crm_reports_enabled,
      "/crm-reports",
      ru ? "Отчёты CRM" : "CRM reports",
      ChartBarIcon,
    ],
    [canAccess(user, "payments"), "/payments", "Payments", ReceiptIcon],
  ] as const;
  return (
    <header className="studio-head">
      <NavLink
        to={firstPage(user)}
        className="studio-logo"
        aria-label={t("WallPanels home")}
      >
        <img
          src="/brand/wallpanels-verona-transparent.png"
          alt="WallPanels by Verona"
        />
      </NavLink>
      <nav
        id="main-navigation"
        className="studio-sections"
        ref={ref}
        aria-label={t("Main navigation")}
      >
        {canAccess(user, "employee_pilot") && (
          <NavLink to="/employee-pilot">
            {pathname.startsWith("/employee-pilot") && <Active />}
            <UserCircleIcon size={19} />
            <Pair ru="Личный кабинет" en="My workspace" />
          </NavLink>
        )}
        {entries.map(
          ([ok, path, label, Icon]) =>
            ok && (
              <NavLink
                key={path}
                end
                className={path === "/" && estimateChild ? "active" : undefined}
                aria-current={
                  path === "/" && estimateChild ? "location" : "page"
                }
                to={path}
                onPointerEnter={path === "/payments" ? warmPayments : undefined}
                onFocus={path === "/payments" ? warmPayments : undefined}
              >
                {(pathname === path || (path === "/" && estimateChild)) && (
                  <Active />
                )}
                <Icon size={19} />
                {path === "/" ? (
                  <StableLabel text="Estimates" />
                ) : path === "/crm-reports" ? (
                  <Pair ru="Отчёты CRM" en="CRM reports" />
                ) : (
                  label
                )}
              </NavLink>
            ),
        )}
        <WorkspaceLinks pendingCount={pendingCount} />
        {canAccess(user, "users") && (
          <NavLink className="studio-access" to="/users">
            {pathname === "/users" && <Active />}
            <UsersThreeIcon size={19} />
            <StableLabel text="Access" />
          </NavLink>
        )}
      </nav>
      <div className="studio-options">
        {canAccess(user, "users") && (
          <NavLink
            className="studio-access-mobile"
            to="/users"
            aria-label={t("Access")}
          >
            <UsersThreeIcon size={20} />
          </NavLink>
        )}
        <LanguageSwitch />
        <button
          className="studio-logout"
          type="button"
          aria-label={t("Sign out")}
          title={t("Sign out")}
          onClick={signOut}
        >
          <SignOutIcon size={19} />
        </button>
      </div>
    </header>
  );
}
