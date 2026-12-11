import { PAGES, HR_PREVIEW_PAGES, type PageKey } from "../lib/access";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import "./hr-preview-navigation.css";
export default function PageAccessOptions({
  pages,
  onChange,
  disabled = false,
}: {
  pages: PageKey[];
  onChange: (pages: PageKey[]) => void;
  disabled?: boolean;
}) {
  const { t, language } = useI18n();
  const { user } = useAuth();
  const ru = language === "ru";
  return (
    <fieldset className="access-options" disabled={disabled}>
      <legend className="sr-only">{t("Available pages")}</legend>
      {PAGES.filter((page) => !page.key.startsWith("hr_preview")).map(
        (page) => (
          <label className="access-option" key={page.key}>
            <input
              type="checkbox"
              checked={pages.includes(page.key)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...pages, page.key]
                    : pages.filter((key) => key !== page.key),
                )
              }
            />
            <span>{t(page.label)}</span>
          </label>
        ),
      )}
      <div className="hr2-access-group">
        <label className="access-option">
          <input
            type="checkbox"
            checked={pages.includes("hr_preview")}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...pages, "hr_preview"]
                  : pages.filter((key) => !key.startsWith("hr_preview")),
              )
            }
          />
          <span>{ru ? "HR отдел 2" : "HR department 2"}</span>
          {!user?.hr_preview_team_enabled && (
            <small>{ru ? "Личный пилот" : "Private pilot"}</small>
          )}
        </label>
        <p>
          {user?.hr_preview_team_enabled
            ? ru
              ? "Выберите доступные вкладки. Доступ к старому HR настраивается отдельно."
              : "Choose permitted sections. Access to the original HR is separate."
            : ru
              ? "Пока доступен только владельцу. Выбранные права начнут действовать после запуска для команды."
              : "Currently owner-only. Selected permissions take effect after the team rollout."}
        </p>
        <div className="hr2-access-children">
          {HR_PREVIEW_PAGES.map((page) => (
            <label className="access-option" key={page.key}>
              <input
                type="checkbox"
                disabled={disabled || !pages.includes("hr_preview")}
                checked={pages.includes(page.key)}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...pages, page.key]
                      : pages.filter((key) => key !== page.key),
                  )
                }
              />
              <span>{ru ? page.ru : page.label}</span>
            </label>
          ))}
        </div>
      </div>
    </fieldset>
  );
}
