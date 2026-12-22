import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { supportedCode } from "../../../packages/contracts/src/wallet.ts";
import { nearbyText, ticketDetails } from "./wallet-data.ts";
import type { TicketDraft, TicketHints, TextBlock } from "./wallet-data.ts";

prepareZXingModule({ overrides: { locateFile: () => wasmUrl } });
GlobalWorkerOptions.workerSrc = workerUrl;

export async function scanWalletPdf(file: File, hints: TicketHints, signal: AbortSignal, progress: (s: string) => void) {
  if (file.size > 10 * 1024 * 1024) throw Error("PDF 超过 10 MB，请分成小文件后重试。");
  const task = getDocument({ data: await file.arrayBuffer() });
  const canvas = document.createElement("canvas");
  const drafts: TicketDraft[] = [];
  const seen = new Set<string>();
  let duplicates = 0, unsupported = 0;
  const skip: number[] = [];
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 30) throw Error("一次最多处理 30 页，请拆分 PDF。");
    for (let number = 1; number <= pdf.numPages; number++) {
      signal.throwIfAborted();
      progress("正在识别第 " + number + " / " + pdf.numPages + " 页");
      const page = await pdf.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(3, 2400 / Math.max(base.width, base.height), Math.sqrt(3_500_000 / (base.width * base.height)));
      const viewport = page.getViewport({ scale });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      await page.render({ canvas, viewport }).promise;
      signal.throwIfAborted();
      const codes = (await readBarcodes(context.getImageData(0, 0, canvas.width, canvas.height), {
        formats: ["QRCode", "PDF417", "Aztec", "Code128"], maxNumberOfSymbols: 64,
      })).map(result => {
        const points = Object.values(result.position);
        const xs = points.map(p => p.x), ys = points.map(p => p.y);
        const left = Math.min(...xs), top = Math.min(...ys);
        const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
        return { result, left, top, width, height, x: left + width / 2, y: top + height / 2 };
      }).sort((a,b) => Math.abs(a.y - b.y) < 15 ? a.x - b.x : a.y - b.y);
      if (!codes.length) skip.push(number);
      const blocks: TextBlock[] = [];
      if (codes.length) {
        const text = await page.getTextContent();
        for (const item of text.items) {
          if (!("str" in item) || !item.str.trim()) continue;
          const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
          blocks.push({ x, y, size: item.height, text: item.str.trim() });
        }
      }
      for (const [i, box] of codes.entries()) {
        const { result, left, top, width, height } = box;
        const format = result.format === "QRCode" || result.format === "QRCodeModel2" ? "QR"
          : result.format === "AztecCode" || result.format === "Aztec" ? "Aztec"
          : result.format === "PDF417" || result.format === "Code128" ? result.format : null;
        const code = result.text;
        if (!format || !result.isValid || result.sequenceSize > 0 || result.contentType !== "Text" ||
          !supportedCode(format, code) || result.bytes.length !== code.length ||
          !result.bytes.every((byte, j) => byte === code.charCodeAt(j))) { unsupported++; continue; }
        if (seen.has(code)) { duplicates++; continue; }
        if (drafts.length >= 40) throw Error("票码超过 40 张，请拆分文件再处理。");
        seen.add(code);
        const crop = document.createElement("canvas");
        crop.width = 280; crop.height = Math.max(60, Math.min(360, 280 * height / Math.max(1, width)));
        crop.getContext("2d")!.drawImage(canvas, left - 6, top - 6, width + 12, height + 12, 0, 0, crop.width, crop.height);
        const details = ticketDetails(nearbyText(blocks, codes, i), hints, file.name);
        drafts.push({ ticket: { ...details, format, code, color: "blue" }, page: number,
          thumbnail: crop.toDataURL(), selected: !/^(?:https?:|www\.)/i.test(code) });
      }
      page.cleanup();
      canvas.width = canvas.height = 0;
    }
    return { drafts, duplicates, unsupported, skip };
  } finally {
    canvas.width = canvas.height = 0;
    await task.destroy();
  }
}
