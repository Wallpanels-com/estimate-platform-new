import { toBlob } from "html-to-image";
import { W, H, type Card } from "./graph";

export async function renderImage(canvas: HTMLDivElement, cards: Card[]) {
  const viewport = canvas.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport) throw new Error("No viewport");
  await document.fonts.ready;
  const left = Math.min(...cards.map((c) => c.x)) - 60,
    top = Math.min(...cards.map((c) => c.y)) - 60;
  const width = Math.max(...cards.map((c) => c.x)) + W + 60 - left,
    height = Math.max(...cards.map((c) => c.y)) + H + 60 - top;
  const scale = Math.min(
    3,
    6400 / width,
    6400 / height,
    Math.sqrt(16000000 / (width * height)),
  );
  const blob = await toBlob(viewport, {
    width,
    height,
    pixelRatio: scale,
    backgroundColor: "#faf9f7",
    style: {
      transform: "translate(" + -left + "px, " + -top + "px)",
      transformOrigin: "top left",
    },
    filter: (el) =>
      !el.classList?.contains("react-flow__handle") &&
      !el.classList?.contains("mb-count-empty"),
  });
  if (!blob) throw new Error("Export failed");
  return blob;
}
export function exportImage(blob: Blob, title: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = title.replace(/[\\/:*?"<>|]/g, " ").trim() + ".png";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
