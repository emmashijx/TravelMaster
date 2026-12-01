export type TravelOption = {
  id: string;
  label: string;
  detail: string;
  keywords?: string;
};

// ISO 3166-1 alpha-2 codes. Intl provides the localized display names.
const countryCodes = `
  AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE
  BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD
  CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM
  DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF
  GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU
  ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN
  KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME
  MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA
  NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM
  PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI
  SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK
  TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI
  VN VU WF WS YE YT ZA ZM ZW
`.trim().split(/\s+/);

const chineseRegion = new Intl.DisplayNames("zh-CN", { type: "region" });
const englishRegion = new Intl.DisplayNames("en", { type: "region" });
const countryOrder = new Intl.Collator("zh-CN-u-co-pinyin");

export const countries = countryCodes.map(id => ({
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

export const timeZones: TravelOption[] = [
  { id: "UTC", label: "协调世界时", detail: "UTC" },
  ...Intl.supportedValuesOf("timeZone").map(id => {
    const formatter = new Intl.DateTimeFormat("zh-CN", { timeZone: id, timeZoneName: "longGeneric" });
    const name = formatter.formatToParts().find(part => part.type === "timeZoneName")?.value;
    return { id, label: name ?? id, detail: id, keywords: zoneCityNames[id] };
  }),
];

function normalizeSearch(text: string) {
  return text.normalize("NFKD").replace(/[\p{M}'’]/gu, "").replace(/[/_-]+/g, " ").toLowerCase();
}

export function matchesTravelOption(option: TravelOption, query: string) {
  const text = normalizeSearch(`${option.label} ${option.detail} ${option.id} ${option.keywords ?? ""}`);
  return normalizeSearch(query).trim().split(/\s+/).every(word => text.includes(word));
}
