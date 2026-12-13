import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { registerPostgresNotebook } from "../src/workspace-postgres.ts";
import { buildDemoApi } from "../src/app.ts";
import { createReceiptRecognizer, recognizePlainText } from "../src/receipt-recognition.ts";
import { blankNotebook, emptyReceiptFields } from "../../../packages/contracts/src/trip-notebook.ts";
import type { ConsumptionSummary, Notebook, ReceiptDraft, Workspace } from "../../../packages/contracts/src/trip-notebook.ts";

const trip = { name: "京都周末", startDate: "2027-03-20", endDate: "2027-03-22" };
const path = "/api/v1/trips/demo-kyoto/workspace";
const gmail = "/api/v1/gmail";
const headers = (account: string) => ({ "x-travelmaster-demo-user": account });
const file = {
  name: "ticket.pdf", mime: "application/pdf",
  data: Buffer.from("%PDF-1.7\n% TravelMaster receipt test fixture\n").toString("base64"),
};
const photo = {
  name: "receipt.png", mime: "image/png",
  data: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2]).toString("base64"),
};
const booking = {
  id: "hotel-1", title: "Kyoto Hotel", day: 0, time: "15:00", slot: "住宿" as const,
  desc: "", status: "booked" as const, deadline: "", url: "",
};
function seedNotebook(): Notebook {
  return { ...blankNotebook(trip), events: [booking] };
}

test("shared tasks and itinerary enforce membership, revisions, and each person's checkmark", async t => {
  const app = buildDemoApi();
  t.after(() => app.close());
  const notebook = seedNotebook();
  notebook.tasks = [
    { id: "team", title: "买门票", assigneeId: "editor", activityId: booking.id, mode: "team", done: false, deadline: "2027-03-21", checkedBy: [] },
    { id: "individual", title: "检查护照", assigneeId: null, activityId: null, mode: "individual", done: false, deadline: "", checkedBy: [] },
  ];
  const save = (account: string, version: number) => app.inject({ url: path, method: "PUT", headers: headers(account), payload: { version, notebook } });
  assert.equal((await save("owner", 0)).statusCode, 200);
  const other = (await app.inject({ url: path, headers: headers("editor") })).json<Workspace>();
  assert.equal(other.notebook?.tasks[0].assigneeId, "editor");
  assert.equal(other.members.length, 3);
  assert.equal((await save("viewer", 1)).statusCode, 403);
  assert.equal((await app.inject({ url: path, headers: headers("outsider") })).statusCode, 404);
  assert.equal((await app.inject({ url: path })).statusCode, 401);
  notebook.tasks[1].checkedBy = ["owner"];
  assert.equal((await save("editor", 1)).statusCode, 403);
  notebook.tasks[1].checkedBy = ["editor"];
  assert.equal((await save("editor", 1)).statusCode, 200);
  assert.equal((await save("owner", 1)).statusCode, 409);
  const reader = (await app.inject({ url: path, headers: headers("viewer") })).json<Workspace>();
  assert.deepEqual(reader.notebook?.tasks[1].checkedBy, ["editor"]);
});

