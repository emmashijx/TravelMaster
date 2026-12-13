import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  blankNotebook, confirmReceiptSchema, createBookingActivity, dateAfter, isLocalDate, maxReceiptBytes, receiptFileTypes, receiptUploadSchema, workspaceId, workspacePath,
} from "../../../packages/contracts/src/trip-notebook.ts";
import type {
  Activity, Expense, Notebook, ReceiptConfirmation, ReceiptDraft, ReceiptFields, Workspace,
} from "../../../packages/contracts/src/trip-notebook.ts";
import { DecisionError } from "./decisions.ts";
import { createReceiptRecognizer } from "./receipt-recognition.ts";
import type { RecognizeReceipt } from "./receipt-recognition.ts";
import { receiptSummary } from "./receipt-types.ts";
import type { ReceiptFile, StoredReceipt } from "./receipt-types.ts";
import { requireEditor, tripParams } from "./workspace.ts";
import type { TripParams, WorkspaceOptions, WorkspaceScope } from "./workspace.ts";

export const receiptPath = workspacePath + "/receipts";
export const uploadBodyLimit = 12 * 1024 * 1024;

type Upload = { text?: string; files: ReceiptFile[] };

const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const knownFile = (mime: string) => receiptFileTypes.some(type => type === mime);

function checkFile(file: ReceiptFile) {
  const bytes = Buffer.from(file.data, "base64");
  const prefix = bytes.subarray(0, 12);
  const valid = file.mime === "application/pdf" && prefix.subarray(0, 5).toString() === "%PDF-" ||
    file.mime === "image/jpeg" && prefix.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ||
    file.mime === "image/png" && prefix.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    file.mime === "image/webp" && prefix.subarray(0, 4).toString() === "RIFF" && prefix.subarray(8).toString() === "WEBP";
  if (!knownFile(file.mime) || !valid || bytes.toString("base64") !== file.data) throw new DecisionError(400, "请上传有效的 PDF、PNG、JPEG 或 WebP 文件。");
  return bytes;
}

export function suggestActivity(fields: ReceiptFields, workspace: Workspace): Activity | undefined {
  if (!workspace.notebook) return undefined;
  const notebook = workspace.notebook;
  const order = normalize(fields.order);
  const title = normalize(fields.title);
  const match = notebook.events.flatMap(event => {
    const eventOrder = normalize(event.order ?? "");
    const eventTitle = normalize(event.title);
    if (order && eventOrder === order) return [{ event, score: 10 }];
    if (order && eventOrder || title.length < 3 || eventTitle.length < 3) return [];
    const name = title === eventTitle ? 3 : title.includes(eventTitle) || eventTitle.includes(title) ? 2 : 0;
    if (!name) return [];
    const date = fields.date ? Number(dateAfter(notebook.start, event.day) === fields.date) * 2 : 0;
    return [{ event, score: name + date }];
  }).sort((left, right) => right.score - left.score);
  return match[0] && match[0].score >= 3 && match[0].score !== match[1]?.score ? match[0].event : undefined;
}

export async function describeDraft(receipt: StoredReceipt, scope: WorkspaceScope): Promise<ReceiptDraft> {
  const { activityId: _activityId, ...summary } = receiptSummary(receipt);
  const workspace = await scope.read();
  return {
    ...summary, recognition: receipt.recognition,
    suggestedActivityId: suggestActivity(receipt.fields, workspace)?.id ?? null,
    duplicateId: await scope.findDuplicate(receipt.fingerprint) ??
      (normalize(receipt.fields.order) && workspace.receipts.find(other =>
        normalize(other.fields.order) === normalize(receipt.fields.order) &&
        other.fields.amount === receipt.fields.amount && other.fields.payment === receipt.fields.payment
      )?.id || null),
  };
}

