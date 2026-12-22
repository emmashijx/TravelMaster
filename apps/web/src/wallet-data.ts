import type { WalletTicket } from "../../../packages/contracts/src/wallet.ts";

export type TicketDraft = {
  ticket: WalletTicket; page: number; thumbnail: string; selected: boolean;
};
export type TicketHints = Partial<Pick<WalletTicket, "title" | "date" | "time" | "place">>;
export type TextBlock = { x: number; y: number; size: number; text: string };
type Center = { x: number; y: number };

// Split a page along rows or columns of codes. The printed details are often
// on the opposite side of the page from their barcode.
export function nearbyText(blocks: TextBlock[], centers: Center[], index: number) {
  const center = centers[index];
  return blocks.filter(block => centers.every(other => {
    const axis = Math.abs(center.x - other.x) > Math.abs(center.y - other.y) ? "x" : "y";
    return Math.abs(block[axis] - center[axis]) <= Math.abs(block[axis] - other[axis]);
  }));
}

export function ticketDetails(blocks: TextBlock[], hints: TicketHints, filename: string) {
  const text = blocks.map(b => b.text).join(" ");
  const field = (pattern: RegExp) => text.match(pattern)?.[1] ?? "";
  const date = field(/\b(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+20\d\d)\b/i)
    || field(/(20\d\d[-./年]\d{1,2}[-./月]\d{1,2}日?|\d{1,2}[./-]\d{1,2}[./-]20\d\d)/);
  const time = field(/\b([01]?\d:[0-5]\d|2[0-3]:[0-5]\d)\b/);
  const withoutDateTime = text.replace(date, " ").replace(time, " ");
  const seat = withoutDateTime.match(/(?:座位号?|座席|席位|\bseat(?:\s+no\.?)?\b)\s*[:：#-]?\s*([A-Z]{0,3}\d{1,4}[A-Z]?)(?![\w:])/i)?.[1]
    || (/座位|\bseat\b/i.test(text) ? withoutDateTime.match(/\b([A-Z]{1,2}\d{1,3}[A-Z]?|\d{1,3}[A-Z])\b/i)?.[1] : "") || "";
  const name = blocks.filter(b => /[a-z\u3400-\u9fff]{2}/i.test(b.text) && b.text.length <= 64 &&
    !(date && b.text.includes(date)) && !(time && b.text.includes(time)) &&
    !/https?:|travelmaster|test only|admission|order|booking|订单号|二维码|票号|\d{4}[-./]|@|座位|\b(seat|date|start|time)\b/i.test(b.text))
    .sort((a, b) => b.size - a.size)[0]?.text;
  return {
    title: (name || hints.title || filename.replace(/\.pdf$/i, "")).slice(0, 64),
    date: date || hints.date || "", time: time || hints.time || "", seat,
    place: (hints.place || "").slice(0, 64), holder: "",
  };
}
