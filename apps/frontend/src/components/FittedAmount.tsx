import { useLayoutEffect, useRef } from "react";

/** Keep the complete amount on one line as its container and fonts change. */
export default function FittedAmount({ value }: { value: string }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    let disposed = false;
    const fit = () => {
      if (disposed || !element.clientWidth) return;
      const maximum = 21;
      element.style.fontSize = `${maximum}px`;
      const width = element.getBoundingClientRect().width;
      const content = document.createRange();
      content.selectNodeContents(element);
      const naturalWidth = content.getBoundingClientRect().width;
      element.style.fontSize = `${Math.min(maximum, (maximum * width) / Math.max(1, naturalWidth))}px`;
    };
    let lastWidth = -1;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width !== lastWidth) {
        lastWidth = entry.contentRect.width;
        fit();
      }
    });
    observer.observe(element.parentElement!);
    void document.fonts.ready.then(fit);
    fit();
    return () => {
      disposed = true;
      observer.disconnect();
    };
  }, [value]);
  return (
    <strong ref={ref} className="fitted-amount">
      {value}
    </strong>
  );
}
