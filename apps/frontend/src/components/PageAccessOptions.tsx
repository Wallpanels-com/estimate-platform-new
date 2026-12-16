import {
  PAGES,
  EMPLOYEE_GRANTS,
  HR_PREVIEW_PAGES,
  type PageKey,
} from "../lib/access";
import { useI18n } from "../lib/i18n";
import "./hr-preview-navigation.css";

const groups = [
  {
    key: "hr_workspace",
    ru: "HR отдел",
    label: "HR department",
    items: HR_PREVIEW_PAGES,
  },
  {
    key: "employee_pilot",
    ru: "Личный кабинет",
    label: "My workspace",
    items: EMPLOYEE_GRANTS,
  },
] as const;
const grouped = new Set<PageKey>(
  groups.flatMap((group) => [
    group.key,
    ...group.items.map((page) => page.key),
  ]),
);

export default function PageAccessOptions({
  pages,
  onChange,
  disabled = false,
  mode,
  onMode,
}: {
  pages: PageKey[];
  onChange: (pages: PageKey[]) => void;
  disabled?: boolean;
  mode: "create" | "view";
  onMode: (mode: "create" | "view") => void;
}) {
  const { t, language } = useI18n();
  const ru = language === "ru";
  function update(keys: PageKey[], checked: boolean) {
    const selected = new Set(pages);
    for (const key of keys) checked ? selected.add(key) : selected.delete(key);
    if (keys.includes("estimates") && !checked) {
      selected.delete("quick_estimate");
      onMode("view");
    }
    if (selected.has("estimates") && mode === "view")
      selected.delete("quick_estimate");
    for (const group of groups) {
      if (group.items.some((page) => selected.has(page.key)))
        selected.add(group.key);
      else selected.delete(group.key);
    }
    onChange(PAGES.map((page) => page.key).filter((key) => selected.has(key)));
  }
  return (
    <fieldset className="access-options" disabled={disabled}>
      <legend className="sr-only">{t("Available pages")}</legend>
      <div className="hr2-access-group estimate-grants">
        <label className="access-option">
          <input
            type="checkbox"
            checked={pages.includes("estimates")}
            onChange={(e) => update(["estimates"], e.target.checked)}
          />
          <strong>{t("Estimates")}</strong>
        </label>
        {pages.includes("estimates") && (
          <div className="hr2-access-children">
            {(["view", "create"] as const).map((value) => (
              <label key={value} className="access-option">
                <input
                  type="radio"
                  name="estimate-mode"
                  checked={mode === value}
                  onChange={() => {
                    onMode(value);
                    if (value === "view")
                      onChange(pages.filter((p) => p !== "quick_estimate"));
                  }}
                />
                <span>
                  {value === "view"
                    ? ru
                      ? "Только обзор"
                      : "View only"
                    : ru
                      ? "Создавать сметы"
                      : "Create estimates"}
                </span>
              </label>
            ))}
          </div>
        )}
      </div>
      {PAGES.filter(
        (page) =>
          !["estimates", "quick_estimate", "hr"].includes(page.key) &&
          !grouped.has(page.key),
      ).map((page) => (
        <label className="access-option" key={page.key}>
          <input
            type="checkbox"
            checked={pages.includes(page.key)}
            onChange={(e) => update([page.key], e.target.checked)}
          />
          <span>
            {page.key === "crm_reports"
              ? ru
                ? "Отчёты CRM"
                : "CRM reports"
              : t(page.label)}
          </span>
        </label>
      ))}
      {groups.map((group) => {
        const keys = group.items.map((page) => page.key);
        const count = keys.filter((key) => pages.includes(key)).length;
        const partial = count > 0 && count < keys.length;
        return (
          <div className="hr2-access-group" key={group.key}>
            <label className="access-option">
              <input
                type="checkbox"
                checked={count === keys.length}
                ref={(node) => {
                  if (node) node.indeterminate = partial;
                }}
                onChange={() => update(keys, count !== keys.length)}
              />
              <strong>{ru ? group.ru : group.label}</strong>
              <small>
                {count} / {keys.length}
              </small>
            </label>
            <div className="hr2-access-children">
              {group.items.map((page) => (
                <label className="access-option" key={page.key}>
                  <input
                    type="checkbox"
                    checked={pages.includes(page.key)}
                    onChange={(e) => update([page.key], e.target.checked)}
                  />
                  <span>
                    {page.key === "employee_pilot_tasks"
                      ? ru
                        ? "Личные задачи"
                        : "Personal tasks"
                      : ru
                        ? page.ru
                        : page.label}
                  </span>
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}
