export const importSlots = ["上午", "下午", "晚上", "交通", "住宿"] as const;
export type ImportSlot = typeof importSlots[number];
export type ImportRange = { start: string; length: number };
export type ImportGroup = "schedule" | "ticket" | "stay";
export type ImportStatus = "free" | "pending" | "booked";
export type ImportedActivity = {
  date: string;
  time: string;
  slot: ImportSlot;
  title: string;
  desc: string;
  group?: ImportGroup;
  status?: ImportStatus;
  url?: string;
};

export type ImportYearConflict = { from: number; to: number };
export type ItineraryFileResult = { rows: ImportedActivity[]; yearConflict?: ImportYearConflict };
export const maxImportRows = 150;
const dayMs = 86_400_000;
const isoDate = (value: number) => new Date(value).toISOString().slice(0, 10);

export function dateAt(range: ImportRange, day: number) {
  return isoDate(Date.parse(range.start) + day * dayMs);
}

function validDate(year: number, month: number, day: number) {
  const date = [String(year).padStart(4, "0"), String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
  return Number.isFinite(Date.parse(date)) && isoDate(Date.parse(date)) === date ? date : "";
}

export function dayOf(range: ImportRange, date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return -1;
  const value = Date.parse(date);
  const day = (value - Date.parse(range.start)) / dayMs;
  return Number.isInteger(day) && day >= 0 && day < range.length && isoDate(value) === date ? day : -1;
}

export function moveDateToYear(date: string, year: number) {
  return validDate(year, Number(date.slice(5, 7)), Number(date.slice(8, 10)));
}

export function normalizeDate(value: string, range: ImportRange) {
  const day = /^(?:day\s*(\d+)|第\s*(\d+)\s*天)$/i.exec(value);
  if (day) {
    const index = Number(day[1] || day[2]) - 1;
    return index >= 0 && index < range.length ? dateAt(range, index) : "";
  }
  const full = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T\s].*)?$/.exec(value);
  if (full) return validDate(+full[1], +full[2], +full[3]);
  const short = /^(\d{1,2})[-/.月](\d{1,2})日?$/.exec(value);
  if (!short) return "";
  const startYear = Number(range.start.slice(0, 4));
  const endYear = Number(dateAt(range, range.length - 1).slice(0, 4));
  const matches = [];
  for (let year = startYear; year <= endYear; year++) {
    const date = validDate(year, +short[1], +short[2]);
    if (dayOf(range, date) >= 0) matches.push(date);
  }
  return matches.length === 1 ? matches[0] : "";
}

const clock = /^(上午|下午|晚上|中午|早上|晚间)?\s*(\d{1,2})\s*[:：点时]\s*(\d{1,2})?\s*(?:分)?\s*(a\.?m\.?|p\.?m\.?)?/i;

export function normalizeTime(input: string) {
  const text = input.trim();
  if (/^0?\.\d+$/.test(text)) {
    const minutes = Math.round(Number(text) * 1440) % 1440;
    return [Math.floor(minutes / 60), minutes % 60].map(value => String(value).padStart(2, "0")).join(":");
  }
  const match = clock.exec(text);
  if (!match) return "";
  let hour = Number(match[2]);
  const minutes = Number(match[3] ?? 0);
  if (/下午|晚上|晚间|中午/.test(match[1] ?? "") || /^p/i.test(match[4] ?? "")) {
    if (hour < 12) hour += 12;
  } else if ((/上午|早上/.test(match[1] ?? "") || /^a/i.test(match[4] ?? "")) && hour === 12) {
    hour = 0;
  }
  if (hour > 23 || minutes > 59) return "";
  return [hour, minutes].map(value => String(value).padStart(2, "0")).join(":");
}

export function suggestedSlot(time: string, source = ""): ImportSlot {
  if (/交通|航班|火车|高铁|铁路|机场|渡轮|\bflight\b|\btrain\b|\bferry\b/i.test(source)) return "交通";
  if (/住宿|酒店|入住|退房|\bhotel\b|\bcheck[ -]?(?:in|out)\b/i.test(source)) return "住宿";
  if (/晚上|夜间|晚间|evening/i.test(source)) return "晚上";
  if (/下午|中午|afternoon/i.test(source)) return "下午";
  if (/上午|早上|morning/i.test(source)) return "上午";
  const hour = Number(time.slice(0, 2));
  return hour >= 18 ? "晚上" : hour >= 12 ? "下午" : "上午";
}

