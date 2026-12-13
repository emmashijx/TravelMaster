import type { FastifyInstance, FastifyRequest } from "fastify";
import { consumptionEntrySchema, deleteTripSchema, isLocalDate, notebookUpdateSchema, sumConsumption, workspaceId, workspacePath } from "../../../packages/contracts/src/trip-notebook.ts";
import type { ConsumptionEntry, ConsumptionSummary, DeleteTripInput, Notebook, NotebookUpdate, ReceiptFields, Workspace, WorkspaceMember } from "../../../packages/contracts/src/trip-notebook.ts";
import type { Trip } from "../../../packages/contracts/src/trips.ts";
import { receiptSummary } from "./receipt-types.ts";
import type { StoredReceipt } from "./receipt-types.ts";
import { DecisionError } from "./decisions.ts";

export type WorkspaceTrip = Pick<Trip, "name" | "startDate" | "endDate">;
export type WorkspaceScope = {
  trip: WorkspaceTrip;
  actor: WorkspaceMember;
  members: WorkspaceMember[];
  read(): Promise<Workspace>;
  deleteTrip(): Promise<void>;
  consumption(): Promise<ConsumptionSummary>;
  addConsumption(entry: ConsumptionEntry): Promise<void>;
  removeConsumption(id: string): Promise<void>;
  draftCount(): Promise<number>;
  draftList(): Promise<StoredReceipt[]>;
  findReceipt(id: string): Promise<StoredReceipt | undefined>;
  findDuplicate(fingerprint: string): Promise<string | null>;
  saveReceipt(receipt: StoredReceipt): Promise<void>;
  discardDraft(id: string): Promise<void>;
  publishReceipt(id: string, fields: ReceiptFields, activityId: string | null): Promise<void>;
  write(notebook: Notebook, version: number): Promise<number>;
};
export interface WorkspaceStore {
  withTrip<T>(tripId: string, actorId: string, writing: boolean, use: (scope: WorkspaceScope) => Promise<T>): Promise<T>;
}
export type WorkspaceAccess = (request: FastifyRequest) => Promise<{ id: string; name: string }>;
export type WorkspaceOptions = { store: WorkspaceStore; access: WorkspaceAccess; allowDemoIds?: boolean };
export type TripParams = { tripId: string };
export const tripParams = (allowDemoIds?: boolean) => ({
  type: "object", required: ["tripId"], additionalProperties: false,
  properties: { tripId: { type: "string", pattern: allowDemoIds ? "^[\\w-]{1,100}$" : "^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$" } },
});

export function requireEditor(actor: WorkspaceMember) {
  if (actor.role === "viewer") throw new DecisionError(403, "当前成员只有查看权限。");
}

