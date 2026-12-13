import { countryTimeZones } from "./country-time-zones.ts";

export type TravelOption = {
  id: string;
  label: string;
  detail: string;
  keywords?: string;
};

const chineseRegion = new Intl.DisplayNames("zh-CN", { type: "region" });
const englishRegion = new Intl.DisplayNames("en", { type: "region" });
const countryOrder = new Intl.Collator("zh-CN-u-co-pinyin");

export const countries = Object.keys(countryTimeZones).map(id => ({
  id,
  label: chineseRegion.of(id) ?? id,
  detail: englishRegion.of(id) ?? id,
})).sort((a, b) => countryOrder.compare(a.label, b.label));

const zoneCityNames: Record<string, string> = {
  "Africa/Cairo": "开罗",
  "America/Chicago": "芝加哥",
  "America/Los_Angeles": "洛杉矶",
  "America/New_York": "纽约",
  "America/Toronto": "多伦多",
  "America/Vancouver": "温哥华",
  "Asia/Bangkok": "曼谷",
  "Asia/Dubai": "迪拜",
  "Asia/Seoul": "首尔",
  "Asia/Shanghai": "上海 北京",
  "Asia/Tokyo": "东京",
  "Australia/Sydney": "悉尼",
  "Europe/Amsterdam": "阿姆斯特丹",
  "Europe/Berlin": "柏林",
  "Europe/Lisbon": "里斯本 葡萄牙",
  "Europe/London": "伦敦",
  "Europe/Madrid": "马德里 西班牙",
  "Europe/Paris": "巴黎",
  "Europe/Rome": "罗马",
  "Pacific/Auckland": "奥克兰",
};

function describeTimeZone(id: string): TravelOption {
  const formatter = new Intl.DateTimeFormat("zh-CN", { timeZone: id, timeZoneName: "longGeneric" });
  const name = formatter.formatToParts().find(part => part.type === "timeZoneName")?.value;
  return { id, label: name ?? id, detail: id, keywords: zoneCityNames[id] };
}

export const timeZones: TravelOption[] = [
  { id: "UTC", label: "协调世界时", detail: "UTC" },
  ...Intl.supportedValuesOf("timeZone").map(describeTimeZone),
];

export function readTimeZone(id: string | null | undefined): TravelOption | null {
  if (!id) return null;
  const known = timeZones.find(zone => zone.id === id);
  if (known) return known;
  try {
    return describeTimeZone(id);
  } catch {
    return { id, label: id, detail: id };
  }
}

export function timeZoneForCountry(countryId: string | undefined): TravelOption | null {
  return countryId ? readTimeZone(countryTimeZones[countryId]) : null;
}

function normalizeSearch(text: string) {
  return text.normalize("NFKD").replace(/[\p{M}'’]/gu, "").replace(/[/_-]+/g, " ").toLowerCase();
}

export function matchesTravelOption(option: TravelOption, query: string) {
  const text = normalizeSearch(`${option.label} ${option.detail} ${option.id} ${option.keywords ?? ""}`);
  return normalizeSearch(query).trim().split(/\s+/).every(word => text.includes(word));
}
