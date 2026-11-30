import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { useI18n } from "../lib/i18n";

const SELECTOR = 'button, [role="button"], a.button';
const DELAY = 1800;

/** One delegated tooltip for all buttons, including lazy pages and disabled controls. */
export default function ButtonHints() {
  const { pathname } = useLocation();
  const { language } = useI18n();
  const id = useId();
  const bubble = useRef<HTMLDivElement>(null);
  const cancelClose = useRef<() => void>(() => {});
  const close = useRef<() => void>(() => {});
  const [hint, setHint] = useState<{
    target: HTMLElement;
    text: string;
  } | null>(null);
  const [position, setPosition] = useState({ left: 12, top: 12 });

  useEffect(() => {
    let target: HTMLElement | null = null;
    let nativeTitle: string | null = null;
    let describedBy: string | null = null;
    let timer = 0;
    let leaving = 0;
    let touch = false;
    const clearLeaving = () => window.clearTimeout(leaving);
    const hide = () => {
      window.clearTimeout(timer);
      clearLeaving();
      if (target) {
        if (nativeTitle !== null && !target.hasAttribute("title"))
          target.setAttribute("title", nativeTitle);
        if (target.getAttribute("aria-describedby")?.split(" ").includes(id)) {
          if (describedBy) target.setAttribute("aria-describedby", describedBy);
          else target.removeAttribute("aria-describedby");
        }
      }
      target = null;
      setHint(null);
    };
    close.current = hide;
    cancelClose.current = clearLeaving;
    const control = (node: EventTarget | null) =>
      node instanceof Element ? node.closest<HTMLElement>(SELECTOR) : null;
    const showLater = (next: HTMLElement) => {
      clearLeaving();
      if (next === target) return;
      hide();
      if (next.dataset.tooltip === "off") return;
      target = next;
      nativeTitle = next.getAttribute("title");
      describedBy = next.getAttribute("aria-describedby");
      // Prevent a second native browser tooltip from appearing over this one.
      if (nativeTitle !== null) next.removeAttribute("title");
      timer = window.setTimeout(() => {
        if (target !== next || !next.isConnected) return hide();
        const text = (
          next.dataset.tooltip ||
          next.getAttribute("title") ||
          nativeTitle ||
          next.getAttribute("aria-label") ||
          next.innerText ||
          next.textContent ||
          ""
        )
          .replace(/\s+/g, " ")
          .trim();
        if (!text) return;
        next.setAttribute(
          "aria-describedby",
          [describedBy, id].filter(Boolean).join(" "),
        );
        setHint({ target: next, text });
      }, DELAY);
    };
    const over = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      touch = false;
      if (bubble.current?.contains(event.target as Node)) return clearLeaving();
      const next = control(event.target);
      if (next) showLater(next);
    };
    const out = (event: PointerEvent) => {
      if (
        !target ||
        target.contains(event.relatedTarget as Node | null) ||
        bubble.current?.contains(event.relatedTarget as Node | null)
      )
        return;
      if (target.contains(event.target as Node))
        leaving = window.setTimeout(hide, 120);
    };
    const press = (event: PointerEvent) => {
      touch = event.pointerType === "touch";
      hide();
    };
    const focus = (event: FocusEvent) => {
      if (touch) return;
      const next = control(event.target);
      if (next) showLater(next);
    };
    const blur = () => hide();
    const key = (event: KeyboardEvent) => {
      touch = false;
      if (event.key === "Escape" && bubble.current) {
        event.preventDefault();
        event.stopPropagation();
        hide();
      }
    };
    document.addEventListener("pointerover", over, true);
    document.addEventListener("pointerout", out, true);
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("focusin", focus, true);
    document.addEventListener("focusout", blur, true);
    document.addEventListener("keydown", key, true);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    window.addEventListener("blur", hide);
    return () => {
      hide();
      document.removeEventListener("pointerover", over, true);
      document.removeEventListener("pointerout", out, true);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("focusin", focus, true);
      document.removeEventListener("focusout", blur, true);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("blur", hide);
    };
  }, [id, pathname, language]);

  useLayoutEffect(() => {
    if (!hint || !bubble.current) return;
    // Use the top layer so hints remain visible over native modal dialogs.
    if (typeof bubble.current.showPopover === "function") {
      bubble.current.setAttribute("popover", "manual");
      bubble.current.showPopover();
    }
    const rect = hint.target.getBoundingClientRect();
    const box = bubble.current.getBoundingClientRect();
    const gap = 8;
    const below = rect.bottom + gap;
    setPosition({
      left: Math.max(
        12,
        Math.min(
          window.innerWidth - box.width - 12,
          rect.left + (rect.width - box.width) / 2,
        ),
      ),
      top: Math.max(
        12,
        below + box.height <= window.innerHeight - 12
          ? below
          : rect.top - box.height - gap,
      ),
    });
  }, [hint]);

  return hint
    ? createPortal(
        <div
          ref={bubble}
          id={id}
          role="tooltip"
          className="button-hint"
          style={position}
          onPointerEnter={() => cancelClose.current()}
          onPointerLeave={() => close.current()}
        >
          {hint.text}
        </div>,
        document.body,
      )
    : null;
}
