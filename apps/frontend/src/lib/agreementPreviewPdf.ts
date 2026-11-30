/** Assemble image-only pages with their original JPEG bytes and PDF dimensions.
 * No recompression, canvas rendering, fonts, text layers or external resources.
 */
export type PreviewPages = {
  pages: {
    image: string;
    width: number;
    height: number;
    pixelWidth: number;
    pixelHeight: number;
  }[];
  images: Record<string, string>;
};
export function agreementPreviewPdf(
  payload: PreviewPages,
  previous: Map<string, Uint8Array>,
) {
  if (!payload.pages.length || payload.pages.length > 1000)
    throw new Error("Invalid preview pages.");
  const images = new Map<string, Uint8Array>();
  const parts: BlobPart[] = [],
    offsets = [0];
  const encoder = new TextEncoder();
  let length = 0;
  function append(value: string | Uint8Array) {
    const bytes = typeof value === "string" ? encoder.encode(value) : value;
    parts.push(bytes as BlobPart);
    length += bytes.byteLength;
  }
  function object(id: number, content: string, stream?: Uint8Array) {
    offsets[id] = length;
    append(`${id} 0 obj\n${content}`);
    if (stream) {
      append("\nstream\n");
      append(stream);
      append("\nendstream");
    }
    append("\nendobj\n");
  }
  append("%PDF-1.4\n%fixed-page-preview\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(
    2,
    `<< /Type /Pages /Count ${payload.pages.length} /Kids [${payload.pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`,
  );
  payload.pages.forEach((page, index) => {
    if (
      ![page.width, page.height, page.pixelWidth, page.pixelHeight].every(
        (n) => Number.isFinite(n) && n > 0 && n <= 100000,
      )
    )
      throw new Error("Invalid preview dimensions.");
    let jpeg = images.get(page.image) || previous.get(page.image);
    if (!jpeg && payload.images[page.image])
      jpeg = Uint8Array.from(atob(payload.images[page.image]), (c) =>
        c.charCodeAt(0),
      );
    if (!jpeg) throw new Error("Could not prepare the agreement preview.");
    images.set(page.image, jpeg);
    const id = 3 + index * 3;
    object(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /XObject << /PageImage ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`,
    );
    object(
      id + 1,
      `<< /Type /XObject /Subtype /Image /Width ${page.pixelWidth} /Height ${page.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`,
      jpeg,
    );
    const content = encoder.encode(
      `q\n${page.width.toFixed(6)} 0 0 ${page.height.toFixed(6)} 0 0 cm\n/PageImage Do\nQ\n`,
    );
    object(id + 2, `<< /Length ${content.length} >>`, content);
  });
  const info = 3 + payload.pages.length * 3;
  object(info, "<< /Title (Estimate) /Producer (WallPanels fixed-page PDF) >>");
  const xref = length;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  offsets
    .slice(1)
    .forEach((offset) =>
      append(`${String(offset).padStart(10, "0")} 00000 n \n`),
    );
  append(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  );
  return { blob: new Blob(parts, { type: "application/pdf" }), images };
}
