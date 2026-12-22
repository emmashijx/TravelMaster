import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { unzipSync, zipSync, strToU8 } from "fflate";
import { buildDemoApi } from "../src/app.ts";
import { freePayload, registerWallet, readPass } from "../src/wallet.ts";
import { validTicket, walletPath } from "../../../packages/contracts/src/wallet.ts";
import type { WalletTicket } from "../../../packages/contracts/src/wallet.ts";

const ticket: WalletTicket = { title: "模拟美术馆", date: "2027-01-22", time: "10:00",
  seat: "A07", holder: "示例甲", place: "入口 A", color: "green", format: "QR", code: "  DEMO-VOID  " };
const passes = walletPath + "/passes";
const download = (ids: string[]) => walletPath + "/files?ids=" + ids.join(",");

test("Wallet only forwards the free field allowlist and leaves barcode text untouched", () => {
  assert(validTicket(ticket));
  const body = freePayload(ticket);
  assert.deepEqual(Object.keys(body).sort(), ["backFields", "barcodeFormat", "barcodeValue", "colorPreset",
    "description", "headerFields", "logoText", "primaryFields", "secondaryFields"]);
  assert.equal(body.barcodeValue, ticket.code);
  for (const overrides of [{code:""}, {code:"abc\x00"}, {code:"a".repeat(1025)}, {format:"QR2"},
    {title:" "}, {color:"#123456"}, {credentials:"test"}, {logoURL:"https://example.com/"}]) {
    assert.equal(validTicket({...ticket,...overrides}),false);
  }
  const barcode = { format: "PKBarcodeFormatQR", message: ticket.code };
  const blob = Buffer.from(zipSync({ "pass.json": strToU8(JSON.stringify({
    generic: {}, passTypeIdentifier: "test", serialNumber: "1", barcodes: [barcode],
  })), signature: strToU8("fixture"), "manifest.json": strToU8("{}") }));
  assert.equal(readPass(blob, ticket).serial, "test/1");
  assert.throws(() => readPass(blob, {...ticket,code: ticket.code.trim()}));
  assert.throws(() => readPass(blob, {...ticket,format: "Aztec"}));
});

test("Wallet checks login before issuing or serving a file", async t => {
  const app = buildDemoApi();
  t.after(() => app.close());
  assert.equal((await app.inject({ method:"POST",url:passes,payload:ticket })).statusCode,401);
  assert.equal((await app.inject(download(["missing"]))).statusCode,401);
});

test("separate account downloads, retry deduplication, exact files and ten-ticket boundary", async t => {
  const app = Fastify();
  t.after(() => app.close());
  let calls = 0;
  registerWallet(app, async req => ({id:String(req.headers.actor), name:"test"}),async draft=>{
    calls++;
    await new Promise(resolve => setTimeout(resolve, 5));
    if (draft.code === "limit") return {status:429,message:"限额"};
    return {bytes:Buffer.from(draft.code),serial:draft.code};
  });
  const send = (payload: object) => app.inject({method:"POST",url:passes,headers:{actor:"a"},payload});
  const get = (ids: string[], actor="a") => app.inject({method:"GET",url:download(ids),headers:{actor}});
  assert.equal((await send({...ticket,relevantDates:[]})).statusCode,400);
  const [a,b] = await Promise.all([send(ticket),send(ticket)]);
  const ids=[a.json().id];
  assert.equal(b.json().id,ids[0]);
  assert.equal((await send(ticket)).json().id,ids[0]);
  assert.equal(calls,1);
  assert.equal((await get(ids,"b")).statusCode,404);
  const single=await get(ids);
  assert.equal(single.headers["content-type"],"application/vnd.apple.pkpass");
  assert.equal(single.body,ticket.code);
  for(let i=1;i<10;i++) ids.push((await send({...ticket,code:"mock-"+i})).json().id);
  const pack=await get(ids);
  assert.equal(pack.statusCode,200);
  assert.equal(pack.headers["content-type"],"application/vnd.apple.pkpasses");
  assert.match(String(pack.headers["cache-control"]),/no-store/);
  const archive=unzipSync(pack.rawPayload);
  assert.equal(Object.keys(archive).length,10);
  assert.equal(Buffer.from(archive["ticket-10.pkpass"]).toString(),"mock-9");
  assert.equal((await get([...ids,"extra"])).statusCode,400);
  assert.equal((await get([ids[0],ids[0]])).statusCode,400);
  assert.equal((await send({...ticket,code:"limit"})).statusCode,429);
});
