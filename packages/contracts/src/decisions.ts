import type { Trip } from "./trips.ts";

export const decisionSlots = ["上午", "下午", "晚上", "交通", "住宿"] as const;
export type DecisionSlot = (typeof decisionSlots)[number];
export const decisionsPath = "/api/v1/trips/:tripId/decisions";

export type CandidateInput = {
  title: string;
  time: string;
  place: string;
  notes: string;
  url: string;
};

export type DecisionAuthor = { id: string; name: string };
export type Candidate = CandidateInput & { id: string; author: DecisionAuthor; createdAt: string };
type DiscussionFields = { text: string; candidateId: string | null };
export type DiscussionInput = DiscussionFields & ({ kind: "comment" } | { kind: "note" });
export type DiscussionEntry = DiscussionInput & { id: string; author: DecisionAuthor; createdAt: string };
export type DecisionOutcome = {
  kind: "finalized";
  candidateId: string;
  reason: string;
  author: DecisionAuthor;
  createdAt: string;
};
export type DecisionHistory = DecisionOutcome | {
  kind: "reopened";
  author: DecisionAuthor;
  createdAt: string;
};

export type NewDecision = {
  title: string;
  date: string;
  slot: DecisionSlot;
  sourceId: string | null;
  candidate: CandidateInput;
};

export type Decision = Omit<NewDecision, "candidate"> & {
  id: string;
  revision: number;
  candidates: Candidate[];
  discussion: DiscussionEntry[];
  outcome: DecisionOutcome | null;
  history: DecisionHistory[];
};

export type DecisionSummary = Omit<Decision, "candidates" | "discussion" | "history"> & {
  candidateCount: number;
  selected: CandidateInput | null;
};

export type DecisionList = { role: Trip["role"]; decisions: DecisionSummary[] };
export type DecisionAction =
  | { kind: "candidate"; candidate: CandidateInput }
  | DiscussionInput
  | { kind: "finalize"; candidateId: string; reason: string; revision: number }
  | { kind: "reopen"; revision: number };
