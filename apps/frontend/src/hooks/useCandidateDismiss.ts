import { useEffect } from "react";
import { useI18n } from "../lib/i18n";

/** Keep the draft in the mounted form, never in shared browser storage. */
export function useCandidateDismiss(
  dirty: boolean,
  busy: boolean,
  close: () => void,
) {
  const { t } = useI18n();
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return () => {
    if (!busy && (!dirty || window.confirm(t("Discard unsaved changes?"))))
      close();
  };
}
