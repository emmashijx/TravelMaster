import { decisionsPath } from "../../../packages/contracts/src/decisions.ts";
import type { Decision, DecisionAction, DecisionList, NewDecision } from "../../../packages/contracts/src/decisions.ts";

export interface DecisionClient {
  list(tripId: string, signal?: AbortSignal): Promise<DecisionList>;
  detail(tripId: string, id: string, signal?: AbortSignal): Promise<Decision>;
  create(tripId: string, input: NewDecision): Promise<Decision>;
  update(tripId: string, id: string, action: DecisionAction): Promise<Decision>;
}

export class DecisionRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function createDecisionClient(demoAccount?: string): DecisionClient {
  async function request<T>(tripId: string, id?: string, input?: NewDecision | DecisionAction, signal?: AbortSignal) {
    const path = decisionsPath.replace(":tripId", encodeURIComponent(tripId)) +
      (id ? `/${encodeURIComponent(id)}` : "");
    const headers = new Headers();
    if (demoAccount) headers.set("x-travelmaster-demo-user", demoAccount);
    if (input) headers.set("Content-Type", "application/json");
    const response = await fetch(`.${path}`, {
      method: input ? "POST" : "GET", body: input ? JSON.stringify(input) : undefined,
      headers, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(7500)]) : AbortSignal.timeout(7500),
      cache: "no-store",
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) throw new DecisionRequestError(response.status, body?.message ?? "暂时无法读取共同决定。");
    return body as T;
  }
  return {
    list: (tripId, signal) => request<DecisionList>(tripId, undefined, undefined, signal),
    detail: (tripId, id, signal) => request<Decision>(tripId, id, undefined, signal),
    create: (tripId, input) => request<Decision>(tripId, undefined, input),
    update: (tripId, id, action) => request<Decision>(tripId, id, action),
  };
}
