import type { Receipt, ReceiptDraft } from "../../../packages/contracts/src/trip-notebook.ts";

export type ReceiptFile = { name: string; mime: string; data: string };
export type StoredReceipt = Omit<Receipt, "files"> & {
  ownerId: string;
  published: boolean;
  files: ReceiptFile[];
  fingerprint: string;
  recognition: ReceiptDraft["recognition"];
};

export function receiptSummary(receipt: StoredReceipt): Receipt {
  const { id, activityId, fields, files, source, createdAt } = receipt;
  return { id, activityId, fields, files: files.map(({ name, mime }) => ({ name, mime })), source, createdAt };
}
