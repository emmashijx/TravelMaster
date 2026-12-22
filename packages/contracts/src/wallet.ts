// The private API accepts ticket data only. Provider options never come from the browser.
export const walletPath = "/api/v1/wallet";
export const walletFormats = ["QR", "Aztec", "PDF417", "Code128"] as const;
export const walletColors = ["blue", "green", "purple", "orange", "red", "dark"] as const;
export const walletBatchSize = 10;

export type WalletTicket = {
  title: string; date: string; time: string; seat: string; holder: string; place: string;
  color: typeof walletColors[number]; format: typeof walletFormats[number]; code: string;
};

export function supportedCode(format: WalletTicket["format"], value: string) {
  // Never reinterpret binary, GS1 controls or uncertain character encodings as a different ticket.
  return value.length <= (format === "Code128" ? 80 : 1024) && /^[ -~]+$/.test(value) && !!value.trim();
}

export function validTicket(input: unknown): input is WalletTicket {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const t = input as WalletTicket;
  const lengths = { title: 64, date: 32, time: 24, seat: 32, place: 64, holder: 40 };
  return Object.keys(t).length === 9 && Object.entries(lengths).every(([field, limit]) => {
    const value = t[field as keyof typeof lengths];
    return typeof value === "string" && value.length <= limit && !/[\x00-\x1f\x7f]/.test(value);
  }) && !!t.title.trim() && walletColors.includes(t.color) && walletFormats.includes(t.format)
    && typeof t.code === "string" && supportedCode(t.format, t.code);
}
