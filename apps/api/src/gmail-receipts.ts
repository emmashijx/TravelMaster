import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { confirmReceiptSchema, dateAfter, gmailUploadSchema, workspaceId } from "../../../packages/contracts/src/trip-notebook.ts";
import { DecisionError } from "./decisions.ts";
import { createReceiptRecognizer } from "./receipt-recognition.ts";
import type { RecognizeReceipt } from "./receipt-recognition.ts";
import { confirmReceipt, makeDraft, uploadBodyLimit } from "./receipts.ts";
import type { ReceiptConfirmation } from "../../../packages/contracts/src/trip-notebook.ts";
import type { ReceiptFile } from "./receipt-types.ts";
import { requireEditor, tripParams } from "./workspace.ts";
import type { TripParams, WorkspaceOptions } from "./workspace.ts";

export type GmailTrip = { id: string; name: string; startDate: string };
export interface GmailCredentialStore {
  issue(actorId: string, codeHash: string): Promise<void>;
  exchange(codeHash: string, tokenHash: string): Promise<boolean>;
  find(tokenHash: string): Promise<string | undefined>;
  revoke(actorId: string): Promise<void>;
  trips(actorId: string): Promise<GmailTrip[]>;
}
const path = "/api/v1/gmail";
export const hashCredential = (key: string) => createHash("sha256").update(key).digest("hex");
const makeSecret = (length: number) => randomBytes(length).toString("base64url");

export function registerGmailReceiptRoutes(
  app: FastifyInstance, options: WorkspaceOptions, credentials: GmailCredentialStore, recognize: RecognizeReceipt = createReceiptRecognizer(),
) {
  async function gmailActor(request: FastifyRequest) {
    const token = request.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
    const actor = token && await credentials.find(hashCredential(token));
    if (!actor) throw new DecisionError(401, "Gmail 连接已失效，请在 Travel Master 重新配对。");
    return actor;
  }
  const { access, store } = options;
  app.post(path + "/pairings", async request => {
    const actor = await access(request);
    const code = makeSecret(18);
    await credentials.issue(actor.id, hashCredential(code));
    return { code };
  });
  app.delete(path + "/pairings", async request => {
    await credentials.revoke((await access(request)).id);
    return { ok: true };
  });
  app.post<{ Body: { code: string } }>(path + "/exchange", { schema: { body: {
    type: "object", required: ["code"], additionalProperties: false,
    properties: { code: { type: "string", pattern: "^[\\w-]{24}$" } },
  } } }, async request => {
    const token = makeSecret(32);
    if (!await credentials.exchange(hashCredential(request.body.code), hashCredential(token))) {
      throw new DecisionError(401, "配对码已用过或过期，请在 Travel Master 重新生成。");
    }
    return { token };
  });
  app.get(path + "/trips", async request => credentials.trips(await gmailActor(request)));
  const params = tripParams(options.allowDemoIds);
  const tripPath = path + "/trips/:tripId";
  app.get<{ Params: TripParams }>(tripPath + "/bookings", { schema: { params } }, async request =>
    store.withTrip(request.params.tripId, await gmailActor(request), false, async scope => {
      requireEditor(scope.actor);
      const notebook = (await scope.read()).notebook;
      return notebook ? notebook.events.filter(activity => activity.day < notebook.length).map(activity => ({
        id: activity.id, title: activity.title, date: dateAfter(notebook.start, activity.day), order: activity.order,
      })).sort((left, right) => left.date.localeCompare(right.date)) : [];
    }));
  app.post<{ Params: TripParams; Body: { files: ReceiptFile[]; messageId: string; text?: string } }>(tripPath + "/drafts", {
    bodyLimit: uploadBodyLimit, schema: { params, body: gmailUploadSchema },
  }, async request => makeDraft(options, request.params.tripId, await gmailActor(request), request.body, recognize, "gmail", request.body.messageId));
  app.post<{ Params: TripParams & { receiptId: string }; Body: ReceiptConfirmation }>(tripPath + "/drafts/:receiptId/confirm", {
    schema: { params: { ...params, required: ["tripId", "receiptId"], properties: { ...params.properties, receiptId: workspaceId } },
      body: confirmReceiptSchema },
  }, async request => store.withTrip(request.params.tripId, await gmailActor(request), true,
    scope => confirmReceipt(scope, request.params.receiptId, request.body)));
}

export function memoryGmailCredentials(trips: (actorId: string) => GmailTrip[]): GmailCredentialStore {
  const codes = new Map<string, { actorId: string; expires: number }>();
  const tokens = new Map<string, { actorId: string; expires: number }>();
  const remove = (entries: typeof codes, actorId: string) => {
    for (const [key, value] of entries) if (value.actorId === actorId || value.expires <= Date.now()) entries.delete(key);
  };
  return {
    async issue(actorId, hash) { remove(codes, actorId); codes.set(hash, { actorId, expires: Date.now() + 600_000 }); },
    async exchange(hash, token) {
      const item = codes.get(hash);
      codes.delete(hash);
      if (!item || item.expires <= Date.now()) return false;
      tokens.set(token, { actorId: item.actorId, expires: Date.now() + 90 * 86_400_000 });
      return true;
    },
    async find(hash) {
      const item = tokens.get(hash);
      return item && item.expires > Date.now() ? item.actorId : undefined;
    },
    async revoke(actorId) { remove(codes, actorId); remove(tokens, actorId); },
    async trips(actorId) { return trips(actorId); },
  };
}
