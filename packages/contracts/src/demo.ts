import { Value } from "@sinclair/typebox/value";
import { createTripSchema, unauthenticated, validateTripDatesAndZone } from "./trips.ts";
import type { ApiError, CreateTripInput, Trip } from "./trips.ts";

export const demoUserHeader = "x-travelmaster-demo-user";
export const demoAccounts = [
  { id: "owner", label: "所有者" },
  { id: "editor", label: "同行编辑者" },
  { id: "viewer", label: "仅查看成员" },
  { id: "outsider", label: "非成员" },
  { id: "anonymous", label: "未登录" },
] as const;

export type DemoAccount = (typeof demoAccounts)[number]["id"];
type DemoUser = Exclude<DemoAccount, "anonymous">;

export const exampleTripInput: CreateTripInput = {
  name: "京都周末",
  destination: "京都",
  startDate: "2027-03-20",
  endDate: "2027-03-22",
  timeZone: "Asia/Tokyo",
};

export const exampleTrip: Trip = { ...exampleTripInput, id: "demo-kyoto", role: "owner" };

function isDemoUser(value: unknown): value is DemoUser {
  return value !== "anonymous" && demoAccounts.some(account => account.id === value);
}

export function createDemoTripStore() {
  const { role, ...seedTrip } = exampleTrip;
  const trips: Array<{ trip: Omit<Trip, "role">; members: Partial<Record<DemoUser, Trip["role"]>> }> = [
    { trip: seedTrip, members: { owner: role, editor: "editor", viewer: "viewer" } },
  ];

  return {
    members(tripId: string) {
      const trip = trips.find(entry => entry.trip.id === tripId);
      return trip ? demoAccounts.flatMap(account => {
        const role = isDemoUser(account.id) && trip.members[account.id];
        return role ? [{ id: account.id, name: account.label, role }] : [];
      }) : [];
    },
    list(account: unknown): { status: 200; body: Trip[] } | { status: 401; body: ApiError } {
      if (!isDemoUser(account)) return { status: 401, body: unauthenticated };
      const visibleTrips = trips.flatMap(({ trip, members }) => {
        const memberRole = members[account];
        return memberRole ? [{ ...trip, role: memberRole }] : [];
      });
      return { status: 200, body: visibleTrips };
    },

    removeOwnedTrip(tripId: string, account: unknown) {
      if (!isDemoUser(account)) return false;
      const index = trips.findIndex(entry => entry.trip.id === tripId && entry.members[account] === "owner");
      if (index === -1) return false;
      trips.splice(index, 1);
      return true;
    },

    create(account: unknown, input: unknown):
      | { status: 201; body: Trip }
      | { status: 400 | 401; body: ApiError } {
      if (!isDemoUser(account)) return { status: 401, body: unauthenticated };

      if (!Value.Check(createTripSchema, input)) {
        return { status: 400, body: { code: "INVALID_INPUT", message: "请检查必填字段和格式。" } };
      }
      const message = validateTripDatesAndZone(input);
      if (message) return { status: 400, body: { code: "INVALID_INPUT", message } };

      const trip = {
        ...input,
        name: input.name.trim(),
        destination: input.destination.trim(),
        id: crypto.randomUUID(),
      };
      trips.unshift({ trip, members: { [account]: "owner" } });
      return { status: 201, body: { ...trip, role: "owner" } };
    },
  };
}
