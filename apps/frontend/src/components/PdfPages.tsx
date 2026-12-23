import { useEffect, useRef, useState } from "react";
import type {
  PDFDocumentProxy,
  PDFPageProxy,
  TextLayer,
  PDFDocumentLoadingTask,
} from "pdfjs-dist";
import { Minus, Plus } from "lucide-react";
import { Button } from "./ui";

function Sheet({
  doc,
  number,
  width,
  onFail,
  ru,
}: {
  doc: PDFDocumentProxy;
  number: number;
  width: number;
  onFail: () => void;
  ru: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(1.414);
  useEffect(() => {
    const node = frame.current!;
    const observer = new IntersectionObserver(
      ([entry]) => setNear(entry.isIntersecting),
      { rootMargin: "800px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!near || !width) return;
    const node = frame.current!;
    let disposed = false;
    let task: ReturnType<PDFPageProxy["render"]> | undefined;
    let layer: TextLayer | undefined;
    async function paint() {
      const page = await doc.getPage(number);
      if (disposed) return;
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: width / base.width });
      if (
        !Number.isFinite(viewport.height) ||
        viewport.height < 1 ||
        viewport.height > width * 8
      )
        throw Error("Invalid page size");
      setRatio(base.height / base.width);
      const density = Math.min(
        Math.max(1.5, window.devicePixelRatio || 1),
        Math.sqrt(9500000 / (width * viewport.height)),
        7000 / Math.max(width, viewport.height),
      );
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(width * density);
      canvas.height = Math.ceil(viewport.height * density);
      canvas.setAttribute("aria-hidden", "true");
      const text = document.createElement("div");
      text.className = "cv-text-layer";
      text.style.setProperty(
        "--total-scale-factor",
        String(viewport.scale * viewport.userUnit),
      );
      node.replaceChildren(canvas, text);
      task = page.render({
        canvas,
        viewport,
        transform: [density, 0, 0, density, 0, 0],
      });
      await task.promise;
      if (disposed) return;
      const { TextLayer } = await import("pdfjs-dist");
      if (disposed) return;
      layer = new TextLayer({
        container: text,
        viewport,
        textContentSource: page.streamTextContent(),
      });
      await layer.render().catch(() => {
        /* Scans need only the rendered page. */
      });
    }
    void paint().catch(() => {
      if (!disposed) onFail();
    });
    return () => {
      disposed = true;
      task?.cancel();
      layer?.cancel();
      node.replaceChildren();
    };
  }, [doc, number, width, near, onFail]);
  return (
    <div
      className="cv-sheet"
      role="group"
      aria-label={(ru ? "Страница " : "Page ") + number}
      ref={frame}
      style={{ aspectRatio: String(1 / ratio) }}
    />
  );
}

export default function PdfPages({
  file,
  onFail,
  ru,
}: {
  file: Blob;
  onFail: () => void;
  ru: boolean;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(100);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const size = new ResizeObserver(([entry]) =>
      setWidth(Math.floor(entry.contentRect.width)),
    );
    size.observe(host.current!);
    return () => size.disconnect();
  }, []);
  useEffect(() => {
    let stopped = false,
      loader: PDFDocumentLoadingTask | undefined;
    void file
      .arrayBuffer()
      .then(async (data) => {
        const [{ getDocument, GlobalWorkerOptions }, worker] =
          await Promise.all([
            import("pdfjs-dist"),
            import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
          ]);
        if (stopped) return;
        GlobalWorkerOptions.workerSrc = worker.default;
        loader = getDocument({
          data,
          isEvalSupported: false,
          useSystemFonts: true,
          isOffscreenCanvasSupported: false,
          maxImageSize: 36000000,
          stopAtErrors: false,
        });
        loader.onPassword = () => {
          if (!stopped) onFail();
        };
        const pdf = await loader.promise;
        if (pdf.numPages > 100 || pdf.numPages < 1) throw Error("Page limit");
        if (!stopped) setDoc(pdf);
      })
      .catch(() => {
        if (!stopped) onFail();
      });
    return () => {
      stopped = true;
      void loader?.destroy();
    };
  }, [file, onFail]);
  const size = Math.round((width * zoom) / 100);
  return (
    <div className="cv-pdf">
      <div className="cv-zoom">
        <span>
          {doc
            ? (ru ? "Страниц — " : "Pages · ") + doc.numPages
            : ru
              ? "Открываем…"
              : "Opening…"}
        </span>
        <Button
          variant="ghost"
          aria-label={ru ? "Уменьшить" : "Zoom out"}
          disabled={zoom <= 100}
          onClick={() => setZoom((z) => Math.max(100, z - 25))}
        >
          <Minus size={16} />
        </Button>
        <Button
          variant="ghost"
          aria-label={ru ? "По ширине" : "Fit width"}
          onClick={() => setZoom(100)}
        >
          {zoom}%
        </Button>
        <Button
          variant="ghost"
          aria-label={ru ? "Увеличить" : "Zoom in"}
          disabled={zoom >= 250}
          onClick={() => setZoom((z) => Math.min(250, z + 25))}
        >
          <Plus size={16} />
        </Button>
      </div>
      <div
        className="cv-pages"
        ref={host}
        tabIndex={zoom > 100 ? 0 : undefined}
      >
        {doc && width > 0 && (
          <div style={{ width: size }}>
            {Array.from({ length: doc.numPages }, (_, i) => (
              <Sheet
                key={i}
                doc={doc}
                number={i + 1}
                width={size}
                onFail={onFail}
                ru={ru}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