const aliases = {
  date: /^(日期|行程日期|第几天|天数|date|day)$/,
  time: /^(时间|开始时间|起始时间|出发时间|starttime|departuretime|time)$/,
  slot: /^(时段|类别|类型|period|slot|category|type)$/,
  title: /^(行程|行程名称|活动|活动名称|名称|标题|安排|事项|项目|景点|event|activity|title|name|plan|itinerary)$/,
  place: /^(地点|地址|出发地|目的地|location|place|address|destination)$/,
  desc: /^(备注|说明|描述|地点备注|详情|memo|note|notes|description|details)$/,
  status: /^(预约状态|预订状态|status)$/,
  url: /^(链接|网址|url|link)$/,
};

export function bookingStatus(value: string): ImportStatus | undefined {
  if (/无需|免预约|^free$/i.test(value)) return "free";
  if (/尚未|未预订|未预约|待预订|待预约|^pending$/i.test(value)) return "pending";
  if (/已预订|已预约|^booked$/i.test(value)) return "booked";
  return undefined;
}

export function bookingUrl(value: string) {
  const text = value.match(/https?:\/\/[^\s<>"；，、）】]+/i)?.[0];
  if (!text) return undefined;
  try {
    return new URL(text).href;
  } catch {
    return undefined;
  }
}

function activity(title: string, date: string, time: string, slot = "", desc = ""): ImportedActivity {
  return {
    date,
    time,
    slot: importSlots.includes(slot as ImportSlot) ? slot as ImportSlot : suggestedSlot(time, slot || title),
    title: title.trim(),
    desc: desc.trim(),
  };
}

export function parseItineraryTable(rows: string[][], range: ImportRange): ImportedActivity[] {
  const fields = Object.entries(aliases);
  const head = rows.findIndex(row => row.some(cell => aliases.title.test(cell.toLowerCase().replace(/[\s_/-]+/g, ""))));
  if (head < 0) return [];
  const indices = Object.fromEntries(fields.map(([name, pattern]) => [
    name, rows[head].findIndex(cell => pattern.test(cell.toLowerCase().replace(/[\s_/-]+/g, ""))),
  ]));
  let date = "";
  return rows.slice(head + 1).flatMap(row => {
    const value = (key: keyof typeof aliases) => row[indices[key]]?.trim() ?? "";
    if (value("date")) date = normalizeDate(value("date"), range);
    if (!value("title") || aliases.title.test(value("title").toLowerCase())) return [];
    return [{
      ...activity(value("title"), date, normalizeTime(value("time")), value("slot"),
        [...new Set([value("place"), value("desc")].filter(Boolean))].join(" · ")),
      status: bookingStatus(value("status")),
      url: bookingUrl(value("url")),
    }];
  });
}

export function parseDelimited(text: string, delimiter: string): string[][] {
  const result: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"' && (quoted || !cell)) {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (char === delimiter || char === "\n" || char === "\r")) {
      row.push(cell.trim());
      cell = "";
      if (char !== delimiter) {
        result.push(row);
        row = [];
        if (char === "\r" && text[i + 1] === "\n") i++;
      }
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error("表格里的引号没有闭合，请检查文件。");
  if (cell || row.length) result.push([...row, cell.trim()]);
  return result;
}

const datePrefix = /^(\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?|\d{1,2}[/.月-]\d{1,2}日?|Day\s*\d+|第\s*\d+\s*天)(?=$|[\s：:|｜—–-])/i;
const periods = /^(上午|下午|晚上|早上|晚间|中午|交通|住宿)\s*[：:]?\s*/;
const listPrefix = /^(?:[-*•·]\s+|\d+(?:[.)]\s+|、\s*))/;

export function parseItineraryText(text: string, range: ImportRange) {
  const lines = text.split(/\r?\n/);
  const table = lines.filter(line => /^\s*\|/.test(line))
    .map(line => line.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim()))
    .filter(row => row.some(cell => !/^\s*:?-+:?\s*$/.test(cell)));
  const tabular = parseItineraryTable(table, range);
  if (tabular.length) return tabular;

  const items: ImportedActivity[] = [];
  let date = "", slot = "";
  for (const raw of lines) {
    const plain = raw.trim();
    const bullet = listPrefix.test(plain);
    let line = plain.replace(/^#+\s*/, "").replace(listPrefix, "").trim();
    let hasDate = false;
    const heading = datePrefix.exec(line);
    if (heading) {
      hasDate = true;
      date = normalizeDate(heading[1], range);
      slot = "";
      line = line.slice(heading[0].length).replace(/^[\s：:|｜—–-]+/, "");
    }
    if (!line) continue;
    const period = periods.exec(line);
    if (period && !clock.test(line)) {
      slot = period[1];
      line = line.slice(period[0].length);
    }
    const start = clock.exec(line);
    const time = start ? normalizeTime(start[0]) : "";
    if (start) {
      line = line.slice(start[0].length)
        .replace(/^\s*[–—~-]\s*\d{1,2}[:：]\d{2}\s*/, "")
        .replace(/^[\s：:|｜—–-]+/, "");
    }
    const datedActivity = hasDate && !!date && !/^#|^(?:day\b|第)/i.test(plain);
    if (!line || !(start || period || datedActivity || (date && bullet && !hasDate))) continue;
    const [title, ...details] = line.split(/\s*[|｜]\s*|\s+@\s+|\s+(?=(?:地点|备注)[：:])/);
    if (title.trim()) items.push(activity(title, date, time, start?.[1] || slot, details.join(" · ")));
  }
  return items;
}

export function parseItineraryJson(source: unknown, range: ImportRange) {
  const backup = source && typeof source === "object" && "events" in source ? source : undefined;
  const rows = backup?.events ?? source;
  if (!Array.isArray(rows)) throw new Error("JSON 需要包含行程数组或旅行手记备份。");
  return rows.flatMap(row => {
    if (!row || typeof row !== "object") return [];
    const title = row.title ?? row.name ?? row.活动 ?? row.行程名称;
    if (typeof title !== "string" || !title.trim()) return [];
    const backupStart = backup && "start" in backup && typeof backup.start === "string" ? backup.start : range.start;
    const indexDate = Number.isInteger(row.day) && row.day >= 0 && row.day < 3650 && /^\d{4}-\d{2}-\d{2}$/.test(backupStart)
      ? new Date(Date.parse(backupStart) + row.day * dayMs) : null;
    const date = indexDate && Number.isFinite(+indexDate)
      ? isoDate(+indexDate) : normalizeDate(String(row.date ?? row.日期 ?? ""), range);
    return [activity(title, date, normalizeTime(String(row.time ?? row.时间 ?? "")), String(row.slot ?? row.时段 ?? ""),
      [row.place ?? row.location ?? row.地点, row.desc ?? row.notes ?? row.备注]
        .filter((value): value is string => typeof value === "string" && !!value).join(" · "))];
  });
}

export function importRowIssue(row: ImportedActivity, range: ImportRange) {
  if (!row.date || dayOf(range, row.date) < 0) return "日期须在当前旅行范围内";
  if (!row.title.trim() || row.title.length > 100) return "行程名称须在 1–100 字";
  if (row.time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.time)) return "时间格式须为 24 小时制";
  return "";
}

export function itineraryCsv(rows: ImportedActivity[]) {
  function cell(value: string) {
    const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  const statusNames = { free: "无需预约", pending: "待预约", booked: "已预约" };
  return "\uFEFF" + [["日期", "时间", "时段", "行程名称", "备注", "预约状态", "链接"],
    ...rows.map(row => [row.date, row.time, row.slot, row.title, row.desc,
      row.status ? statusNames[row.status] : "", row.url ?? ""])]
    .map(row => row.map(cell).join(",")).join("\r\n");
}
