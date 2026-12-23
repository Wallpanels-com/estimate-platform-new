import {
  canAccess,
  employeeAllowed,
  HR_PREVIEW_PAGES,
  type PageKey,
} from "./access";
import type { User } from "./types";

const destinations = {
  "/quick-estimate": ["quick_estimate", "QuickEstimate"],
  "/price-book": ["price_book", "PriceBook"],
  "/users": ["users", "Users"],
  "/hr": ["hr", "HR"],
  "/hr/staff": ["hr", "Staff"],
  "/payments": ["payments", "Payments"],
} as const satisfies Record<string, readonly [PageKey, string]>;

export function pageForPath(path: string, user: User) {
  if (!user.is_active) return;
  if (path === "/crm-reports")
    return user.crm_reports_enabled ? "CRMReports" : undefined;
  if (path === "/sales-control")
    return user.sales_control_enabled ? "SalesControl" : undefined;
  if (path === "/onboarding") return "Onboarding";
  if (/^\/estimates\/[^/]+$/.test(path))
    return canAccess(user, "estimates") ? "Builder" : undefined;
  if (path === "/employee-pilot/board")
    return employeeAllowed(user, "board") ? "PersonalBoard" : undefined;
  if (path === "/employee-pilot" || path.startsWith("/employee-pilot/"))
    return employeeAllowed(user, path.split("/")[2])
      ? "EmployeePilot"
      : undefined;
  if (path === "/hr-preview" || path === "/hr-design")
    return canAccess(user, "hr_workspace") ? "HRPreview" : undefined;
  if (canAccess(user, "hr_preview_recruitment")) {
    if (path === "/hr-preview/reports") return "HRReports";
    if (path === "/hr-preview/video-interviews") return "VideoInterviews";
    if (path === "/hr-preview/recruitment") return "HR";
  }
  const section = HR_PREVIEW_PAGES.find(
    (p) => p.path === path || path === "/hr-design/" + p.section,
  );
  if (section && canAccess(user, section.key)) return "HRPreview";
  const match = destinations[path as keyof typeof destinations];
  if (match && canAccess(user, match[0])) return match[1];
}

// Share the same import between an intent hint and React.lazy. A speculative
// failure must leave the real navigation free to retry.
export function shareImport<T>(load: () => Promise<T>) {
  let flight: Promise<T> | undefined;
  return () =>
    (flight ??= load().catch((error) => {
      flight = undefined;
      throw error;
    }));
}

export function mayWarm() {
  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  return (
    !document.hidden &&
    navigator.onLine !== false &&
    !connection?.saveData &&
    !["slow-2g", "2g", "3g"].includes(connection?.effectiveType || "")
  );
}

function targetPath(element: Element) {
  if (element.tagName === "BUTTON") {
    const group = element.getAttribute("aria-controls");
    if (group === "hr2-navigation") return "/hr-preview";
    if (group === "employee-navigation") return "/employee-pilot";
  }
  if (
    element instanceof HTMLAnchorElement &&
    !element.hasAttribute("download") &&
    (!element.target || element.target === "_self") &&
    element.origin === location.origin
  )
    return element.pathname;
}

export function watchPageIntent(
  user: User,
  warm: (page: NonNullable<ReturnType<typeof pageForPath>>) => void,
) {
  // Start the authorised workspace while a landing or legacy URL redirects.
  // Direct section URLs already start the same import during React's render.
  if (
    mayWarm() &&
    /^\/(?:employee-pilot\/?$|hr-preview\/?$|hr-design(?:\/|$))/.test(
      location.pathname,
    )
  ) {
    const page = pageForPath(location.pathname.replace(/\/$/, ""), user);
    if (page) warm(page);
  }
  let timer: number | undefined;
  let hovered: Element | null = null;
  const cancel = () => {
    window.clearTimeout(timer);
    hovered = null;
  };
  const intent = (event: Event) => {
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest(
      'a[href],button[aria-controls="hr2-navigation"],button[aria-controls="employee-navigation"]',
    );
    if (!target || (event.type === "pointerover" && hovered === target)) return;
    cancel();
    const path = targetPath(target);
    if (!path || !mayWarm()) return;
    const page = pageForPath(path, user);
    if (!page) return;
    if (event.type !== "pointerover") return warm(page);
    hovered = target;
    // Avoid fetching every route when crossing the sidebar with the mouse.
    timer = window.setTimeout(() => {
      if (target.isConnected && mayWarm()) warm(page);
    }, 65);
  };
  const leave = (e: PointerEvent) => {
    if (
      hovered &&
      (!(e.relatedTarget instanceof Node) || !hovered.contains(e.relatedTarget))
    )
      cancel();
  };
  document.addEventListener("pointerover", intent, true);
  document.addEventListener("pointerout", leave, true);
  document.addEventListener("pointerdown", intent, true);
  document.addEventListener("focusin", intent, true);
  return () => {
    cancel();
    document.removeEventListener("pointerover", intent, true);
    document.removeEventListener("pointerout", leave, true);
    document.removeEventListener("pointerdown", intent, true);
    document.removeEventListener("focusin", intent, true);
  };
}
