export const PAGES = [
  { key: "estimates", label: "Estimates", path: "/" },
  { key: "quick_estimate", label: "Quick estimate", path: "/quick-estimate" },
  { key: "price_book", label: "Price book", path: "/price-book" },
  { key: "users", label: "Access", path: "/users" },
  { key: "hr", label: "HR department", path: "/hr" },
  { key: "sales_control", label: "Sales Control", path: "/sales-control" },
  { key: "payments", label: "Payments", path: "/payments" },
  { key: "trash", label: "Trash", path: "/trash" },
] as const;
export type PageKey = (typeof PAGES)[number]["key"];
type Grants = {
  page_access?: readonly string[] | null;
  can_manage_access?: boolean;
};
export function canAccess(user: Grants | undefined, page: PageKey) {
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
