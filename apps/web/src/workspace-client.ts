import { walletPath } from "../../../packages/contracts/src/wallet.ts";
import type { WalletTicket } from "../../../packages/contracts/src/wallet.ts";
import { workspacePath } from "../../../packages/contracts/src/trip-notebook.ts";
import type {
  ConsumptionEntry, ConsumptionSummary, Notebook, Receipt, ReceiptConfirmation, ReceiptDraft, Workspace,
} from "../../../packages/contracts/src/trip-notebook.ts";

type ReceiptUpload = { text?: string; files: { name: string; mime: string; data: string }[] };

export class WorkspaceRequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function createWorkspaceClient(account?: string) {
  const path = (tripId: string, suffix = "") => "." + workspacePath.replace(":tripId", encodeURIComponent(tripId)) + suffix;
  async function request<Result>(url: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<Result> {
    const headers = new Headers();
    if (account) headers.set("x-travelmaster-demo-user", account);
    if (body !== undefined) headers.set("Content-Type", "application/json");
    const timeout = AbortSignal.timeout(35_000);
    const response = await fetch(url, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result === null) throw new WorkspaceRequestError(response.status, result?.message ?? "暂时无法连接旅行工作区。");
    return result as Result;
  }
  async function receiptFile(tripId: string, receiptId: string, index: number) {
    const response = await fetch(path(tripId, "/receipts/" + encodeURIComponent(receiptId) + "/files/" + index),
      { cache: "no-store", headers: account ? { "x-travelmaster-demo-user": account } : undefined });
    if (!response.ok) throw new WorkspaceRequestError(response.status, "凭证暂时无法打开。");
    return response.blob();
  }
  return {
    receiptFile,
    issuePass: (ticket: WalletTicket, signal?: AbortSignal) =>
      request<{ id: string }>("." + walletPath + "/passes", "POST", ticket, signal),
    async walletFile(ids: string[]) {
      const url = "." + walletPath + "/files?ids=" + ids.join(",");
      // Safari handles Wallet MIME types on a direct authenticated navigation.
      if (!account) return url;
      const response = await fetch(url, { headers: { "x-travelmaster-demo-user": account } });
      if (!response.ok) throw new Error("生成下载链接失败，请重新尝试。");
      return URL.createObjectURL(await response.blob());
    },
    get: (tripId: string, signal?: AbortSignal) => request<Workspace>(path(tripId), "GET", undefined, signal),
    deleteTrip: (tripId: string, confirmation: string) =>
      request<{ ok: true }>(path(tripId), "DELETE", { confirmation }),
    consumption: (tripId: string, signal?: AbortSignal) =>
      request<ConsumptionSummary>(path(tripId, "/consumption"), "GET", undefined, signal),
    addConsumption: (tripId: string, entry: ConsumptionEntry) =>
      request<ConsumptionSummary>(path(tripId, "/consumption"), "POST", entry),
    removeConsumption: (tripId: string, id: string) =>
      request<ConsumptionSummary>(path(tripId, "/consumption/" + encodeURIComponent(id)), "DELETE"),
    put: (tripId: string, version: number, notebook: Notebook) =>
      request<{ version: number }>(path(tripId), "PUT", { version, notebook }),
    drafts: (tripId: string) => request<ReceiptDraft[]>(path(tripId, "/receipts/drafts")),
    upload: (tripId: string, data: ReceiptUpload) =>
      request<ReceiptDraft>(path(tripId, "/receipts/drafts"), "POST", data),
    confirm: (tripId: string, draftId: string, data: ReceiptConfirmation) =>
      request<Receipt>(path(tripId, "/receipts/drafts/" + encodeURIComponent(draftId) + "/confirm"), "POST", data),
    recordExpense: (tripId: string, receiptId: string, data: ReceiptConfirmation) =>
      request(path(tripId, "/receipts/" + encodeURIComponent(receiptId) + "/expense"), "POST", data),
    discard: (tripId: string, draftId: string) =>
      request(path(tripId, "/receipts/drafts/" + encodeURIComponent(draftId)), "DELETE"),
    async download(tripId: string, receiptId: string, index: number, filename: string) {
      const url = URL.createObjectURL(await receiptFile(tripId, receiptId, index));
      const anchor = document.createElement("a");
      anchor.download = filename;
      anchor.href = url;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    pairGmail: () => request<{ code: string }>("./api/v1/gmail/pairings", "POST", {}),
    revokeGmail: () => request("./api/v1/gmail/pairings", "DELETE"),
  };
}

export type WorkspaceClient = ReturnType<typeof createWorkspaceClient>;
