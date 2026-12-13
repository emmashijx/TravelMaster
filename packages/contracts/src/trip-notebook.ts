import { Type } from "@sinclair/typebox";
import type { Static } from "@sinclair/typebox";
import type { Trip } from "./trips.ts";

const object = <T extends Parameters<typeof Type.Object>[0]>(properties: T) =>
  Type.Object(properties, { additionalProperties: false });
const text = (maxLength: number) => Type.String({ maxLength });
export const workspaceId = Type.String({ pattern: "^[a-zA-Z0-9_-]{1,100}$" });
export const localDate = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
const optionalDate = Type.Union([localDate, Type.Literal("")]);
const time = Type.String({ pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$|^$" });
const title = Type.String({ minLength: 1, maxLength: 120, pattern: "\\S" });
export const categories = ["餐饮", "交通", "住宿", "门票", "购物", "其他"] as const;
const point = object({
  label: title,
  lat: Type.Number({ minimum: -90, maximum: 90 }),
  lng: Type.Number({ minimum: -180, maximum: 180 }),
});

export const activitySchema = object({
  id: workspaceId,
  day: Type.Integer({ minimum: 0, maximum: 730 }),
  title,
  slot: Type.Union([Type.Literal("上午"), Type.Literal("下午"), Type.Literal("晚上"), Type.Literal("交通"), Type.Literal("住宿")]),
  time,
  endTime: Type.Optional(time),
  endDate: Type.Optional(optionalDate),
  desc: text(3000),
  status: Type.Union([Type.Literal("free"), Type.Literal("pending"), Type.Literal("booked")]),
  deadline: text(30),
  url: text(2000),
  place: Type.Optional(point),
  arrival: Type.Optional(point),
  order: Type.Optional(text(160)),
  price: Type.Optional(Type.String({ pattern: "^\\d{1,10}(?:\\.\\d{1,3})?$" })),
  currency: Type.Optional(Type.String({ pattern: "^[A-Z]{3}$" })),
});

export const expenseSchema = object({
  id: workspaceId,
  title,
  date: localDate,
  amount: Type.String({ pattern: "^\\d{1,10}(?:\\.\\d{1,3})?$" }),
  currency: Type.String({ pattern: "^[A-Z]{3}$" }),
  category: text(40),
  memo: text(3000),
  payerId: Type.Optional(workspaceId),
  activityId: Type.Optional(workspaceId),
  receiptId: Type.Optional(workspaceId),
});

export const taskSchema = object({
  id: workspaceId,
  title,
  deadline: optionalDate,
  assigneeId: Type.Union([workspaceId, Type.Null()]),
  activityId: Type.Union([workspaceId, Type.Null()]),
  mode: Type.Union([Type.Literal("team"), Type.Literal("individual")]),
  done: Type.Boolean(),
  checkedBy: Type.Array(workspaceId, { uniqueItems: true, maxItems: 50 }),
});

export const notebookSchema = object({
  title,
  start: localDate,
  length: Type.Integer({ minimum: 1, maximum: 731 }),
  notes: Type.Record(Type.String({ pattern: "^\\d{1,3}$" }), text(3000), { maxProperties: 731 }),
  events: Type.Array(activitySchema, { maxItems: 1000 }),
  expenses: Type.Array(expenseSchema, { maxItems: 2000 }),
  tasks: Type.Array(taskSchema, { maxItems: 500 }),
});
export const notebookUpdateSchema = object({ version: Type.Integer({ minimum: 0 }), notebook: notebookSchema });
export type Activity = Static<typeof activitySchema>;
export type Expense = Static<typeof expenseSchema>;
export type Task = Static<typeof taskSchema>;
export type Notebook = Static<typeof notebookSchema>;
export type NotebookUpdate = Static<typeof notebookUpdateSchema>;
export type WorkspaceMember = { id: string; name: string; role: Trip["role"] };
export type Workspace = {
  version: number;
  notebook: Notebook | null;
  actor: WorkspaceMember;
  members: WorkspaceMember[];
  receipts: Receipt[];
};

export const receiptFieldsSchema = object({
  title: text(120),
  date: optionalDate,
  endDate: optionalDate,
  time,
  order: text(160),
  amount: Type.Union([Type.Literal(""), expenseSchema.properties.amount]),
  currency: Type.Union([Type.Literal(""), expenseSchema.properties.currency]),
  category: text(40),
  payment: Type.Union([Type.Literal("paid"), Type.Literal("due"), Type.Literal("unknown")]),
});
export type ReceiptFields = Static<typeof receiptFieldsSchema>;
export type Receipt = {
  id: string;
  activityId: string | null;
  fields: ReceiptFields;
  files: { name: string; mime: string }[];
  source: "gmail" | "file";
  createdAt: string;
};
export type ReceiptDraft = Omit<Receipt, "activityId"> & {
  suggestedActivityId: string | null;
  duplicateId: string | null;
  recognition: "recognized" | "manual";
};
export const emptyReceiptFields: ReceiptFields = {
  title: "", date: "", endDate: "", time: "", order: "", amount: "", currency: "",
  category: "", payment: "unknown",
};

export const bookingKinds = ["住宿", "交通", "门票"] as const;
export type BookingKind = typeof bookingKinds[number];

export function createBookingActivity(
  notebook: Pick<Notebook, "start" | "length">,
  fields: Pick<ReceiptFields, "title" | "date" | "endDate" | "time" | "order" | "amount" | "currency">,
  kind: BookingKind,
  id: string,
): Activity {
  if (!fields.title.trim()) throw new Error("请填写预约名称。");
  if (!isLocalDate(fields.date)) throw new Error("请填写有效的预约日期。");
  const day = (Date.parse(fields.date) - Date.parse(notebook.start)) / 86_400_000;
  if (day < 0 || day >= notebook.length || day > 730) throw new Error("预约日期须在这趟旅行的日期范围内。");
  if (fields.endDate && (!isLocalDate(fields.endDate) || fields.endDate < fields.date)) {
    throw new Error("请核对结束日期，结束日期不能早于预约日期。");
  }
  const period = fields.time >= "18:00" ? "晚上" : fields.time >= "12:00" ? "下午" : "上午";
  const slot = kind === "门票" ? period : kind;
  return {
    id, day, title: fields.title.trim(), slot, time: fields.time, desc: "", status: "booked", deadline: "", url: "",
    ...(fields.endDate ? { endDate: fields.endDate } : {}),
    ...(fields.order.trim() ? { order: fields.order.trim() } : {}),
    ...(fields.amount && fields.currency ? { price: fields.amount, currency: fields.currency } : {}),
  };
}

export const receiptFileTypes = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export const maxReceiptBytes = 8 * 1024 * 1024;
export const deleteTripSchema = object({ confirmation: text(100) });
export const consumptionKinds = ["cola", "iceCream", "fries"] as const;
const consumptionFields = { id: workspaceId, date: localDate, quantity: Type.Integer({ minimum: 1, maximum: 999 }) };
export const consumptionEntrySchema = Type.Union([
  object({ ...consumptionFields, kind: Type.Literal("cola"), sizeMl: Type.Integer({ minimum: 1, maximum: 10_000 }) }),
  object({ ...consumptionFields, kind: Type.Literal("iceCream") }),
  object({ ...consumptionFields, kind: Type.Literal("fries") }),
]);
export type ConsumptionEntry = Static<typeof consumptionEntrySchema>;
export type ConsumptionTotals = { colaCount: number; colaMl: number; iceCream: number; fries: number };
export type ConsumptionSummary = { entries: ConsumptionEntry[]; current: ConsumptionTotals; all: ConsumptionTotals };

export function sumConsumption(entries: (Pick<ConsumptionEntry, "kind" | "quantity"> & { sizeMl?: number })[]): ConsumptionTotals {
  const totals: ConsumptionTotals = { colaCount: 0, colaMl: 0, iceCream: 0, fries: 0 };
  for (const { kind, quantity, sizeMl } of entries) {
    if (kind === "cola") {
      totals.colaCount += quantity;
      totals.colaMl += quantity * (sizeMl ?? 0);
    } else {
      totals[kind] += quantity;
    }
  }
  return totals;
}
export type DeleteTripInput = Static<typeof deleteTripSchema>;
export const workspacePath = "/api/v1/trips/:tripId/workspace";

export function dateAfter(date: string, days: number): string {
  const instant = new Date(date + "T12:00:00Z");
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

export function isLocalDate(date: string): boolean {
  const time = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
}

export function blankNotebook(trip: Pick<Trip, "name" | "startDate" | "endDate">): Notebook {
  return {
    title: trip.name, start: trip.startDate,
    length: Math.round((Date.parse(trip.endDate) - Date.parse(trip.startDate)) / 86_400_000) + 1,
    notes: {}, events: [], expenses: [], tasks: [],
  };
}

const nullId = Type.Union([workspaceId, Type.Null()]);
const fileSchema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 180 }),
  mime: Type.String({ maxLength: 30 }),
  data: Type.String({ minLength: 4, maxLength: Math.ceil(maxReceiptBytes / 3) * 4, pattern: "^[A-Za-z0-9+/]+={0,2}$" }),
}, { additionalProperties: false });
export const receiptUploadSchema = Type.Object({
  text: Type.Optional(Type.String({ maxLength: 12_000 })),
  files: Type.Array(fileSchema, { maxItems: 3 }),
}, { additionalProperties: false });
export const gmailUploadSchema = Type.Object({
  ...receiptUploadSchema.properties,
  messageId: Type.String({ minLength: 1, maxLength: 180 }),
}, { additionalProperties: false });
export const confirmReceiptSchema = Type.Object({
  fields: receiptFieldsSchema,
  activityId: nullId,
  recordExpense: Type.Boolean(),
  newBooking: Type.Optional(Type.Union([Type.Literal("住宿"), Type.Literal("交通"), Type.Literal("门票")])),
  expenseId: Type.Optional(nullId),
  expenseDate: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
}, { additionalProperties: false });

export type ReceiptConfirmation = Static<typeof confirmReceiptSchema>;