export async function makeDraft(
  options: WorkspaceOptions, tripId: string, actorId: string, upload: Upload,
  recognize: RecognizeReceipt, source: "file" | "gmail", messageId?: string,
) {
  const text = upload.text?.trim() ?? "";
  if (!upload.files.length && !(source === "gmail" && text)) throw new DecisionError(400, "请选择凭证文件。");
  const buffers = upload.files.map(checkFile);
  if (buffers.reduce((sum, item) => sum + item.length, 0) > maxReceiptBytes) throw new DecisionError(400, "一次导入的文件合计最多 8 MB。");
  await options.store.withTrip(tripId, actorId, false, async scope => {
    requireEditor(scope.actor);
    if (await scope.draftCount() >= 12) throw new DecisionError(409, "请先处理已有的票据草稿。");
  });
  const fileHashes = buffers.map(bytes => createHash("sha256").update(bytes).digest("hex")).sort();
  const fingerprint = createHash("sha256").update(JSON.stringify(fileHashes.length ? fileHashes : [messageId, text])).digest("hex");
  const fields = await recognize({ files: upload.files, text });
  const files = upload.files;
  const created: StoredReceipt = {
    id: crypto.randomUUID(), activityId: null, source, createdAt: new Date().toISOString(), fields, files,
    ownerId: actorId, published: false, fingerprint,
    recognition: fields.amount || fields.date || fields.order || fields.category ? "recognized" : "manual",
  };
  return options.store.withTrip(tripId, actorId, true, async scope => {
    requireEditor(scope.actor);
    if (await scope.draftCount() >= 12) throw new DecisionError(409, "请先处理已有的票据草稿。");
    await scope.saveReceipt(created);
    return describeDraft(created, scope);
  });
}

function writeReceiptExpense(notebook: Notebook, actorId: string, receiptId: string, input: ReceiptConfirmation) {
  const { fields, activityId } = input;
  const date = input.expenseDate || fields.date;
  if (fields.payment !== "paid" || !fields.amount || Number(fields.amount) <= 0 || !fields.currency || !isLocalDate(date)) {
    throw new DecisionError(400, "请确认实付金额、币种和记账日期。");
  }
  const linked = notebook.expenses.find(expense => expense.receiptId === receiptId);
  if (linked && input.expenseId && linked.id !== input.expenseId) throw new DecisionError(409, "这张凭证已关联一笔账目。");
  const explicit = notebook.expenses.find(expense => expense.id === input.expenseId);
  if (input.expenseId && !explicit) throw new DecisionError(404, "找不到要更新的账目。");
  if (explicit && (explicit.activityId ?? null) !== activityId) throw new DecisionError(400, "账目与所选预订不一致。");
  const previous = linked ?? explicit ?? (activityId ? notebook.expenses.find(expense => expense.activityId === activityId &&
    expense.currency === fields.currency && Number(expense.amount) === Number(fields.amount)) : undefined);
  const expense: Expense = {
    id: previous?.id ?? crypto.randomUUID(),
    title: fields.title.trim() || previous?.title || notebook.events.find(event => event.id === activityId)?.title || "票据支出",
    date, amount: fields.amount, currency: fields.currency, category: fields.category || "其他",
    payerId: previous?.payerId ?? actorId, memo: previous?.memo ?? "",
    receiptId, ...(activityId ? { activityId } : {}),
  };
  notebook.expenses = [...notebook.expenses.filter(other => other.id !== expense.id), expense];
  return expense;
}

export async function confirmReceipt(scope: WorkspaceScope, receiptId: string, input: ReceiptConfirmation) {
  requireEditor(scope.actor);
  const receipt = await scope.findReceipt(receiptId);
  if (!receipt || receipt.ownerId !== scope.actor.id) throw new DecisionError(404, "找不到票据草稿。");
  if (receipt.published) return receiptSummary(receipt);
  const { fields, newBooking } = input;
  if (fields.date && !isLocalDate(fields.date) || fields.endDate && !isLocalDate(fields.endDate)) {
    throw new DecisionError(400, "请核对票据日期。");
  }
  if (newBooking && (input.activityId || input.expenseId)) {
    throw new DecisionError(400, "新建预约时请取消关联已有预约和账目。");
  }
  const current = await scope.read();
  const notebook = current.notebook ?? blankNotebook(scope.trip);
  if (await scope.findDuplicate(receipt.fingerprint)) throw new DecisionError(409, "相同的文件或邮件已导入。");

  let activity = notebook.events.find(event => event.id === input.activityId);
  if (input.activityId && !activity) throw new DecisionError(404, "所选预订已移除，请选择其他预订。");
  if (newBooking) {
    let booking: Activity;
    try {
      booking = createBookingActivity(notebook, fields, newBooking, crypto.randomUUID());
    } catch (failure) {
      throw new DecisionError(400, failure instanceof Error ? failure.message : "请核对预约信息。");
    }
    const order = normalize(booking.order ?? "");
    const duplicate = order && notebook.events.some(event => normalize(event.order ?? "") === order &&
      event.day === booking.day && (!event.time || !booking.time || event.time === booking.time));
    if (duplicate) throw new DecisionError(409, "这天已有相同订单号的预约，请选择关联已有预约。");
    if (notebook.events.length >= 1000) throw new DecisionError(409, "这趟旅行的行程已达上限。");
    activity = booking;
    notebook.events.push(booking);
  }
  const activityId = activity?.id ?? null;
  if (!activityId && !input.recordExpense) throw new DecisionError(400, "请选择已有预约、新建预约，或记为日常支出。");
  if (activity) {
    if (activity.status === "free") activity.status = "booked";
    if (!activity.order && fields.order.trim()) activity.order = fields.order.trim();
    if (!activity.price && fields.amount && fields.currency) {
      activity.price = fields.amount;
      activity.currency = fields.currency;
    }
  }
  if (input.recordExpense) writeReceiptExpense(notebook, scope.actor.id, receiptId, { ...input, activityId });
  await scope.write(notebook, current.version);
  await scope.publishReceipt(receiptId, fields, activityId);
  return receiptSummary({ ...receipt, fields, activityId, published: true });
}

