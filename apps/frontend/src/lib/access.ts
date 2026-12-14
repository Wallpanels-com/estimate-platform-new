export const HR_PREVIEW_PAGES = [
  {
    key: "hr_preview_overview",
    section: "overview",
    label: "Overview",
    ru: "Обзор",
    path: "/hr-preview/overview",
  },
  {
    key: "hr_preview_recruitment",
    section: "recruitment",
    label: "Recruitment",
    ru: "Подбор",
    path: "/hr-preview/recruitment",
  },
  {
    key: "hr_preview_employees",
    section: "employees",
    label: "Employees",
    ru: "Сотрудники",
    path: "/hr-preview/employees",
  },
  {
    key: "hr_preview_leave",
    section: "leave",
    label: "Leave & absences",
    ru: "Отпуска и отсутствия",
    path: "/hr-preview/leave",
  },
  {
    key: "hr_preview_documents",
    section: "documents",
    label: "Documents",
    ru: "Документы",
    path: "/hr-preview/documents",
  },
  {
    key: "hr_preview_onboarding",
    section: "onboarding",
    label: "Onboarding",
    ru: "Адаптация",
    path: "/hr-preview/onboarding",
  },
  {
    key: "hr_preview_compensation",
    section: "compensation",
    label: "Compensation",
    ru: "Начисления",
    path: "/hr-preview/compensation",
  },
  {
    key: "hr_preview_analytics",
    section: "analytics",
    label: "Analytics",
    ru: "Аналитика",
    path: "/hr-preview/analytics",
  },
  {
    key: "hr_preview_settings",
    section: "settings",
    label: "Sources & settings",
    ru: "Настройки",
    path: "/hr-preview/settings",
  },
] as const;
export const EMPLOYEE_PAGES = [
  { section: "overview", ru: "Обзор", label: "Overview" },
  { section: "leave", ru: "Отпуск и больничный", label: "Leave & sick leave" },
  { section: "tasks", ru: "Мои задачи", label: "My tasks" },
  { section: "documents", ru: "Документы", label: "Documents" },
  { section: "onboarding", ru: "Адаптация", label: "Onboarding" },
  { section: "profile", ru: "Мой профиль", label: "My profile" },
] as const;
export const EMPLOYEE_GRANTS = EMPLOYEE_PAGES.map((page) => ({
  ...page,
  key: `employee_pilot_${page.section}` as const,
  path: `/employee-pilot/${page.section}` as const,
}));

export const PAGES = [
  { key: "estimates", label: "Estimates", path: "/" },
  { key: "quick_estimate", label: "Quick estimate", path: "/quick-estimate" },
  { key: "price_book", label: "Price book", path: "/price-book" },
  { key: "users", label: "Access", path: "/users" },
  { key: "hr", label: "HR department", path: "/hr" },
  { key: "sales_control", label: "Sales Control", path: "/sales-control" },
  { key: "payments", label: "Payments", path: "/payments" },
  { key: "trash", label: "Trash", path: "/trash" },
  { key: "hr_workspace", label: "For Marianna", path: "/hr-preview" },
  ...HR_PREVIEW_PAGES,
  { key: "employee_pilot", label: "For employee", path: "/employee-pilot" },
  ...EMPLOYEE_GRANTS,
] as const;
export type PageKey = (typeof PAGES)[number]["key"];
type Grants = {
  page_access?: readonly string[] | null;
  can_manage_access?: boolean;
  hr_preview_sections?: readonly string[];
  employee_sections?: readonly string[];
  employee_pilot_enabled?: boolean;
};
export function employeeAllowed(user: Grants | undefined, section?: string) {
  if (!user?.employee_pilot_enabled) return false;
  const sections = user.employee_sections ?? [];
  return section ? sections.includes(section) : sections.length > 0;
}
export function canAccess(user: Grants | undefined, page: PageKey) {
  if (page === "employee_pilot") return employeeAllowed(user);
  if (page.startsWith("employee_pilot_"))
    return employeeAllowed(user, page.slice("employee_pilot_".length));
  if (page === "hr_workspace") return !!user?.hr_preview_sections?.length;
  if (page.startsWith("hr_preview_"))
    return (
      user?.hr_preview_sections?.includes(page.slice("hr_preview_".length)) ===
      true
    );
  return (
    !!user &&
    (user.can_manage_access === true ||
      (user.page_access == null &&
        page !== "hr" &&
        page !== "sales_control" &&
        page !== "payments") ||
      user.page_access?.includes(page) === true)
  );
}
export function firstPage(user: Grants | undefined) {
  return PAGES.find((page) => canAccess(user, page.key))?.path || "/access";
}
