import { useRef, useState, type ReactNode } from "react";
import { Copy, Check, Download } from "lucide-react";
import { useI18n } from "../lib/i18n";
import "./chart-copy.css";

export default function ChartCopy({
  title,
  period,
  children,
  values,
}: {
  title: string;
  period: string;
  children: ReactNode;
  values?: string;
}) {
  const ref = useRef<HTMLDivElement>(null),
    { language } = useI18n();
  const [status, set] = useState(""),
    ru = language === "ru",
    busy = useRef(false);
  async function generate() {
    const node = ref.current!;
    const { toCanvas } = await import("html-to-image");
    await document.fonts.ready;
    const width = Math.max(360, node.scrollWidth),
      height = node.scrollHeight;
    const scale = Math.min(
      3,
      7800 / Math.max(width, height + 300),
      Math.sqrt(14000000 / (width * (height + 300))),
    );
    const img = await toCanvas(node, {
      pixelRatio: scale,
      width,
      height,
      backgroundColor: "#ffffff",
      skipFonts: true,
      filter: (n) =>
        !(
          n instanceof HTMLElement &&
          n.matches(
            '[data-copy-control], [data-copy-title], [role="tooltip"], .recharts-tooltip-wrapper',
          )
        ),
      style: {
        fontFamily: "Arial,sans-serif",
        overflow: "visible",
        animation: "none",
        transform: "none",
        opacity: "1",
      },
    });
    const canvas = document.createElement("canvas"),
      c = canvas.getContext("2d")!;
    const wrap = (s: string, font: string) => {
      c.font = font;
      const lines: string[] = [];
      for (const word of s.split(/\s+/)) {
        if (
          !lines.length ||
          c.measureText(lines.at(-1) + " " + word).width > width
        )
          lines.push(word);
        else lines[lines.length - 1] += " " + word;
      }
      return lines;
    };
    const head = "bold 20px Arial",
      sub = "14px Arial",
      a = wrap(title, head),
      b = wrap(period, sub),
      f = values ? wrap(values, sub) : [];
    const top = 38 + a.length * 26 + b.length * 20;
    canvas.width = Math.ceil((width + 48) * scale);
    canvas.height = Math.ceil((height + top + 34 + f.length * 20) * scale);
    c.scale(scale, scale);
    c.fillStyle = "#fff";
    c.fillRect(0, 0, width + 48, canvas.height / scale);
    c.fillStyle = "#252220";
    c.font = head;
    a.forEach((l, i) => c.fillText(l, 24, 34 + i * 26, width));
    c.fillStyle = "#655b54";
    c.font = sub;
    b.forEach((l, i) => c.fillText(l, 24, 35 + a.length * 26 + i * 20, width));
    c.drawImage(img, 24, top, width, height);
    f.forEach((l, i) => c.fillText(l, 24, top + height + 22 + i * 20, width));
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject()), "image/png"),
    );
  }
  async function copy() {
    if (busy.current) return;
    busy.current = true;
    set("busy");
    const blob = generate();
    try {
      if (!navigator.clipboard?.write || !window.ClipboardItem) throw Error();
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": blob }),
      ]);
      set("ok");
    } catch {
      try {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(await blob);
        a.download = title.replace(/[^\p{L}0-9 -]/gu, "").slice(0, 90) + ".png";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        set("download");
      } catch {
        set("error");
      }
    } finally {
      busy.current = false;
      setTimeout(() => set(""), 3100);
    }
  }
  const label = ru ? "Скопировать график" : "Copy chart";
  const Icon =
    status === "ok" ? Check : status === "download" ? Download : Copy;
  return (
    <div
      className="chart-export"
      ref={ref}
      onContextMenu={(e) => {
        if (
          !(e.target as HTMLElement).closest("a,button,input") &&
          !window.getSelection()?.toString()
        ) {
          e.preventDefault();
          void copy();
        }
      }}
    >
      {children}
      <button
        data-copy-control=""
        className="chart-copy"
        type="button"
        aria-label={label + " — " + title}
        title={label}
        disabled={status === "busy"}
        onClick={() => void copy()}
      >
        <Icon size={16} />
      </button>
      {status && (
        <span role="status" className="chart-feedback" data-copy-control="">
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
  );
}