function validateNotebook(next: Notebook, current: Workspace) {
  if (!isLocalDate(next.start)) throw new DecisionError(400, "旅行开始日期不正确。");
  for (const records of [next.events, next.expenses, next.tasks]) {
    if (new Set(records.map(record => record.id)).size !== records.length) {
      throw new DecisionError(400, "记录标识重复。");
    }
  }
  const oldTasks = new Map(current.notebook?.tasks.map(task => [task.id, task]));
  const members = new Set(current.members.map(member => member.id));
  const eventIds = new Set(next.events.map(event => event.id));
  const previousExpenses = new Map(current.notebook?.expenses.map(expense => [expense.id, expense]));
  const receipts = new Map(current.receipts.map(receipt => [receipt.id, receipt]));
  const receiptLinks = new Set<string>();
  for (const event of next.events) {
    if (event.endDate && !isLocalDate(event.endDate)) throw new DecisionError(400, "行程结束日期不正确。");
    if (event.url && !/^https?:\/\//i.test(event.url)) throw new DecisionError(400, "凭证链接须使用 HTTP 或 HTTPS。");
  }
  for (const expense of next.expenses) {
    const previous = previousExpenses.get(expense.id);
    if (!isLocalDate(expense.date) || Number(expense.amount) <= 0) throw new DecisionError(400, "账目日期或金额不正确。");
    if (expense.payerId && expense.payerId !== previous?.payerId && !members.has(expense.payerId)) {
      throw new DecisionError(400, "付款人必须是旅行成员。");
    }
    if (expense.activityId && expense.activityId !== previous?.activityId && !eventIds.has(expense.activityId)) {
      throw new DecisionError(400, "找不到关联行程。");
    }
    if (expense.receiptId) {
      if (!receipts.has(expense.receiptId) || receiptLinks.has(expense.receiptId)) throw new DecisionError(400, "凭证已关联其他账目或不可用。");
      receiptLinks.add(expense.receiptId);
    }
  }
  for (const task of next.tasks) {
    const old = oldTasks.get(task.id);
    if (task.deadline && !isLocalDate(task.deadline)) throw new DecisionError(400, "待办截止日期不正确。");
    if (task.assigneeId && task.assigneeId !== old?.assigneeId && !members.has(task.assigneeId)) {
      throw new DecisionError(400, "负责人必须是旅行成员。");
    }
    if (task.activityId && task.activityId !== old?.activityId && !eventIds.has(task.activityId)) {
      throw new DecisionError(400, "找不到待办关联的行程。");
    }
    const otherChecks = (ids: string[]) => ids.filter(id => id !== current.actor.id).sort().join(",");
    if (otherChecks(task.checkedBy) !== otherChecks(old?.checkedBy ?? [])) {
      throw new DecisionError(403, "同行成员需分别勾选自己的进度。");
    }
    if (task.mode === "team" && task.checkedBy.length) throw new DecisionError(400, "全队待办使用统一完成状态。");
  }
}

export function registerWorkspaceRoutes(app: FastifyInstance, options: WorkspaceOptions) {
  const { access, store } = options;
  const schema = { params: tripParams(options.allowDemoIds) };
  app.get<{ Params: TripParams }>(workspacePath, { schema }, async request => {
    const actor = await access(request);
    return store.withTrip(request.params.tripId, actor.id, false, scope => scope.read());
  });
  app.delete<{ Params: TripParams; Body: DeleteTripInput }>(workspacePath, {
    schema: { ...schema, body: deleteTripSchema },
  }, async request => {
    const actor = await access(request);
    return store.withTrip(request.params.tripId, actor.id, true, async scope => {
      if (scope.actor.role !== "owner") throw new DecisionError(403, "只有旅行所有者可以删除旅行。");
      if (request.body.confirmation.trim() !== scope.trip.name.trim()) {
        throw new DecisionError(409, "旅行名称不匹配，请核对后再删除。");
      }
      await scope.deleteTrip();
      return { ok: true };
    });
  });
  const consumptionPath = workspacePath + "/consumption";
  app.get<{ Params: TripParams }>(consumptionPath, { schema }, async request => {
    const actor = await access(request);
    return store.withTrip(request.params.tripId, actor.id, false, scope => scope.consumption());
  });
  app.post<{ Params: TripParams; Body: ConsumptionEntry }>(consumptionPath, {
    schema: { ...schema, body: consumptionEntrySchema },
  }, async request => {
    const actor = await access(request);
    return store.withTrip(request.params.tripId, actor.id, true, async scope => {
      const { date } = request.body;
      if (!isLocalDate(date) || date < scope.trip.startDate || date > scope.trip.endDate) {
        throw new DecisionError(400, "请选择这趟旅行内的有效日期。");
      }
      await scope.addConsumption(request.body);
      return scope.consumption();
    });
  });
  const baseParams = tripParams(options.allowDemoIds);
  app.delete<{ Params: TripParams & { entryId: string } }>(consumptionPath + "/:entryId", {
    schema: { params: { ...baseParams, required: [...baseParams.required, "entryId"], properties: { ...baseParams.properties, entryId: workspaceId } } },
  }, async request => {
    const actor = await access(request);
    return store.withTrip(request.params.tripId, actor.id, true, async scope => {
      await scope.removeConsumption(request.params.entryId);
      return scope.consumption();
    });
  });
  app.put<{ Params: TripParams; Body: NotebookUpdate }>(workspacePath, {
    bodyLimit: 5 * 1024 * 1024,
    schema: { ...schema, body: notebookUpdateSchema },
  }, async request => {
    const actor = await access(request);
    return store.withTrip(request.params.tripId, actor.id, true, async scope => {
      requireEditor(scope.actor);
      const { version, notebook } = request.body;
      const current = await scope.read();
      if (current.version !== version) throw new DecisionError(409, "同行成员已更新旅行，请同步后重试。");
      validateNotebook(notebook, current);
      return { version: await scope.write(notebook, version) };
    });
  });
}

export function memoryWorkspaceStore(
  membersFor: (tripId: string) => WorkspaceMember[],
  tripFor: (tripId: string, actorId: string) => WorkspaceTrip | undefined,
  remove: (tripId: string, actorId: string) => boolean,
) {
  const records = new Map<string, { notebook: Notebook; version: number }>();
  const receipts = new Map<string, StoredReceipt[]>();
  const consumption = new Map<string, Map<string, ConsumptionEntry[]>>();
  const pending = new Map<string, Promise<unknown>>();
  const store: WorkspaceStore = {
    async withTrip(tripId, actorId, writing, use) {
      const run = async () => {
        const members = membersFor(tripId);
        const actor = members.find(member => member.id === actorId);
        const trip = tripFor(tripId, actorId);
        if (!actor || !trip) throw new DecisionError(404, "找不到这趟旅行。");
        const files = receipts.get(tripId) ?? [];
        receipts.set(tripId, files);
        return use({
          trip, actor, members,
          async read() {
            const current = records.get(tripId);
            return { actor, members, version: current?.version ?? 0, notebook: structuredClone(current?.notebook ?? null), receipts: files.filter(receipt => receipt.published).map(receiptSummary) };
          },
          async deleteTrip() {
            if (!remove(tripId, actorId)) throw new DecisionError(409, "旅行状态已变更，请刷新后重试。");
            records.delete(tripId);
            receipts.delete(tripId);
            consumption.delete(tripId);
          },
          async consumption() {
            const entries = [...(consumption.get(tripId)?.get(actorId) ?? [])].sort((a, b) => b.date.localeCompare(a.date));
            const all = [...consumption.entries()].flatMap(([id, actors]) => tripFor(id, actorId) ? actors.get(actorId) ?? [] : []);
            return { entries, current: sumConsumption(entries), all: sumConsumption(all) };
          },
          async addConsumption(entry) {
            const actors = consumption.get(tripId) ?? new Map<string, ConsumptionEntry[]>();
            const entries = actors.get(actorId) ?? [];
            if (entries.some(existing => existing.id === entry.id)) return;
            actors.set(actorId, [entry, ...entries]);
            consumption.set(tripId, actors);
          },
          async removeConsumption(id) {
            const actors = consumption.get(tripId);
            const entries = actors?.get(actorId);
            if (entries) actors?.set(actorId, entries.filter(entry => entry.id !== id));
          },
          async draftCount() { return files.filter(receipt => !receipt.published && receipt.ownerId === actorId).length; },
          async draftList() { return files.filter(receipt => !receipt.published && receipt.ownerId === actorId).map(receipt => ({ ...receipt, files: receipt.files.map(file => ({ ...file, data: "" })) })); },
          async findReceipt(id) { return files.find(receipt => receipt.id === id && (receipt.ownerId === actorId || receipt.published)); },
          async findDuplicate(fingerprint) { return files.find(receipt => receipt.published && receipt.fingerprint === fingerprint)?.id ?? null; },
          async saveReceipt(receipt) { files.push(receipt); },
          async discardDraft(id) {
            const index = files.findIndex(receipt => receipt.id === id && receipt.ownerId === actorId && !receipt.published);
            if (index >= 0) files.splice(index, 1);
          },
          async publishReceipt(id, fields, activityId) {
            const receipt = files.find(receipt => receipt.id === id && receipt.ownerId === actorId && !receipt.published);
            if (!receipt) throw new DecisionError(409, "凭证已保存。");
            Object.assign(receipt, { published: true, fields, activityId });
          },
          async write(notebook, version) {
            if ((records.get(tripId)?.version ?? 0) !== version) throw new DecisionError(409, "同行成员已更新旅行。");
            records.set(tripId, { notebook: structuredClone(notebook), version: version + 1 });
            return version + 1;
          },
        });
      };
      const previous = pending.get(tripId);
      if (!writing) {
        await previous?.catch(() => undefined);
        return run();
      }
      const current = (previous ?? Promise.resolve()).catch(() => undefined).then(run);
      pending.set(tripId, current);
      try { return await current; }
      finally { if (pending.get(tripId) === current) pending.delete(tripId); }
    },
  };
  return { store };
}