test("PDF and image drafts are private, link after review, and record payment once", async t => {
  let recognizedPhoto = false;
  const app = buildDemoApi(async input => {
    if (input.files[0]?.mime === "image/png") {
      recognizedPhoto = true;
      return { ...emptyReceiptFields, title: "午餐", date: "2027-03-21", currency: "JPY", amount: "1500", category: "餐饮", payment: "paid" };
    }
    return recognizePlainText(input.text);
  });
  t.after(() => app.close());
  const get = (account = "owner") => app.inject({ url: path, headers: headers(account) });
  const post = (suffix: string, payload: unknown, account = "owner") => app.inject({ url: path + suffix, method: "POST", payload: payload as object, headers: headers(account) });
  assert.equal((await app.inject({ url: path, method: "PUT", headers: headers("owner"), payload: { version: 0, notebook: seedNotebook() } })).statusCode, 200);
  const upload = await post("/receipts/drafts", { files: [file], text: "Kyoto Hotel\nBooking reference KY1234\n2027-03-20\nEUR 240\nPay at the property" });
  assert.equal(upload.statusCode, 200);
  const draft = upload.json<ReceiptDraft>();
  assert.equal(draft.fields.amount, "240");
  assert.equal(draft.fields.payment, "due");
  assert.equal(draft.suggestedActivityId, "hotel-1");
  const open = (receiptId: string, account: string) =>
    app.inject({ url: path + "/receipts/" + receiptId + "/files/0", headers: headers(account) });
  assert.equal((await open(draft.id, "editor")).statusCode, 404);
  assert.equal((await open(draft.id, "owner")).rawPayload.toString("base64"), file.data);
  assert.deepEqual((await get("editor")).json<Workspace>().receipts, []);
  const confirm = "/receipts/drafts/" + draft.id + "/confirm";
  assert.equal((await post(confirm, { fields: draft.fields, activityId: booking.id, recordExpense: true })).statusCode, 400);
  assert.equal((await post(confirm, { fields: draft.fields, activityId: booking.id, recordExpense: false })).statusCode, 200);
  const associated = (await get("editor")).json<Workspace>();
  assert.equal(associated.notebook?.events[0].price, "240");
  assert.deepEqual(associated.notebook?.expenses, []);
  assert.equal(associated.receipts[0].activityId, booking.id);
  assert.equal((await open(draft.id, "viewer")).statusCode, 200);
  assert.equal((await open(draft.id, "outsider")).statusCode, 404);
  const payment = { fields: { ...draft.fields, payment: "paid" }, activityId: booking.id, recordExpense: true };
  assert.equal((await post("/receipts/" + draft.id + "/expense", payment, "editor")).statusCode, 200);
  assert.equal((await post("/receipts/" + draft.id + "/expense", payment, "editor")).statusCode, 200);
  assert.equal((await get()).json<Workspace>().notebook?.expenses.length, 1);
  const duplicate = (await post("/receipts/drafts", { files: [file] })).json<ReceiptDraft>();
  assert.equal(duplicate.duplicateId, draft.id);
  assert.equal((await post("/receipts/drafts/" + duplicate.id + "/confirm", { ...payment, recordExpense: false })).statusCode, 409);
  const lunch = (await post("/receipts/drafts", { files: [photo] })).json<ReceiptDraft>();
  assert.equal(recognizedPhoto, true);
  assert.equal(lunch.fields.category, "餐饮");
  assert.equal((await post("/receipts/drafts/" + lunch.id + "/confirm", { fields: lunch.fields, activityId: null, recordExpense: true })).statusCode, 200);
  const final = (await get()).json<Workspace>();
  assert.equal(final.notebook?.expenses.length, 2);
  assert.equal(final.notebook?.expenses.find(expense => expense.receiptId === lunch.id)?.payerId, "owner");
});

test("Gmail pairing is one-use, shares only confirmed fields and selected attachments, and can be revoked", async t => {
  const app = buildDemoApi(input => Promise.resolve(recognizePlainText(input.text)));
  t.after(() => app.close());
  await app.inject({ url: path, method: "PUT", headers: headers("owner"), payload: { version: 0, notebook: seedNotebook() } });
  const pair = await app.inject({ url: gmail + "/pairings", method: "POST", headers: headers("editor") });
  assert.equal(pair.statusCode, 200);
  const exchange = () => app.inject({ url: gmail + "/exchange", method: "POST", payload: { code: pair.json().code } });
  const authorized = await exchange();
  assert.equal(authorized.statusCode, 200);
  assert.equal((await exchange()).statusCode, 401);
  const bearer = { authorization: "Bearer " + authorized.json().token };
  const list = await app.inject({ url: gmail + "/trips", headers: bearer });
  assert.equal(list.json()[0].id, "demo-kyoto");
  const gmailTrip = gmail + "/trips/demo-kyoto";
  const bookings = await app.inject({ url: gmailTrip + "/bookings", headers: bearer });
  assert.equal(bookings.json()[0].id, booking.id);
  const preview = await app.inject({ url: gmailTrip + "/drafts", method: "POST", headers: bearer,
    payload: { messageId: "gmail-fixture", files: [file], text: "Kyoto Hotel\n2027-03-20\nPrivate mail contents" } });
  assert.equal(preview.statusCode, 200);
  const draft = preview.json<ReceiptDraft>();
  assert.deepEqual(draft.files, [{ name: file.name, mime: file.mime }]);
  const confirm = await app.inject({ url: gmailTrip + "/drafts/" + draft.id + "/confirm", method: "POST", headers: bearer,
    payload: { activityId: booking.id, fields: draft.fields, recordExpense: false } });
  assert.equal(confirm.statusCode, 200);
  const workspace = (await app.inject({ url: path, headers: headers("owner") })).json<Workspace>();
  assert.equal(workspace.receipts[0].activityId, booking.id);
  assert.equal(JSON.stringify(workspace).includes("Private mail contents"), false);
  await app.inject({ url: gmail + "/pairings", method: "DELETE", headers: headers("editor") });
  assert.equal((await app.inject({ url: gmail + "/trips", headers: bearer })).statusCode, 401);
});

