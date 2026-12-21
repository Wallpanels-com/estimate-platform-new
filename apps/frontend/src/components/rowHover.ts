// One moving tint for the active list. No listeners per row, no work on pointermove.
const rows = [
  ".ep-document-row",
  ".estimate-row",
  ".co-row",
  ".hrp-agenda-row",
  ".iv-session-row",
  ".iv-choose .iv-session",
  ".lp-line:not(:disabled)",
  ".hs-person li",
  ".hrp-upcoming",
  ".ep-onboarding-step",
  ".team-table tbody tr",
  ":is(.ep-table,.hrp-table,.payments-table,.cr-table,.hr-table,.staff-table) tbody tr",
].join(",");

export function rowHover() {
  let row: HTMLElement | null = null,
    host: HTMLElement | null = null;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const tint = document.createElement("span");
  tint.ariaHidden = "true";
  tint.className = "studio-row-tint";
  let fade = 0;
  function clear() {
    clearTimeout(fade);
    host?.removeAttribute("data-row-host");
    row?.removeAttribute("data-row-tinted");
    tint.remove();
    host = row = null;
  }
  function exit() {
    if (!row) return;
    row.removeAttribute("data-row-tinted");
    row = null;
    tint.style.opacity = "0";
    fade = window.setTimeout(clear, 160);
  }
  function over(event: PointerEvent) {
    if (
      event.pointerType === "touch" ||
      reduced.matches ||
      !(event.target instanceof Element)
    )
      return;
    const next = event.target.closest<HTMLElement>(rows);
    if (!next) {
      exit();
      return;
    }
    if (next === row) return;
    const parent =
      next.tagName === "TR"
        ? next.closest("table")?.parentElement
        : next.parentElement;
    if (
      !parent ||
      parent.matches("table,tbody,body,button") ||
      getComputedStyle(parent).display === "contents"
    ) {
      exit();
      return;
    }
    const sameGroup = host === parent && tint.isConnected;
    if (!sameGroup) clear();
    clearTimeout(fade);
    row?.removeAttribute("data-row-tinted");
    host = parent;
    row = next;
    if (!sameGroup) {
      if (getComputedStyle(parent).position === "static")
        parent.dataset.rowHost = "";
      parent.append(tint);
    }
    const bounds = parent.getBoundingClientRect(),
      rect = next.getBoundingClientRect();
    const x = rect.left - bounds.left + parent.scrollLeft - parent.clientLeft;
    const y = rect.top - bounds.top + parent.scrollTop - parent.clientTop;
    next.dataset.rowTinted = "";
    tint.style.width = rect.width + "px";
    tint.style.height = Math.max(0, rect.height - 2) + "px";
    tint.style.transform = "translate(" + x + "px," + (y + 1) + "px)";
    tint.style.opacity = "1";
    if (!sameGroup)
      tint.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
  }
  function out(event: PointerEvent) {
    if (!event.relatedTarget) exit();
  }
  document.addEventListener("pointerover", over);
  document.addEventListener("pointerout", out);
  window.addEventListener("blur", clear);
  window.addEventListener("resize", clear);
  return () => {
    clear();
    document.removeEventListener("pointerover", over);
    document.removeEventListener("pointerout", out);
    window.removeEventListener("blur", clear);
    window.removeEventListener("resize", clear);
  };
}
