import {
  maxImportRows, parseDelimited, parseItineraryJson, parseItineraryTable, parseItineraryText,
} from "./itinerary-import.ts";
import type { ImportRange, ItineraryFileResult } from "./itinerary-import.ts";
import { parseItineraryWorkbook } from "./itinerary-workbook.ts";

const maxFileBytes = 10 * 1024 * 1024;

export async function readPdfLines(file: File, maxPages = 100) {
  const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  GlobalWorkerOptions.workerSrc = workerUrl;
  const task = getDocument({ data: await file.arrayBuffer() });
  const pages: string[] = [];
  try {
    const pdf = await task.promise;
    if (pdf.numPages > maxPages) throw new Error("PDF 最多支持 " + maxPages + " 页，请分成小文件。");
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      let line = "", previousY: number | undefined, previousEnd: number | undefined;
      for (const item of items) {
        if (!("str" in item)) continue;
        const x = item.transform[4], y = item.transform[5];
        if (line && previousY !== undefined && Math.abs(previousY - y) > 3) {
          pages.push(line);
          line = "";
        }
        const gap = previousEnd === undefined ? 0 : x - previousEnd;
        if (line && gap > 20) line += "\t";
        else if (line && gap > 2 && !line.endsWith(" ")) line += " ";
        line += item.str;
        previousY = y;
        previousEnd = x + item.width;
        if (item.hasEOL) {
          pages.push(line);
          line = "";
        }
      }
      if (line) pages.push(line);
    }
  } finally {
    await task.destroy();
  }
  return pages;
}

async function readPdf(file: File, range: ImportRange) {
  const pages = await readPdfLines(file);
  if (!pages.some(line => line.trim())) throw new Error("这份 PDF 没有可读取的文字，请先转成文字版 PDF。");
  const table = parseItineraryTable(pages.map(line => line.split("\t")), range);
  return table.length ? table : parseItineraryText(pages.join("\n").replaceAll("\t", " "), range);
}

async function readWord(file: File, range: ImportRange) {
  const { default: mammoth } = await import("mammoth");
  const { value } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, {
    externalFileAccess: false,
    includeEmbeddedStyleMap: false,
    convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
  });
  const template = document.createElement("template");
  template.innerHTML = value;
  const items = [...template.content.querySelectorAll("table")].flatMap(table =>
    parseItineraryTable([...table.rows].map(row => [...row.cells].map(cell => cell.textContent ?? "")), range),
  );
  template.content.querySelectorAll("table").forEach(table => table.remove());
  template.content.querySelectorAll("br").forEach(line => line.replaceWith("\n"));
  const lines = [...template.content.querySelectorAll("p,li,h1,h2,h3,h4,h5,h6")]
    .filter(element => !element.querySelector("p,li"))
    .map(element => element.textContent ?? "");
  return [...items, ...parseItineraryText(lines.join("\n"), range)];
}

async function readSheet(file: File, range: ImportRange) {
  const { default: readWorkbook } = await import("read-excel-file/browser");
  const sheets = await readWorkbook(file);
  return parseItineraryWorkbook(sheets.map(sheet => ({ name: sheet.sheet, rows: sheet.data.map(row => row.map(cell => {
    if (cell instanceof Date) {
      const iso = cell.toISOString();
      return Number(iso.slice(0, 4)) < 1901 ? iso.slice(11, 16) : iso.slice(0, 10);
    }
    return String(cell ?? "");
  })) })), range);
}

export async function readItineraryFile(file: File, range: ImportRange): Promise<ItineraryFileResult> {
  if (!file.size) throw new Error("这个文件是空的。");
  if (file.size > maxFileBytes) throw new Error("文件超过 10 MB，请拆分后再试。");
  const extension = file.name.split(".").pop()?.toLowerCase();
  let result: ItineraryFileResult;
  if (extension === "pdf") result = { rows: await readPdf(file, range) };
  else if (extension === "docx") result = { rows: await readWord(file, range) };
  else if (extension === "xlsx") result = await readSheet(file, range);
  else if (["csv", "tsv", "txt", "md", "json"].includes(extension ?? "")) {
    const content = (await file.text()).replace(/^\uFEFF/, "");
    if (extension === "json") result = { rows: parseItineraryJson(JSON.parse(content), range) };
    else if (extension === "csv" || extension === "tsv") {
      const delimiter = extension === "tsv" ? "\t" : content.split(/\r?\n/, 1)[0].includes(";") ? ";" : ",";
      result = { rows: parseItineraryTable(parseDelimited(content, delimiter), range) };
    } else result = { rows: parseItineraryText(content, range) };
  } else {
    throw new Error("请选择 PDF、Word（.docx）、Excel（.xlsx）、CSV、TSV、TXT、Markdown 或 JSON 文件。");
  }
  if (!result.rows.length) throw new Error("未识别到行程。表格请包含行程名称，文档可按日期和时间分行。");
  if (result.rows.length > maxImportRows) throw new Error(`一次最多导入 ${maxImportRows} 条，请拆分文件。`);
  return result;
}

export async function scanWalletPdf(...args: Parameters<typeof import("./wallet-scan.ts").scanWalletPdf>) {
  return (await import("./wallet-scan.ts")).scanWalletPdf(...args);
}