test("screenshot recognition sends image bytes and normalizes the structured result", async t => {
  const previous = process.env.TRAVELMASTER_RECEIPT_API_KEY;
  process.env.TRAVELMASTER_RECEIPT_API_KEY = "local-test-token";
  t.after(() => {
    if (previous === undefined) delete process.env.TRAVELMASTER_RECEIPT_API_KEY;
    else process.env.TRAVELMASTER_RECEIPT_API_KEY = previous;
  });
  t.mock.method(globalThis, "fetch", async (_url: URL | string, request: RequestInit) => {
    const body = JSON.parse(String(request.body));
    assert.equal(body.store, false);
    assert.equal(body.input[0].content[1].image_url, "data:image/png;base64," + photo.data);
    assert.equal(body.text.format.name, "travel_receipt");
    const structured = { ...emptyReceiptFields, title: " Café ", date: "2027-03-21", category: "餐饮", amount: "15.50", currency: "EUR", payment: "paid" };
    return Response.json({ output: [{ content: [{ type: "output_text", text: JSON.stringify(structured) }] }] });
  });
  const result = await createReceiptRecognizer()({ files: [photo], text: "" });
  assert.equal(result.title, "Café");
  assert.equal(result.category, "餐饮");
  assert.equal(result.amount, "15.50");
  assert.equal(result.payment, "paid");
});

test("production notebook returns domain and bearer errors without swallowing parent session errors", async t => {
  const app = Fastify();
  t.after(() => app.close());
  const database = {
    transaction: (callback: (db: { execute(): Promise<{ rows: unknown[] }> }) => Promise<unknown>) =>
      callback({ execute: async () => ({ rows: [] }) }),
  } as unknown as NodePgDatabase;
  class SessionError extends Error {}
  app.setErrorHandler((error, _request, reply) => error instanceof SessionError
    ? reply.code(401).send({ message: "需要会话" })
    : reply.code(500).send({ message: "服务暂时不可用。" }));
  registerPostgresNotebook(app, database, async request => {
    if (!request.headers["x-test-user"]) throw new SessionError();
    return { id: "owner", name: "组织者" };
  });

  const missingGmail = await app.inject({ url: gmail + "/trips" });
  assert.equal(missingGmail.statusCode, 401);
  assert.match(missingGmail.json().message, /Gmail/);
  const url = "/api/v1/trips/00000000-0000-4000-8000-000000000001/workspace";
  const missingSession = await app.inject({ url });
  assert.equal(missingSession.statusCode, 401);
  assert.equal(missingSession.json().message, "需要会话");
  const missingTrip = await app.inject({ url, headers: { "x-test-user": "owner" } });
  assert.equal(missingTrip.statusCode, 404);
  assert.equal(missingTrip.json().code, "NOT_FOUND");
});

