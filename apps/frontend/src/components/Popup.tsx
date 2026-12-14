import { useEffect, useRef, type ReactNode } from "react";

type Region = Element | null | undefined;
type DismissReason = "outside" | "escape";

/** A pointer press must not consume the action underneath. Capture also handles
 * controls that stop bubbling. A click without a press can come from a keyboard. */
export function usePopupDismiss(
  open: boolean,
  regions: (reason: DismissReason) => Region[],
  dismiss: (reason: DismissReason) => void,
) {
  const handlers = useRef({ regions, dismiss });
  handlers.current = { regions, dismiss };
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      const nodes = handlers.current.regions("outside");
      if (!nodes.length || nodes.some((node) => node?.contains(target))) return;
      handlers.current.dismiss("outside");
    };
    // Let a focused child (e.g. a searchable list inside Filters) take Escape first.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (!handlers.current.regions("escape").some(Boolean)) return;
      event.preventDefault();
      event.stopPropagation();
      handlers.current.dismiss("escape");
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("click", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("click", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
}

/** Only floating details menus should collapse. Keep inline disclosures native. */
export function PopupDetails({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDetailsElement>(null);
  // Read the actual open attribute, as native toggle events are asynchronous.
  usePopupDismiss(
    true,
    (reason) => {
      const node = root.current;
      if (!node?.open) return [];
      // Safari can leave focus on the document when clicking a nested trigger.
      if (reason === "escape" && node.querySelector('[aria-expanded="true"]'))
        return [];
      return [node];
    },
    (reason) => {
      const node = root.current;
      if (!node?.open) return;
      node.open = false;
      if (reason === "escape") node.querySelector("summary")?.focus();
    },
  );
  return (
    <details ref={root} className={className}>
      {children}
    </details>
  );
}
