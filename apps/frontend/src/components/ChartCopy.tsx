import { reportImage } from "./reportImage";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Copy, Check, Download } from "lucide-react";
import { useI18n } from "../lib/i18n";
import "./chart-copy.css";

export default function ChartCopy({
  title,
  period,
  children,
}: {
  title: string;
  period: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [status, set] = useState("");
  const busy = useRef(false);
  const timer = useRef<number>();
  const ru = useI18n().language === "ru";
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy(download = false) {
    if (busy.current || !ref.current) return;
    busy.current = true;
    window.clearTimeout(timer.current);
    set("busy");
    const blob = reportImage(ref.current, title, period);
    try {
      if (!download && navigator.clipboard?.write && window.ClipboardItem) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ "image/png": blob }),
          ]);
          set("ok");
          return;
        } catch {
          /* A blocked clipboard should still yield the same file. */
        }
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await blob);
      a.download = title.replace(/[^\p{L}0-9 -]/gu, "").slice(0, 90) + ".png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      set("download");
    } catch {
      set("error");
    } finally {
      busy.current = false;
      timer.current = window.setTimeout(() => set(""), 2700);
    }
  }
  const label = ru ? "Скопировать график" : "Copy chart";
  const save = ru ? "Скачать PNG" : "Download PNG";
  const Icon = status === "ok" ? Check : Copy;
  return (
    <div
      className="chart-export"
      ref={ref}
      onContextMenu={(e) => {
        if (
          !(e.target as Element).closest("a,button,input") &&
          !window.getSelection()?.toString()
        ) {
          e.preventDefault();
          void copy();
        }
      }}
    >
      {children}
      <div className="chart-tools" data-copy-control="">
        <button
          className="chart-copy"
          type="button"
          aria-label={label + " — " + title}
          title={label}
          disabled={status === "busy"}
          onClick={() => void copy()}
        >
          <Icon size={16} />
        </button>
        <button
          className="chart-save"
          type="button"
          aria-label={save + " — " + title}
          title={save}
          disabled={status === "busy"}
          onClick={() => void copy(true)}
        >
          <Download size={16} />
        </button>
        {status && (
          <span role="status" className="chart-feedback">
            {status === "busy"
              ? "PNG…"
              : status === "ok"
                ? ru
                  ? "Скопировано"
                  : "Copied"
                : status === "download"
                  ? ru
                    ? "PNG скачан"
                    : "PNG downloaded"
                  : ru
                    ? "Ошибка создания PNG"
                    : "PNG failed"}
          </span>
        )}
      </div>
    </div>
  );
}
