import { registerWallet } from "./wallet.ts";
import Fastify from "fastify";
import type { FastifyRequest } from "fastify";
import { apiErrorSchema, createTripSchema, tripListSchema, tripPath, tripSchema } from "@travelmaster/contracts";
import { createDemoTripStore, demoUserHeader } from "@travelmaster/contracts/demo";
import type { CreateTripInput } from "@travelmaster/contracts";
import { DecisionError, registerDecisionRoutes, summarizeDecision } from "./decisions.ts";
import { memoryWorkspaceStore, registerWorkspaceRoutes } from "./workspace.ts";
import { registerReceiptRoutes } from "./receipts.ts";
import type { RecognizeReceipt } from "./receipt-recognition.ts";
import { memoryGmailCredentials, registerGmailReceiptRoutes } from "./gmail-receipts.ts";
import type { Decision } from "../../../packages/contracts/src/decisions.ts";

export function buildDemoApi(recognize?: RecognizeReceipt) {
  if (process.env.NODE_ENV === "production") throw new Error("模拟 API 仅供本地开发使用。");

  const app = Fastify({
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });
  const store = createDemoTripStore();

  app.addHook("onRequest", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
  });

  app.get(tripPath, {
    schema: { response: { 200: tripListSchema, 401: apiErrorSchema } },
  }, (request, reply) => {
    const result = store.list(request.headers[demoUserHeader]);
    return reply.code(result.status).send(result.body);
  });

  app.post<{ Body: CreateTripInput }>(tripPath, {
    attachValidation: true,
    schema: { body: createTripSchema, response: { 201: tripSchema, 400: apiErrorSchema, 401: apiErrorSchema } },
  }, (request, reply) => {
    const result = store.create(request.headers[demoUserHeader], request.validationError ? undefined : request.body);
    return reply.code(result.status).send(result.body);
  });

  const decisions = new Map<string, Decision[]>();
  async function access(request: FastifyRequest) {
    const id = request.headers[demoUserHeader];
    if (typeof id !== "string" || store.list(id).status !== 200) throw new DecisionError(401, "请先登录。");
    return { id, name: id };
  }
  const workspace = { ...memoryWorkspaceStore(store.members, (tripId, actorId) => {
    const result = store.list(actorId);
    return result.status === 200 ? result.body.find(trip => trip.id === tripId) : undefined;
  }, (tripId, actorId) => {
    if (!store.removeOwnedTrip(tripId, actorId)) return false;
    decisions.delete(tripId);
    return true;
  }), access, allowDemoIds: true };
  registerWorkspaceRoutes(app, workspace);
  registerReceiptRoutes(app, workspace, recognize);
  registerWallet(app, access);
  registerGmailReceiptRoutes(app, workspace, memoryGmailCredentials(id => {
    const result = store.list(id);
    return result.status === 200 ? result.body.filter(trip => trip.role !== "viewer") : [];
  }), recognize);

  registerDecisionRoutes(app, {
    allowDemoIds: true,
    access,
    store: {
      async withTrip(tripId, actorId, _writing, use) {
        const trips = store.list(actorId);
        const trip = trips.status === 200 && trips.body.find(item => item.id === tripId);
        if (!trip) throw new DecisionError(404, "找不到这趟旅行。");
        const items = decisions.get(tripId) ?? [];
        return use({
          ...trip,
          async list() { return items.map(summarizeDecision); },
          async get(id) { return structuredClone(items.find(item => item.id === id)); },
          async findSource(id) { return structuredClone(items.find(item => item.sourceId === id)); },
          async count() { return items.length; },
          async insert(decision) { decisions.set(tripId, [...items, decision]); },
          async update(decision) { decisions.set(tripId, items.map(item => item.id === decision.id ? decision : item)); },
        });
      },
    },
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof Error && "statusCode" in error && error.statusCode === 400) {
      return reply.code(400).send({ code: "INVALID_INPUT", message: "请求正文格式错误。" });
    }
    return reply.send(error);
  });

  return app;
}
