import { useStudio } from "./studioContext";
import { DesignHeader } from "./DesignNavigation";
import { HRCounts, useReplyCounts } from "./ReplyNotice";
import { useHRTeam } from "../lib/useHRTeam";
import { useEmployeePilot } from "../lib/useEmployeePilot";
import { useQueryClient } from "@tanstack/react-query";
import { paymentsQuery } from "../lib/paymentQuery";
import { Suspense, useEffect, useRef, useState } from "react";
import { LanguageSwitch, useI18n } from "../lib/i18n";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  FileText,
  BookOpen,
  WandSparkles,
  Trash2,
  LogOut,
  Users,
  Activity,
  ChartNoAxesCombined,
  Receipt,
  BriefcaseBusiness,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { embeddedModule, isEmbedded } from "../lib/portal";
import { canAccess, firstPage } from "../lib/access";
import { Button, Loading } from "./ui";
import { warmSection } from "../lib/hrQuery";
import { HR_PREVIEW_PAGES } from "../lib/access";
import HRPreviewNavigation from "./HRPreviewNavigation";
import EmployeeNavigation from "./EmployeeNavigation";
export function Brand() {
  const { user } = useAuth();
  return (
    <span className="brand" translate="no">
      <img
        className="brand-logo"
        src="/brand/wallpanels-verona-transparent.png"
        alt="WALLPANELS.COM — By VERONA HOME"
        width={2172}
        height={724}
      />
      {!user?.workspace_preview_enabled && <small>Estimate Platform</small>}
    </span>
  );
}
export default function Shell() {
  const studio = useStudio();
  const { t, language } = useI18n();
  const crmTitle = language === "ru" ? "Отчёты CRM" : "CRM reports";

  const { user, signOut } = useAuth();
  const { pathname } = useLocation();
  const client = useQueryClient();
  useEmployeePilot({ watch: true });
  const { pendingCount } = useHRTeam(true);
  const replies = useReplyCounts(
    studio && canAccess(user, "hr_preview_recruitment") ? user?.id : undefined,
    true,
  );
  const mail =
    replies.data?.reduce((total, item) => total + item.count, 0) ?? 0;
  const warmPayments = () => {
    if (!user?.workspace_preview_enabled || !canAccess(user, "payments"))
      return;
    void import("../pages/Payments").catch(() => {});
    void client.prefetchQuery(paymentsQuery(user.id));
  };
  useEffect(() => {
    if (!user?.workspace_preview_enabled || !canAccess(user, "payments"))
      return;
    const timer = window.setTimeout(warmPayments, 500);
    return () => window.clearTimeout(timer);
  }, [user?.id, user?.workspace_preview_enabled, user?.page_access, client]);
  useEffect(() => {
    if (!user?.hr_preview_sections?.length) return;
    const page = HR_PREVIEW_PAGES.find((p) => p.path === pathname);
    if (page) warmSection(client, user, page.section);
    // Prioritize the current screen. Warm the directory only inside the
    // private workspace, never on unrelated pages or for other accounts.
    if (
      (page && page.section !== "employees") ||
      pathname.startsWith("/employee-pilot/")
    ) {
      const timer = window.setTimeout(
        () => warmSection(client, user, "employees"),
        250,
      );
      return () => window.clearTimeout(timer);
    }
  }, [client, user, pathname]);
  const navigation = useRef<HTMLElement>(null);
  useEffect(() => {
    if (
      !user?.workspace_preview_enabled ||
      !window.matchMedia("(max-width: 767px)").matches
    )
      return;
    const nav = navigation.current;
    const active = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
    if (nav && active)
      nav.scrollLeft +=
        active.getBoundingClientRect().left -
        nav.getBoundingClientRect().left -
        12;
  }, [pathname, user?.workspace_preview_enabled]);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem("wallpanels.nav-collapsed") === "true";
    } catch {
      return false;
    }
  });
  const toggleNavigation = () => {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem("wallpanels.nav-collapsed", String(next));
      } catch {
        // Navigation still works when browser storage is unavailable.
      }
      return next;
    });
  };
  if (isEmbedded && !studio)
    return (
      <div
        className={`embedded-workspace${pathname.startsWith("/employee-pilot") ? " employee-shell" : ""}`}
      >
        {embeddedModule === "estimating" && (
          <nav
            className="embedded-navigation"
            aria-label={t("Estimate navigation")}
          >
            {user?.sales_control_enabled && (
              <NavLink to="/sales-control">Sales Control</NavLink>
            )}
            {user?.crm_reports_enabled && (
              <NavLink to="/crm-reports">{crmTitle}</NavLink>
            )}
            {canAccess(user, "payments") && (
              <NavLink
                to="/payments"
                onPointerEnter={warmPayments}
                onFocus={warmPayments}
              >
                Payments
              </NavLink>
            )}
            <HRPreviewNavigation pendingCount={pendingCount} />
            <EmployeeNavigation />
            {(
              [
                ["estimates", "/", "Estimates"],
                ["quick_estimate", "/quick-estimate", "Quick estimate"],
                ["price_book", "/price-book", "Price book"],
                ["trash", "/trash", "Trash"],
              ] as const
            )
              .filter(([key]) => canAccess(user, key))
              .map(([key, path, label]) => (
                <NavLink key={key} to={path} end={path === "/"}>
                  {t(label)}
                </NavLink>
              ))}
          </nav>
        )}
        <main id="main-content" className="embedded-content">
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    );
  return (
    <div
      className={`app-shell${!studio && collapsed ? " nav-collapsed" : ""}${pathname.startsWith("/hr-preview") ? " hr2-workspace" : ""}${pathname.startsWith("/employee-pilot") ? " hr2-workspace employee-shell" : ""}`}
    >
      <a className="skip-link" href="#main-content">
        {t("Skip to content")}
      </a>
      {studio ? (
        <DesignHeader
          pendingCount={pendingCount + mail}
          warmPayments={warmPayments}
        />
      ) : (
        <aside className="app-nav">
          <div className="nav-brand">
            <NavLink
              to={firstPage(user)}
              className="brand-link"
              aria-label={t("WallPanels home")}
            >
              {collapsed ? (
                <img
                  className="nav-brand-mark"
                  src="/favicon.svg"
                  alt="WallPanels"
                  width={40}
                  height={40}
                />
              ) : (
                <Brand />
              )}
            </NavLink>
            <div className="nav-tools">
              <LanguageSwitch />
              <button
                type="button"
                className="nav-toggle"
                aria-label={t(collapsed ? "Expand menu" : "Collapse menu")}
                title={t(collapsed ? "Expand menu" : "Collapse menu")}
                aria-expanded={!collapsed}
                aria-controls="main-navigation"
                onClick={toggleNavigation}
              >
                {collapsed ? (
                  <PanelLeftOpen size={18} />
                ) : (
                  <PanelLeftClose size={18} />
                )}
              </button>
            </div>
          </div>
          <nav
            ref={navigation}
            id="main-navigation"
            aria-label={t("Main navigation")}
          >
            {user?.sales_control_enabled && (
              <NavLink
                to="/sales-control"
                aria-label="Sales Control"
                title={collapsed ? "Sales Control" : undefined}
              >
                <Activity size={18} />
                <span className="nav-label">Sales Control</span>
              </NavLink>
            )}
            {user?.crm_reports_enabled && (
              <NavLink
                to="/crm-reports"
                aria-label={crmTitle}
                title={collapsed ? crmTitle : undefined}
              >
                <ChartNoAxesCombined size={18} />
                <span className="nav-label">{crmTitle}</span>
              </NavLink>
            )}
            {canAccess(user, "payments") && (
              <NavLink
                to="/payments"
                onPointerEnter={warmPayments}
                onFocus={warmPayments}
                aria-label="Payments"
                title={collapsed ? "Payments" : undefined}
              >
                <Receipt size={18} />
                <span className="nav-label">Payments</span>
              </NavLink>
            )}
            {canAccess(user, "estimates") ? (
              <NavLink
                aria-label={t("Estimates")}
                title={collapsed ? t("Estimates") : undefined}
                to="/"
                end
              >
                <FileText size={18} />
                <span className="nav-label">{t("Estimates")}</span>
              </NavLink>
            ) : null}
            {canAccess(user, "quick_estimate") ? (
              <NavLink
                aria-label={t("Quick estimate")}
                title={collapsed ? t("Quick estimate") : undefined}
                to="/quick-estimate"
              >
                <WandSparkles size={18} />
                <span className="nav-label">{t("Quick estimate")}</span>
              </NavLink>
            ) : null}
            {canAccess(user, "price_book") ? (
              <NavLink
                aria-label={t("Price book")}
                title={collapsed ? t("Price book") : undefined}
                to="/price-book"
              >
                <BookOpen size={18} />
                <span className="nav-label">{t("Price book")}</span>
              </NavLink>
            ) : null}
            {canAccess(user, "hr") ? (
              <NavLink
                aria-label={t("HR department old")}
                title={collapsed ? t("HR department old") : undefined}
                to="/hr"
              >
                <BriefcaseBusiness size={18} />
                <span className="nav-label">{t("HR department old")}</span>
              </NavLink>
            ) : null}
            <HRPreviewNavigation
              pendingCount={pendingCount}
              collapsed={collapsed}
            />
            <EmployeeNavigation collapsed={collapsed} />
            {canAccess(user, "users") ? (
              <NavLink
                aria-label={t("Access")}
                title={collapsed ? t("Access") : undefined}
                to="/users"
              >
                <Users size={18} />
                <span className="nav-label">{t("Access")}</span>
              </NavLink>
            ) : null}
          </nav>
          <div className="nav-footer">
            {canAccess(user, "trash") && (
              <nav aria-label={t("Trash")}>
                <NavLink
                  aria-label={t("Trash")}
                  title={collapsed ? t("Trash") : undefined}
                  to="/trash"
                >
                  <Trash2 size={18} />
                  <span className="nav-label">{t("Trash")}</span>
                </NavLink>
              </nav>
            )}
            <div className="nav-user">
              <span className="avatar" aria-hidden="true">
                {(user?.name || user?.email || "W").slice(0, 1).toUpperCase()}
              </span>
              <div className="min-zero nav-user-details">
                <strong>{user?.name || t("Your account")}</strong>
                <small>{user?.email}</small>
              </div>
              <Button
                variant="ghost"
                aria-label={t("Sign out")}
                title={collapsed ? t("Sign out") : undefined}
                onClick={signOut}
              >
                <LogOut size={17} />
              </Button>
            </div>
          </div>
        </aside>
      )}
      <main id="main-content" className="main-page">
        <HRCounts.Provider value={{ mail, leave: pendingCount }}>
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </HRCounts.Provider>
      </main>
    </div>
  );
}