test("file preview can create a first booking and receipt in one confirmation, including retries", async t => {
  const app = buildDemoApi(input => Promise.resolve(recognizePlainText(input.text)));
  t.after(() => app.close());
  const get = async (account: string) => (await app.inject({ url: path, headers: headers(account) })).json<Workspace>();
  const draftResponse = await app.inject({
    method: "POST", url: path + "/receipts/drafts", headers: headers("owner"), payload: {
      files: [file], text: "Kyoto Hotel\nBooking reference KY2077\n2027-03-20\n2027-03-22\nEUR 240\nPay at the property",
    },
  });
  assert.equal(draftResponse.statusCode, 200);
  const draft = draftResponse.json<ReceiptDraft>();
  assert.equal(draft.suggestedActivityId, null);
  assert.equal((await get("owner")).notebook, null);
  assert.deepEqual((await get("editor")).receipts, []);

  const base = { fields: draft.fields, activityId: null, newBooking: "住宿", recordExpense: false };
  const confirm = (payload: typeof base) => app.inject({
    method: "POST", url: path + "/receipts/drafts/" + draft.id + "/confirm",
    headers: headers("owner"), payload,
  });
  assert.equal((await confirm({ ...base, fields: { ...draft.fields, date: "2027-03-19" } })).statusCode, 400);
  assert.equal((await confirm({ ...base, recordExpense: true })).statusCode, 400);
  assert.equal((await get("owner")).notebook, null);
  const responses = await Promise.all([confirm(base), confirm(base)]);
  assert.deepEqual(responses.map(response => response.statusCode), [200, 200]);
  assert.equal(responses[0].json().activityId, responses[1].json().activityId);
  const shared = await get("editor");
  assert.equal(shared.notebook?.events.length, 1);
  assert.deepEqual(shared.notebook?.events.map(event => ({
    title: event.title, slot: event.slot, order: event.order, endDate: event.endDate, price: event.price, status: event.status,
  })), [{ title: "Kyoto Hotel", slot: "住宿", order: "KY2077", endDate: "2027-03-22", price: "240", status: "booked" }]);
  assert.equal(shared.receipts[0].activityId, shared.notebook?.events[0].id);
  assert.deepEqual(shared.notebook?.expenses, []);

  const again = (await app.inject({
    method: "POST", url: path + "/receipts/drafts", headers: headers("owner"),
    payload: { files: [photo], text: "Kyoto Hotel\nBooking reference KY2077\n2027-03-20" },
  })).json<ReceiptDraft>();
  assert.equal(again.suggestedActivityId, shared.notebook?.events[0].id);
  const duplicateBooking = await app.inject({
    method: "POST", url: path + "/receipts/drafts/" + again.id + "/confirm",
    headers: headers("owner"), payload: { ...base, fields: again.fields },
  });
  assert.equal(duplicateBooking.statusCode, 409);
});

test("a paired Gmail account can confirm the first reservation from a message without an attachment", async t => {
  const app = buildDemoApi(input => Promise.resolve(recognizePlainText(input.text)));
  t.after(() => app.close());
  const pair = (await app.inject({ url: gmail + "/pairings", method: "POST", headers: headers("editor") })).json();
  const token = (await app.inject({ url: gmail + "/exchange", method: "POST", payload: { code: pair.code } })).json().token;
  const bearer = { authorization: "Bearer " + token };
  const gmailTrip = gmail + "/trips/demo-kyoto";
  const preview = (await app.inject({
    method: "POST", url: gmailTrip + "/drafts", headers: bearer,
    payload: { messageId: "new-rail-journey", files: [], text: "Kyoto Train\nBooking reference RAIL113\n2027-03-20\n08:30" },
  })).json<ReceiptDraft>();
  assert.equal(preview.suggestedActivityId, null);
  const result = await app.inject({
    method: "POST", url: gmailTrip + "/drafts/" + preview.id + "/confirm", headers: bearer,
    payload: { fields: preview.fields, activityId: null, newBooking: "交通", recordExpense: false },
  });
  assert.equal(result.statusCode, 200, result.body);
  const shared = (await app.inject({ url: path, headers: headers("owner") })).json<Workspace>();
  assert.equal(shared.notebook?.events[0].slot, "交通");
  assert.equal(shared.notebook?.events[0].time, "08:30");
  assert.equal(shared.receipts[0].source, "gmail");
  assert.equal(shared.receipts[0].activityId, shared.notebook?.events[0].id);
});

