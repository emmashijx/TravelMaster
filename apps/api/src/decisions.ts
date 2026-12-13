import type { FastifyInstance, FastifyRequest } from "fastify";
import { decisionsPath, decisionSlots } from "../../../packages/contracts/src/decisions.ts";
import type {
  CandidateInput, Decision, DecisionAction, DecisionAuthor, DecisionList, DecisionSummary, NewDecision,
} from "../../../packages/contracts/src/decisions.ts";
import type { Trip } from "../../../packages/contracts/src/trips.ts";

type TripScope = Pick<Trip, "role" | "startDate" | "endDate">;
export type DecisionScope = TripScope & {
  list(): Promise<DecisionSummary[]>;
  get(id: string): Promise<Decision | undefined>;
  findSource(sourceId: string): Promise<Decision | undefined>;
  count(): Promise<number>;
  insert(decision: Decision): Promise<void>;
  update(decision: Decision): Promise<void>;
};

export interface DecisionStore {
  withTrip<T>(tripId: string, actorId: string, writing: boolean, use: (scope: DecisionScope) => Promise<T>): Promise<T>;
}

export class DecisionError extends Error {
  readonly statusCode: 400 | 401 | 403 | 404 | 409;

  constructor(statusCode: DecisionError["statusCode"], message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

const errors = { 400: "INVALID_INPUT", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT" } as const;
const uuid = { type: "string", pattern: "^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$" };
const text = (maxLength: number, required = false) => ({
  type: "string", maxLength, ...(required ? { pattern: "\\S" } : {}),
});
const object = (properties: Record<string, unknown>) => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
});
const field = (value: string) => ({ type: "string", const: value });
const optional = (value: unknown) => ({ anyOf: [value, { type: "null" }] });
const revision = { type: "integer", minimum: 1 };
const candidateSchema = object({
  title: text(100, true), time: { type: "string", pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$|^$" },
  place: text(200), notes: text(2000), url: text(1024),
});
const newDecisionSchema = object({
  title: text(100, true), date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
  slot: { type: "string", enum: decisionSlots }, sourceId: optional({ type: "string", pattern: "^[\\w-]{1,100}$" }),
  candidate: candidateSchema,
});
const mutationSchema = { oneOf: [
  object({ kind: field("candidate"), candidate: candidateSchema }),
  object({ kind: { type: "string", enum: ["comment", "note"] }, text: text(2000, true), candidateId: optional(uuid) }),
  object({ kind: field("finalize"), candidateId: uuid, reason: text(800, true), revision }),
  object({ kind: field("reopen"), revision }),
] };

function tidyCandidate(input: CandidateInput): CandidateInput {
  const { title, time, place, notes, url } = input;
  const cleanedUrl = url.trim();
  if (cleanedUrl) {
    let protocol = "";
    try { protocol = new URL(cleanedUrl).protocol; } catch { /* validation below */ }
    if (protocol !== "https:" && protocol !== "http:") throw new DecisionError(400, "链接须使用 HTTP 或 HTTPS。");
  }
  return { title: title.trim(), time, place: place.trim(), notes: notes.trim(), url: cleanedUrl };
}

export function summarizeDecision(decision: Decision): DecisionSummary {
  const { candidates, discussion: _discussion, history: _history, ...summary } = decision;
  const selected = candidates.find(candidate => candidate.id === summary.outcome?.candidateId);
  return { ...summary, candidateCount: candidates.length, selected: selected ?? null };
}

function changeDecision(decision: Decision, action: DecisionAction, actor: DecisionAuthor, role: Trip["role"]) {
  const createdAt = new Date().toISOString();
  if (action.kind === "comment" || action.kind === "note") {
    if (action.candidateId && !decision.candidates.some(candidate => candidate.id === action.candidateId)) {
      throw new DecisionError(404, "找不到这个候选。");
    }
    if (decision.discussion.length >= 150) throw new DecisionError(409, "这项行程的评论和备注已达上限。");
    decision.discussion.push({ ...action, text: action.text.trim(), id: crypto.randomUUID(), author: actor, createdAt });
  } else if (action.kind === "candidate") {
    if (decision.outcome) throw new DecisionError(409, "方案已选定，请联系组织者重新讨论后添加候选。");
    if (decision.candidates.length >= 30) throw new DecisionError(409, "这项行程的候选已达上限。");
    decision.candidates.push({ ...tidyCandidate(action.candidate), id: crypto.randomUUID(), author: actor, createdAt });
  } else {
    if (role !== "owner") throw new DecisionError(403, "只有旅行组织者可以定案或重新讨论。");
    if (decision.revision !== action.revision) throw new DecisionError(409, "同行成员已更新这项行程，请核对后重试。");
    if (decision.history.length >= 100) throw new DecisionError(409, "这项行程的定案记录已达上限。");
    if (action.kind === "finalize") {
      if (decision.outcome) throw new DecisionError(409, "这项行程已经选定。");
      if (!decision.candidates.some(candidate => candidate.id === action.candidateId)) {
        throw new DecisionError(404, "找不到这个候选。");
      }
      decision.outcome = { kind: "finalized", candidateId: action.candidateId, reason: action.reason.trim(), author: actor, createdAt };
      decision.history.push(decision.outcome);
    } else {
      if (!decision.outcome) throw new DecisionError(409, "这项行程已处于待决定状态。");
      decision.outcome = null;
      decision.history.push({ kind: "reopened", author: actor, createdAt });
    }
  }
  decision.revision += 1;
}

export function registerDecisionRoutes(app: FastifyInstance, options: {
  access: (request: FastifyRequest) => Promise<DecisionAuthor>;
  store: DecisionStore;
  allowDemoIds?: boolean;
}) {
  const { access, store } = options;
  const tripId = options.allowDemoIds ? { type: "string", pattern: "^[\\w-]{1,100}$" } : uuid;
  type TripParams = { tripId: string };
  type DetailParams = TripParams & { decisionId: string };
  const params = object({ tripId });
  const detailParams = object({ tripId, decisionId: uuid });
  const detailPath = `${decisionsPath}/:decisionId`;
  async function actorFor(request: FastifyRequest): Promise<DecisionAuthor> {
    const { id, name } = await access(request);
    return { id, name };
  }

  // Keep the existing production error handler in charge of session errors.
  const handleDecisionError = async <T>(run: () => Promise<T>, reply: { code: (status: number) => { send: (value: unknown) => unknown } }) => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof DecisionError) return reply.code(error.statusCode).send({
        code: errors[error.statusCode], message: error.message,
      });
      throw error;
    }
  };

  app.get<{ Params: TripParams }>(decisionsPath, { schema: { params } }, async (request, reply) => {
    const actor = await actorFor(request);
    return handleDecisionError(() => store.withTrip(request.params.tripId, actor.id, false, async (scope): Promise<DecisionList> =>
      ({ role: scope.role, decisions: await scope.list() })), reply);
  });

  app.get<{ Params: DetailParams }>(detailPath, { schema: { params: detailParams } }, async (request, reply) => {
    const actor = await actorFor(request);
    return handleDecisionError(() => store.withTrip(request.params.tripId, actor.id, false, async scope => {
      const decision = await scope.get(request.params.decisionId);
      if (!decision) throw new DecisionError(404, "找不到这项行程。");
      return decision;
    }), reply);
  });

  app.post<{ Params: TripParams; Body: NewDecision }>(decisionsPath, { schema: { params, body: newDecisionSchema } }, async (request, reply) => {
    const actor = await actorFor(request);
    return handleDecisionError(() => store.withTrip(request.params.tripId, actor.id, true, async scope => {
      const { title, date, slot, sourceId, candidate } = request.body;
      const dateMs = Date.parse(date);
      if (!Number.isFinite(dateMs) || new Date(dateMs).toISOString().slice(0, 10) !== date ||
          date < scope.startDate || date > scope.endDate) {
        throw new DecisionError(400, "日期须在这趟旅行的起止日期内。");
      }
      if (sourceId) {
        const existing = await scope.findSource(sourceId);
        if (existing) return existing;
      }
      if (await scope.count() >= 100) throw new DecisionError(409, "这趟旅行的共同决定已达上限。");
      const createdAt = new Date().toISOString();
      const decision: Decision = {
        id: crypto.randomUUID(), title: title.trim(), date, slot, sourceId, revision: 1,
        candidates: [{ ...tidyCandidate(candidate), id: crypto.randomUUID(), author: actor, createdAt }],
        discussion: [], outcome: null, history: [],
      };
      await scope.insert(decision);
      return decision;
    }), reply);
  });

  app.post<{ Params: DetailParams; Body: DecisionAction }>(detailPath, { schema: { params: detailParams, body: mutationSchema } }, async (request, reply) => {
    const actor = await actorFor(request);
    return handleDecisionError(() => store.withTrip(request.params.tripId, actor.id, true, async scope => {
      const decision = await scope.get(request.params.decisionId);
      if (!decision) throw new DecisionError(404, "找不到这项行程。");
      changeDecision(decision, request.body, actor, scope.role);
      await scope.update(decision);
      return decision;
    }), reply);
  });
}
