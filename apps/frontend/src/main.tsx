import React, { Suspense, lazy, useEffect, useLayoutEffect } from "react";
import ReactDOM from "react-dom/client";
import {
  BrowserRouter,
  useLocation,
  Navigate,
  Outlet,
  Route,
  Routes,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "./lib/auth";
import { ApiError } from "./lib/api";
import { RouteLoading } from "./components/PulseLoading";
import { ErrorNotice, NoticeProvider } from "./components/ui";
import PortalEmbed from "./components/PortalEmbed";
import Shell from "./components/Shell";
import ButtonHints from "./components/ButtonHints";
import { PageGate, NoPageAccess } from "./components/PageGate";
import { HRPreviewLanding } from "./components/HRPreviewNavigation";
import {
  EmployeeGate,
  EmployeeLanding,
  EMPLOYEE_PAGES,
} from "./components/EmployeeNavigation";
import { managersQuery, registerQuery } from "./lib/estimateQueries";
import { paymentsQuery } from "./lib/paymentQuery";
import { canAccess, HR_PREVIEW_PAGES } from "./lib/access";
import ErrorBoundary from "./components/ErrorBoundary";
import Auth from "./pages/Auth";
import StaffFeedback from "./components/StaffFeedback";
import Estimates from "./pages/Estimates";
import { defaultReport, marketingQuery, marketingPeriod, reportScope } from "./components/crm/reportQuery";
import { pageForPath, shareImport, watchPageIntent } from "./lib/pageIntent";
import "./styles.css";
import "./workspace-preview.css";
import { LanguageProvider, useI18n } from "./lib/i18n";
const code = {
  Onboarding: shareImport(() => import("./pages/Onboarding")),
  Builder: shareImport(() => import("./pages/Builder")),
  PriceBook: shareImport(() => import("./pages/PriceBook")),
  QuickEstimate: shareImport(() => import("./pages/QuickEstimate")),
  Staff: shareImport(() => import("./pages/Staff")),
  HRReports: shareImport(() => import("./pages/HRReports")),
  VideoInterviews: shareImport(() => import("./pages/VideoInterviews")),
  HR: shareImport(() => import("./pages/HR")),
  HRPreview: shareImport(() => import("./pages/HRPreview")),
  PersonalBoard: shareImport(() => import("./pages/board/Board")),
  EmployeePilot: shareImport(() => import("./pages/EmployeePilot")),
  Users: shareImport(() => import("./pages/Users")),
  CRMReports: shareImport(() => import("./pages/CRMReports")),
  SalesControl: shareImport(() => import("./pages/SalesControl")),
  Payments: shareImport(() => import("./pages/Payments")),
};
const Onboarding = lazy(code.Onboarding);
const Builder = lazy(code.Builder);
const EstimateViewer = lazy(() => import("./pages/EstimateViewer"));
function EstimateRoute() {
  const { user } = useAuth();
  return user?.estimate_mode === "view" ? <EstimateViewer /> : <Builder />;
}
const PriceBook = lazy(code.PriceBook);
const QuickEstimate = lazy(code.QuickEstimate);
const Staff = lazy(code.Staff);
const CandidateView = lazy(() => import("./pages/CandidateView"));
const InterviewPortal = lazy(() => import("./pages/InterviewPortal"));
const HR = lazy(code.HR);
const HRReports = lazy(code.HRReports);
const VideoInterviews = lazy(code.VideoInterviews);
const HRPreview = lazy(code.HRPreview);
const PersonalBoard = lazy(code.PersonalBoard);
const EmployeePilot = lazy(code.EmployeePilot);
const Users = lazy(code.Users);
const CRMReports = lazy(code.CRMReports);
const SalesControl = lazy(code.SalesControl);
const Payments = lazy(code.Payments);
const client = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (attempt, error) =>
        !(error instanceof ApiError && error.status < 500) && attempt < 1,
      staleTime: 15_000,
      refetchOnWindowFocus: false,
    },
  },
});
function ScrollToTop() {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [pathname]);
  return null;
}
const StudioSurface = lazy(() => import("./components/StudioSurface"));
function Protected() {
  const ru = useI18n().language === "ru";
  const { token, loading, user } = useAuth();
  useEffect(() => {
    if (!token || loading || !user?.is_active) return;
    return watchPageIntent(user, (page) => {
      void code[page]().catch(() => {});
      if (
        page === "CRMReports" &&
        user.crm_reports_enabled &&
        location.pathname !== "/crm-reports"
      ) {
        void client.prefetchQuery(defaultReport(reportScope(user)));
      }
    });
  }, [token, loading, user]);
  return !token ? (
    <Navigate to="/login" replace />
  ) : loading ? (
    <RouteLoading full />
  ) : !user ? (
    <ErrorNotice retry={() => window.location.reload()}>
      {ru
        ? "Не удалось проверить доступ. Попробуйте снова."
        : "Could not check your access. Please try again."}
    </ErrorNotice>
  ) : user.is_active && user.studio_enabled === true ? (
    <StudioSurface key={user.id} />
  ) : (
    <Outlet />
  );
}
function App() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  // Start the requested workspace in parallel with the Studio shell. Only
  // after authentication, with the same access gates and query keys as the page.
  const page = user && pageForPath(pathname, user);
  const register =
    user && canAccess(user, pathname === "/trash" ? "trash" : "estimates");
  const crmScope =
    page === "CRMReports" && user ? reportScope(user) : undefined;
  const account = user?.is_active && user.studio_enabled ? user.id : undefined;
  useEffect(() => {
    if (!account) return;
    if (page && page !== "Builder") void code[page]().catch(() => {});
    if (register && (pathname === "/" || pathname === "/trash")) {
      void client.prefetchQuery(registerQuery(pathname === "/trash"));
      if (pathname === "/") void client.prefetchQuery(managersQuery(account));
    } else if (crmScope) {
      // Read the entry URL only on route entry. In-page tab changes keep the chosen dates.
      const marketing = new URLSearchParams(window.location.search).get("tab") === "marketing";
      if (marketing) void client.prefetchQuery(marketingQuery(crmScope, marketingPeriod()));
      else void client.prefetchQuery(defaultReport(crmScope));
    } else if (page === "Payments") {
      void client.prefetchQuery(paymentsQuery(account));
    }
  }, [account, pathname, page, register, crmScope]);
  return (
    <Suspense fallback={<RouteLoading full />}>
      <Routes>
        <Route path="/i" element={<InterviewPortal />} />
        <Route path="/interview" element={<InterviewPortal />} />
        <Route path="/login" element={<Auth />} />
        <Route path="/register" element={<Auth register />} />
        <Route element={<Protected />}>
          <Route element={<Shell />}>
            <Route path="crm-reports" element={<CRMReports />} />
            <Route path="sales-control" element={<SalesControl />} />
            <Route path="payments" element={<Payments />} />
            <Route path="hr-preview" element={<HRPreviewLanding />} />
            {HR_PREVIEW_PAGES.map((page) => (
              <Route
                key={page.key}
                path={page.path}
                element={
                  <PageGate page={page.key}>
                    {page.section === "recruitment" ? (
                      <HR workspace />
                    ) : (
                      <HRPreview section={page.section} />
                    )}
                  </PageGate>
                }
              />
            ))}
            <Route
              path="hr-preview/documents/library"
              element={
                <PageGate page="hr_preview_documents">
                  {user?.owner_preview || user?.hr_preview_pilot ? (
                    <Navigate
                      to="/hr-preview/documents?view=corporate"
                      replace
                    />
                  ) : (
                    <Navigate to="/" replace />
                  )}
                </PageGate>
              }
            />
            <Route
              path="hr-preview/reports"
              element={
                <PageGate page="hr_preview_recruitment">
                  {user?.owner_preview || user?.hr_preview_pilot ? (
                    <HRReports />
                  ) : (
                    <Navigate to="/" replace />
                  )}
                </PageGate>
              }
            />
            <Route
              path="hr-preview/video-interviews"
              element={
                <PageGate page="hr_preview_recruitment">
                  {user?.owner_preview || user?.hr_preview_pilot ? (
                    <VideoInterviews />
                  ) : (
                    <Navigate to="/" replace />
                  )}
                </PageGate>
              }
            />
            <Route path="hr-preview/*" element={<HRPreviewLanding />} />
            {/* Preserve old bookmarks without mounting a second HR workspace. */}
            {HR_PREVIEW_PAGES.map((page) => (
              <Route
                key={`legacy-hr-${page.section}`}
                path={`/hr-design/${page.section}`}
                element={<Navigate to={page.path} replace />}
              />
            ))}
            <Route path="hr-design/*" element={<HRPreviewLanding />} />
            <Route path="employee-pilot" element={<EmployeeLanding />} />
            {EMPLOYEE_PAGES.map((page) => (
              <Route
                key={`employee-pilot-${page.section}`}
                path={`/employee-pilot/${page.section}`}
                element={
                  <EmployeeGate section={page.section}>
                    {page.section === "board" ? <PersonalBoard key={user?.id} /> : <EmployeePilot section={page.section} />}
                  </EmployeeGate>
                }
              />
            ))}
            <Route path="employee-pilot/*" element={<EmployeeLanding />} />
            <Route
              index
              element={
                <PageGate page="estimates">
                  <Estimates />
                </PageGate>
              }
            />
            <Route path="access" element={<NoPageAccess />} />
            <Route
              path="hr"
              element={
                <PageGate page="hr">
                  <HR />
                </PageGate>
              }
            />
            <Route
              path="hr/staff"
              element={
                <PageGate page="hr">
                  <Staff />
                </PageGate>
              }
            />
            <Route
              path="onboarding"
              element={
                <Suspense fallback={<RouteLoading />}>
                  <Onboarding />
                </Suspense>
              }
            />
            <Route
              path="trash"
              element={
                <PageGate page="trash">
                  <Estimates trash />
                </PageGate>
              }
            />
            <Route
              path="price-book"
              element={
                <Suspense fallback={<RouteLoading />}>
                  <PageGate page="price_book">
                    <PriceBook />
                  </PageGate>
                </Suspense>
              }
            />
            <Route
              path="users"
              element={
                <Suspense fallback={<RouteLoading />}>
                  <PageGate page="users">
                    <Users />
                  </PageGate>
                </Suspense>
              }
            />
            <Route
              path="pricing-config"
              element={<Navigate to="/price-book" replace />}
            />
            <Route
              path="quick-estimate"
              element={
                <Suspense fallback={<RouteLoading />}>
                  <PageGate page="quick_estimate">
                    <QuickEstimate />
                  </PageGate>
                </Suspense>
              }
            />
          </Route>
          <Route path="estimates/:id" element={<EstimateRoute />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LanguageProvider>
      <QueryClientProvider client={client}>
        <NoticeProvider>
          <BrowserRouter>
            {window.location.pathname.replace(/\/$/, "") ===
            "/candidate-view" ? (
              <ErrorBoundary>
                <Suspense fallback={<RouteLoading full />}>
                  <CandidateView />
                </Suspense>
              </ErrorBoundary>
            ) : (
              <AuthProvider>
                <ScrollToTop />
                <ButtonHints />
                <ErrorBoundary>
                  <PortalEmbed>
                    <App />
                  </PortalEmbed>
                </ErrorBoundary>
                <StaffFeedback />
              </AuthProvider>
            )}
          </BrowserRouter>
        </NoticeProvider>
      </QueryClientProvider>
    </LanguageProvider>
  </React.StrictMode>,
);
