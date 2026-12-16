import { useRef, useLayoutEffect, type ReactNode } from "react";
import { MotionConfig, motion } from "motion/react";
import { useLocation } from "react-router-dom";
import { useI18n } from "../lib/i18n";
export function DesignProvider({ children }: { children: ReactNode }) {
  return (
    <MotionConfig
      reducedMotion="user"
      transition={{ type: "spring", duration: 0.29, bounce: 0 }}
    >
      {children}
    </MotionConfig>
  );
}
export function TabLine() {
  return <motion.i className="tab-line" layoutId="current-tab" aria-hidden />;
}
export function useRevealCurrent() {
  const ref = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const { language } = useI18n();
  useLayoutEffect(() => {
    const nav = ref.current,
      active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !active) return;
    const reveal = () => {
      const a = active.getBoundingClientRect(),
        b = nav.getBoundingClientRect();
      if (a.right > b.right) nav.scrollLeft += a.right - b.right + 8;
      else if (a.left < b.left) nav.scrollLeft += a.left - b.left - 8;
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(nav);
    observer.observe(active);
    return () => observer.disconnect();
  }, [pathname, language]);
  return ref;
}