export function registerReceiptRoutes(app: FastifyInstance, options: WorkspaceOptions, recognize: RecognizeReceipt = createReceiptRecognizer()) {
  const params = tripParams(options.allowDemoIds);
  const detail = { ...params, required: ["tripId", "receiptId"], properties: { ...params.properties, receiptId: workspaceId } };
  const fileParams = { ...detail, required: [...detail.required, "index"], properties: { ...detail.properties, index: { type: "string", pattern: "^[0-3]$" } } };
  type Detail = TripParams & { receiptId: string };
  const actor = async (request: FastifyRequest) => (await options.access(request)).id;
  app.get<{ Params: TripParams }>(receiptPath + "/drafts", { schema: { params } }, async request =>
    options.store.withTrip(request.params.tripId, await actor(request), false, async scope => {
      requireEditor(scope.actor);
      return Promise.all((await scope.draftList()).map(receipt => describeDraft(receipt, scope)));
    }));
  app.post<{ Params: TripParams; Body: Upload }>(receiptPath + "/drafts", {
    bodyLimit: uploadBodyLimit, schema: { params, body: receiptUploadSchema },
  }, async request => makeDraft(options, request.params.tripId, await actor(request), request.body, recognize, "file"));
  app.post<{ Params: Detail; Body: ReceiptConfirmation }>(receiptPath + "/drafts/:receiptId/confirm", {
    schema: { params: detail, body: confirmReceiptSchema },
  }, async request => options.store.withTrip(request.params.tripId, await actor(request), true,
    scope => confirmReceipt(scope, request.params.receiptId, request.body)));
  app.post<{ Params: Detail; Body: ReceiptConfirmation }>(receiptPath + "/:receiptId/expense", {
    schema: { params: detail, body: confirmReceiptSchema },
  }, async request => options.store.withTrip(request.params.tripId, await actor(request), true, async scope => {
    requireEditor(scope.actor);
    const receipt = await scope.findReceipt(request.params.receiptId);
    if (!receipt?.published) throw new DecisionError(404, "找不到已保存的凭证。");
    const { notebook, version } = await scope.read();
    if (!notebook) throw new DecisionError(409, "请先初始化旅行工作区。");
    const expense = writeReceiptExpense(notebook, scope.actor.id, receipt.id, { ...request.body, activityId: receipt.activityId });
    await scope.write(notebook, version);
    return expense;
  }));
  app.delete<{ Params: Detail }>(receiptPath + "/drafts/:receiptId", { schema: { params: detail } }, async request =>
    options.store.withTrip(request.params.tripId, await actor(request), true, async scope => {
      requireEditor(scope.actor);
      await scope.discardDraft(request.params.receiptId);
      return { ok: true };
    }));
  app.get<{ Params: Detail & { index: string } }>(receiptPath + "/:receiptId/files/:index", {
    schema: { params: fileParams },
  }, async (request, reply) => options.store.withTrip(request.params.tripId, await actor(request), false, async scope => {
    const file = (await scope.findReceipt(request.params.receiptId))?.files[Number(request.params.index)];
    if (!file) throw new DecisionError(404, "找不到这个凭证文件。");
    return reply.type(file.mime).header("Cache-Control", "private, no-store").header("X-Content-Type-Options", "nosniff")
      .header("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(file.name.replace(/[!()']/g, "_")))
      .send(Buffer.from(file.data, "base64"));
  }));
}
