import { bookingStatus, bookingUrl, normalizeDate, normalizeTime, parseItineraryTable, suggestedSlot } from "./itinerary-import.ts";
import type { ImportedActivity, ImportRange, ImportSlot, ItineraryFileResult } from "./itinerary-import.ts";

type Sheet = { name: string; rows: string[][] };
const normal = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\s/_-]+/g, "");
const scheduleSlots: { slot: ImportSlot; heading: RegExp }[] = [
  { slot: "上午", heading: /^(?:morning)?(?:上午|早上)$|^morning$/ },
  { slot: "下午", heading: /^(?:afternoon)?(?:中午)?下午$|^afternoon$/ },
  { slot: "晚上", heading: /^(?:evening)?(?:晚上|晚间)$|^evening$/ },
  { slot: "交通", heading: /^(?:交通|transport|transportation)$/ },
];

function cellAt(row: string[], headers: string[], match: RegExp) {
  return row[headers.findIndex(header => match.test(header))]?.trim() ?? "";
}

function description(...parts: string[]) {
  return [...new Set(parts.filter(Boolean))].join(" · ");
}

function titleAndDetail(value: string) {
  const title = value.trim();
  if (title.length <= 100) return { title, detail: "" };
  const first = title.split(/[；;\r\n]/, 1)[0].trim() || title;
  return { title: first.length <= 100 ? first : Array.from(first).slice(0, 48).join("") + "…", detail: title };
}

function parseSchedule(sheet: Sheet, range: ImportRange) {
  const { rows } = sheet;
  const head = rows.findIndex(row => {
    const headers = row.map(normal);
    return headers.some(header => /^(?:day|date|日期|行程日期)$/.test(header)) &&
      scheduleSlots.slice(0, 3).every(({ heading }) => headers.some(header => heading.test(header)));
  });
  if (head < 0) return null;
  const headers = rows[head].map(normal);
  const items = rows.slice(head + 1).flatMap(row => {
    const date = normalizeDate(cellAt(row, headers, /^(?:day|date|日期|行程日期)$/), range);
    if (!date) return [];
    const place = cellAt(row, headers, /^(?:城市区域|城市|地点|city|area)$/);
    const reminder = cellAt(row, headers, /^(?:预订注意事项|注意事项|预订)$/);
    const notes = cellAt(row, headers, /^(?:备注|notes?)$/);
    const slots = scheduleSlots.flatMap(({ slot, heading }) => {
      const text = cellAt(row, headers, heading);
      if (!text || /^(?:[-—–/／\s]+|无|暂无|n\/?a)$/i.test(text)) return [];
      const { title, detail } = titleAndDetail(text);
      return [{ date, time: normalizeTime(text), group: "schedule" as const, slot, title, desc: description(place, detail) }];
    });
    if (slots.length) slots[0].desc = description(slots[0].desc, reminder, notes);
    return slots;
  });
  const headingYears = rows.slice(0, head).flat()
    .flatMap(text => Array.from(text.matchAll(/\b((?:19|20)\d{2})(?=\s*年|[/.\-]\d{1,2})/g), match => Number(match[1])));
  return { items, headingYears };
}

function parseTickets(sheet: Sheet, range: ImportRange): ImportedActivity[] | null {
  const { rows } = sheet;
  const titleHeading = /^(?:项目门票|门票|门票名称|ticket)$/;
  const dateHeading = /^(?:日期|date|预约日期)$/;
  const head = rows.findIndex(row => row.some(cell => titleHeading.test(normal(cell))) &&
    row.some(cell => dateHeading.test(normal(cell))));
  if (head < 0) return null;
  const headers = rows[head].map(normal);
  return rows.slice(head + 1).flatMap(row => {
    const date = normalizeDate(cellAt(row, headers, dateHeading), range);
    const name = cellAt(row, headers, titleHeading);
    if (!date || !name) return [];
    const { title, detail } = titleAndDetail(name);
    const place = cellAt(row, headers, /^(?:国家城市|地点|城市|location)$/);
    const proposedTime = cellAt(row, headers, /^(?:建议时间(?:\(当地\))?|时间|time)$/);
    const status = cellAt(row, headers, /^(?:预订状态|预约状态|status)$/);
    const notes = cellAt(row, headers, /^(?:购票与安排备注|备注|notes?)$/);
    const url = bookingUrl(cellAt(row, headers, /^(?:官网购票链接|购票链接|链接|url)$/));
    const time = normalizeTime(proposedTime);
    return [{
      date, time, slot: suggestedSlot(time), title, group: "ticket",
      desc: description(place, proposedTime, detail, notes), status: bookingStatus(status), url,
    }];
  });
}

function parseStays(sheet: Sheet, range: ImportRange): ImportedActivity[] | null {
  const { rows } = sheet;
  const titleHeading = /^(?:住宿名称|住宿|酒店名称|hotel)$/;
  const checkIn = /^(?:入住日期|入住|checkin)$/;
  const head = rows.findIndex(row => row.some(cell => titleHeading.test(normal(cell))) &&
    row.some(cell => checkIn.test(normal(cell))));
  if (head < 0) return null;
  const headers = rows[head].map(normal);
  return rows.slice(head + 1).flatMap(row => {
    const date = normalizeDate(cellAt(row, headers, checkIn), range);
    const name = cellAt(row, headers, titleHeading);
    if (!date || !name) return [];
    const { title, detail } = titleAndDetail(name);
    const end = normalizeDate(cellAt(row, headers, /^(?:退房日期|退房|checkout)$/), range);
    const place = cellAt(row, headers, /^(?:城市|地点|city)$/);
    const room = cellAt(row, headers, /^(?:房型与床型|房型|room)$/);
    const conditions = cellAt(row, headers, /^(?:价格、退改与额外费用|入住备注|备注|notes?)$/);
    const url = bookingUrl(cellAt(row, headers, /^(?:房源链接|酒店链接|链接|url)$/));
    return [{
      date, time: "", slot: "住宿", title, group: "stay", url,
      desc: description(place, end ? `退房 ${end}` : "", room, detail, conditions),
    }];
  });
}

export function parseItineraryWorkbook(sheets: Sheet[], range: ImportRange): ItineraryFileResult {
  const rows: ImportedActivity[] = [];
  const scheduleRows: ImportedActivity[] = [];
  const headingYears = new Set<number>();
  for (const sheet of sheets) {
    const schedule = parseSchedule(sheet, range);
    if (schedule) {
      schedule.items.forEach(row => { rows.push(row); scheduleRows.push(row); });
      schedule.headingYears.forEach(year => headingYears.add(year));
      continue;
    }
    rows.push(...(parseTickets(sheet, range) ?? parseStays(sheet, range) ??
      parseItineraryTable(sheet.rows, range)));
  }
  const fileYears = new Set(scheduleRows.map(row => Number(row.date.slice(0, 4))));
  const [from] = fileYears;
  const [to] = headingYears;
  const yearConflict = fileYears.size === 1 && headingYears.size === 1 && from !== to ? { from, to } : undefined;
  return { rows, yearConflict };
}