test("only the owner can delete a named trip and its shared workspace", async t => {
  const app = buildDemoApi(input => Promise.resolve(recognizePlainText(input.text)));
  t.after(() => app.close());
  const erase = (account: string, confirmation: string) => app.inject({
    method: "DELETE", url: path, headers: headers(account), payload: { confirmation },
  });
  const list = async (account: string) => (await app.inject({
    url: "/api/v1/trips", headers: headers(account),
  })).json();
  const independent = await app.inject({
    method: "POST", url: "/api/v1/trips", headers: headers("owner"),
    payload: { ...trip, name: "保留的旅行", destination: "京都", timeZone: "Asia/Tokyo" },
  });
  assert.equal(independent.statusCode, 201);
  const saved = await app.inject({
    method: "PUT", url: path, headers: headers("owner"),
    payload: { version: 0, notebook: seedNotebook() },
  });
  assert.equal(saved.statusCode, 200);
  const draft = (await app.inject({
    method: "POST", url: path + "/receipts/drafts", headers: headers("editor"),
    payload: { files: [file], text: "Kyoto Hotel\n2027-03-20" },
  })).json<ReceiptDraft>();
  assert.equal((await erase("anonymous", trip.name)).statusCode, 401);
  assert.equal((await erase("outsider", trip.name)).statusCode, 404);
  assert.equal((await erase("viewer", trip.name)).statusCode, 403);
  assert.equal((await erase("editor", trip.name)).statusCode, 403);
  assert.equal((await erase("owner", "其他旅行")).statusCode, 409);
  assert.equal((await list("editor")).length, 1);

  const deleted = await erase("owner", trip.name);
  assert.equal(deleted.statusCode, 200, deleted.body);
  assert.deepEqual((await list("owner")).map((value: { name: string }) => value.name), ["保留的旅行"]);
  assert.deepEqual(await list("editor"), []);
  assert.equal((await app.inject({ url: path, headers: headers("owner") })).statusCode, 404);
  assert.equal((await app.inject({
    url: path + "/receipts/" + draft.id + "/files/0", headers: headers("editor"),
  })).statusCode, 404);
  assert.equal((await erase("owner", trip.name)).statusCode, 404);
});

test("consumption is personal, retries are counted once, and deleting a trip updates the lifetime summary", async t => {
  const app = buildDemoApi();
  t.after(() => app.close());
  const url = path + "/consumption";
  const date = trip.startDate;
  const cola = { id: "cans", date, kind: "cola", quantity: 2, sizeMl: 330 };
  const add = (payload: object, account = "owner", endpoint = url) =>
    app.inject({ method: "POST", url: endpoint, headers: headers(account), payload });
  const read = (account: string, endpoint = url) => app.inject({ url: endpoint, headers: headers(account) });
  assert.equal((await read("outsider")).statusCode, 404);
  assert.equal((await app.inject({ url })).statusCode, 401);
  assert.equal((await add({ ...cola, actorId: "viewer" })).statusCode, 400);
  assert.equal((await add({ ...cola, date: "2027-03-19" })).statusCode, 400);
  assert.equal((await add({ ...cola, sizeMl: 0 })).statusCode, 400);
  assert.equal((await add(cola)).statusCode, 200);
  assert.equal((await add(cola)).statusCode, 200);
  const bottle = await add({ ...cola, id: "bottle", sizeMl: 500, quantity: 1 });
  assert.deepEqual(bottle.json<ConsumptionSummary>().current, { colaCount: 3, colaMl: 1160, iceCream: 0, fries: 0 });
  assert.equal((await add({ id: "scoops", date, kind: "iceCream", quantity: 2 }, "viewer")).statusCode, 200);
  assert.deepEqual((await read("viewer")).json<ConsumptionSummary>().entries.map(entry => entry.id), ["scoops"]);
  await app.inject({ method: "DELETE", url: url + "/scoops", headers: headers("owner") });
  assert.equal((await read("viewer")).json<ConsumptionSummary>().all.iceCream, 2);

  const second = await app.inject({ method: "POST", url: "/api/v1/trips", headers: headers("owner"),
    payload: { ...trip, name: "下一趟旅行", destination: "东京", timeZone: "Asia/Tokyo" } });
  assert.equal(second.statusCode, 201);
  const secondUrl = "/api/v1/trips/" + second.json().id + "/workspace/consumption";
  const fries = (await add({ id: "fries", date, kind: "fries", quantity: 3 }, "owner", secondUrl)).json<ConsumptionSummary>();
  assert.deepEqual(fries.current, { colaCount: 0, colaMl: 0, iceCream: 0, fries: 3 });
  assert.deepEqual(fries.all, { colaCount: 3, colaMl: 1160, iceCream: 0, fries: 3 });
  const undone = await app.inject({ method: "DELETE", url: url + "/bottle", headers: headers("owner") });
  assert.equal(undone.json<ConsumptionSummary>().all.colaMl, 660);
  assert.equal((await app.inject({ method: "DELETE", url: path, headers: headers("owner"), payload: { confirmation: trip.name } })).statusCode, 200);
  assert.deepEqual((await read("owner", secondUrl)).json<ConsumptionSummary>().all, fries.current);
});
