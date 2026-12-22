import { createHash, randomUUID } from "node:crypto";
import { unzipSync, zipSync } from "fflate";
import type { FastifyInstance } from "fastify";
import { validTicket, walletBatchSize, walletPath } from "../../../packages/contracts/src/wallet.ts";
import type { WalletTicket } from "../../../packages/contracts/src/wallet.ts";
import type { WorkspaceAccess } from "./workspace.ts";

type Issued = { bytes: Buffer; serial: string };
type Entry = Issued & { actor: string; id: string; expires: number };
type Failure = { status: number; message: string };
type Issue = (ticket: WalletTicket) => Promise<Issued | Failure>;
const ttl = 20 * 60_000;

export function freePayload(t: WalletTicket) {
  const fields = (...pairs: [string, string][]) =>
    pairs.filter(([, value]) => value.trim()).map(([label, value]) => ({ label, value: value.trim() }));
  return {
    logoText: "TravelMaster", description: t.title, barcodeValue: t.code, barcodeFormat: t.format,
    colorPreset: t.color, headerFields: fields(["座位", t.seat]),
    primaryFields: fields(["个人凭证", t.title]),
    secondaryFields: fields(["日期", t.date], ["时间", t.time], ["持票人", t.holder]),
    backFields: fields(["地点", t.place], ["使用说明", "个人副本，请保留原票并遵循出票方的验票要求。"]),
  };
}

export function readPass(bytes: Buffer, ticket: WalletTicket): Issued {
  if (bytes.length > 128 * 1024) throw Error("Oversize pass");
  const files = unzipSync(bytes, { filter: file =>
    ["pass.json", "signature", "manifest.json"].includes(file.name) && file.originalSize < 64 * 1024 });
  const pass = JSON.parse(new TextDecoder().decode(files["pass.json"]));
  const barcode = pass.barcodes?.[0];
  if (!files.signature?.length || !files["manifest.json"]?.length || !pass.generic ||
      !pass.passTypeIdentifier || typeof pass.serialNumber !== "string" || !pass.serialNumber ||
      barcode?.format !== "PKBarcodeFormat" + ticket.format || barcode.message !== ticket.code ||
      (pass.barcode && (pass.barcode.message !== ticket.code || pass.barcode.format !== barcode.format))) {
    throw Error("Invalid pass");
  }
  return { bytes, serial: pass.passTypeIdentifier + "/" + pass.serialNumber };
}

export const issueWalletPass: Issue = async ticket => {
  const key = process.env.WALLETWALLET_API_KEY;
  if (!key) return { status: 503, message: "尚未配置 WalletWallet 密钥，可先预览或使用原票。" };
  const response = await fetch("https://api.walletwallet.dev/api/passes", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(25_000),
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify(freePayload(ticket)),
  });
  if (response.status === 429) return { status: 429, message: "WalletWallet 请求过快或本月免费额度已用完。" };
  if (!response.ok) return { status: 502, message: "WalletWallet 拒绝了制票请求，请核对票面或联系管理员。" };
  const data = await response.json() as { applePass?: string };
  if (!data.applePass || data.applePass.length > 180_000) throw Error("Invalid response");
  return readPass(Buffer.from(data.applePass, "base64"), ticket);
};

// Cache only signed files, scoped to the authenticated account. Concurrent requests
// for the same ticket share a single quota-consuming operation.
export function registerWallet(app: FastifyInstance, access: WorkspaceAccess, issue: Issue = issueWalletPass) {
  const cache = new Map<string, Entry>();
  const pending = new Map<string, ReturnType<Issue>>();
  const attempts = new Map<string, number[]>();
  function prune() {
    const now = Date.now();
    for (const [key, value] of cache) if (value.expires <= now) cache.delete(key);
    for (const [actor, times] of attempts) {
      while (times.length && times[0] < now - 60_000) times.shift();
      if (!times.length) attempts.delete(actor);
    }
  }
  const timer = setInterval(prune, 60_000).unref();
  app.addHook("onClose", async () => { clearInterval(timer); cache.clear(); });

  app.post(walletPath + "/passes", { bodyLimit: 8192 }, async (request, reply) => {
    const { id: actor } = await access(request);
    reply.header("Cache-Control", "private, no-store");
    const ticket = request.body;
    if (!validTicket(ticket)) return reply.code(400).send({ message: "请检查票名、票码或票面字段。" });
    const key = createHash("sha256").update(JSON.stringify([actor, freePayload(ticket)])).digest("hex");
    prune();
    const hit = cache.get(key);
    if (hit) return { id: hit.id };
    let work = pending.get(key);
    if (!work) {
      const times = attempts.get(actor) ?? [];
      if (times.length >= 40 || pending.size >= 4) return reply.code(429).send({ message: "制票较频繁，请稍后继续。" });
      times.push(Date.now());
      attempts.set(actor, times);
      work = issue(ticket);
      pending.set(key, work);
    }
    try {
      const result = await work;
      if ("status" in result) return reply.code(result.status).send({ message: result.message });
      const entry = cache.get(key) ?? { ...result, actor, id: randomUUID(), expires: Date.now() + ttl };
      if (cache.size >= 128 && !cache.has(key)) cache.delete(cache.keys().next().value!);
      cache.set(key, entry);
      return { id: entry.id };
    } catch {
      return reply.code(502).send({ message: "无法验证签发结果。请核对服务用量后再试，以免重复制票。" });
    } finally { pending.delete(key); }
  });

  app.get<{ Querystring: { ids?: string } }>(walletPath + "/files", async (request, reply) => {
    const { id: actor } = await access(request);
    prune();
    const ids = typeof request.query.ids === "string" ? request.query.ids.split(",") : [];
    if (!ids.length || ids.length > walletBatchSize || new Set(ids).size !== ids.length) {
      return reply.code(400).send({ message: "每包最多 10 张不同的票。" });
    }
    const entries = [...cache.values()].filter(entry => entry.actor === actor);
    const files: Record<string, Buffer> = {};
    const serials = new Set<string>();
    for (const [index, id] of ids.entries()) {
      const pass = entries.find(p => p.id === id);
      if (!pass) return reply.code(404).send({ message: "下载链接已失效，请重新生成。" });
      if (serials.has(pass.serial)) return reply.code(409).send({ message: "签发结果重复，请逐张核对。" });
      serials.add(pass.serial);
      files["ticket-" + (index + 1) + ".pkpass"] = pass.bytes;
    }
    const ext = ids.length === 1 ? "pkpass" : "pkpasses";
    return reply.type("application/vnd.apple." + ext).header("Cache-Control", "private, no-store")
      .header("X-Content-Type-Options", "nosniff").header("Content-Disposition", 'attachment; filename="TravelMaster.' + ext + '"')
      .send(ids.length === 1 ? files["ticket-1.pkpass"] : Buffer.from(zipSync(files, { level: 0 })));
  });
}
