import type { ApiError, CreateTripInput, Trip } from "@travelmaster/contracts";
import { tripPath } from "@travelmaster/contracts";
import type { DemoAccount } from "@travelmaster/contracts/demo";
import { createDemoTripStore, demoUserHeader } from "@travelmaster/contracts/demo";
import { createDecisionClient } from "./decision-client.ts";
import type { DecisionClient } from "./decision-client.ts";

import { createWorkspaceClient } from "./workspace-client.ts";
import type { WorkspaceClient } from "./workspace-client.ts";

export interface TripClient {
  list(signal?: AbortSignal): Promise<Trip[]>;
  create(input: CreateTripInput): Promise<Trip>;
  deleteTrip?(tripId: string, confirmation: string): Promise<void>;
  decisions?: DecisionClient;
  workspace?: WorkspaceClient;
}

export function createHttpTripClient(demoAccount?: DemoAccount): TripClient {
  async function request<Result>(options?: RequestInit): Promise<Result> {
    const headers = new Headers(options?.headers);
    if (import.meta.env.DEV && demoAccount) headers.set(demoUserHeader, demoAccount);
    const apiPath = `${import.meta.env.BASE_URL.replace(/\/$/, "")}${tripPath}`;
    const response = await fetch(apiPath, { ...options, headers });
    const body = await response.json().catch(() => undefined);
    if (!response.ok || body === undefined) {
      const error = body as Partial<ApiError> | undefined;
      throw new Error(error?.message ?? `旅行服务暂不可用（HTTP ${response.status}）。`);
    }
    return body as Result;
  }

  return {
    decisions: createDecisionClient(import.meta.env.DEV ? demoAccount : undefined),
    workspace: createWorkspaceClient(import.meta.env.DEV ? demoAccount : undefined),
    list: signal => request<Trip[]>({ signal }),
    create: input => request<Trip>({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  };
}

const demoStore = import.meta.env.DEV ? createDemoTripStore() : undefined;

export function createTripClient(account: DemoAccount): TripClient {
  if (!demoStore) return createHttpTripClient();
  if (import.meta.env.MODE === "local-api") return createHttpTripClient(account);

  return {
    async deleteTrip(tripId, confirmation) {
      const result = demoStore.list(account);
      const trip = result.status === 200 && result.body.find(item => item.id === tripId);
      if (!trip || trip.name.trim() !== confirmation.trim() || !demoStore.removeOwnedTrip(tripId, account)) {
        throw new Error("旅行名称或权限已变更，请刷新后重试。");
      }
    },
    async list() {
      const result = demoStore.list(account);
      if (result.status !== 200) throw new Error(result.body.message);
      return result.body;
    },
    async create(input) {
      const result = demoStore.create(account, input);
      if (result.status !== 201) throw new Error(result.body.message);
      return result.body;
    },
  };
}
