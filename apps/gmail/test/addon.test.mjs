import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

function widget(type) {
  const state = { type, children: [], fields: {} };
  let proxy;
  proxy = new Proxy(state, {
    get(object, key) {
      if (key in object) return object[key];
      if (key === "build") return () => state;
      if (key.startsWith("add")) return (...values) => { state.children.push([key, ...values]); return proxy; };
      if (key.startsWith("set") || key === "updateCard") return (...values) => { state.fields[key] = values; return proxy; };
    },
  });
  return proxy;
}

test("Gmail add-on reads the selected message only after an action and previews prior to associating", () => {
  const properties = new Map();
  const requests = [];
  const access = [];
  const source = readFileSync(new URL("../Code.gs", import.meta.url), "utf8");
  const fixture = [
    { getContentType: () => "application/pdf", getName: () => "ticket.pdf", getSize: () => 8, getBytes: () => [1, 2, 3] },
    { getContentType: () => "image/png", getName: () => "other.png", getSize: () => 8, getBytes: () => [4, 5, 6] },
  ];
  const fields = { title: "Kyoto Hotel", order: "ABC123", date: "2027-03-20", endDate: "", time: "14:00",
    amount: "240", currency: "EUR", category: "住宿", payment: "unknown" };
  const draft = { id: "receipt-1", recognition: "recognized", files: [{ name: "ticket.pdf" }], suggestedActivityId: "hotel-1", fields };
  const responses = {
    exchange: { token: "mock-token" },
    trips: [{ id: "trip-1", name: "京都周末", startDate: "2027-03-20" }],
    "trips/trip-1/bookings": [{ id: "hotel-1", title: "Kyoto Hotel", date: "2027-03-20" }],
    "trips/trip-1/drafts": draft,
    "trips/trip-1/drafts/receipt-1/confirm": { id: "receipt-1", activityId: "hotel-1" },
  };
  const context = createContext({
    CardService: new Proxy({
      SelectionInputType: { DROPDOWN: "DROPDOWN", CHECK_BOX: "CHECK_BOX" },
    }, { get: (object, key) => object[key] ?? (() => widget(key)) }),
    PropertiesService: { getUserProperties: () => ({
      getProperty: key => properties.get(key),
      setProperty: (key, value) => { properties.set(key, value); },
    }) },
    GmailApp: {
      setCurrentMessageAccessToken: token => access.push(token),
      getMessageById: id => {
        assert.equal(id, "active-message");
        return {
          getSubject: () => "Kyoto Hotel", getPlainBody: () => "Private email body",
          getAttachments: () => fixture, getId: () => id,
        };
      },
    },
    UrlFetchApp: { fetch: (url, params) => {
      const route = url.split("/api/v1/gmail/")[1];
      const payload = params.payload && JSON.parse(params.payload);
      requests.push({ route, payload, authorization: params.headers.Authorization });
      assert.ok(route in responses, route);
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(responses[route]) };
    } },
    Utilities: { base64Encode: bytes => Buffer.from(bytes).toString("base64") },
  });
  runInContext(source, context);
  const event = (inputs, parameters = {}) => ({
    gmail: { messageId: "active-message", accessToken: "active-token" },
    commonEventObject: {
      parameters,
      formInputs: Object.fromEntries(Object.entries(inputs).map(([key, value]) => (
        [key, { stringInputs: { value: Array.isArray(value) ? value : [value] } }]
      ))),
    },
  });

  context.travelMasterMessage();
  assert.deepEqual(access, []);
  context.pairTravelMaster(event({ pairing: "a".repeat(24) }));
  context.travelMasterMessage();
  assert.deepEqual(access, []);
  context.startImport(event({}));
  const preview = context.previewImport(event({ trip: "trip-1", attachments: ["0"] }));
  assert.ok(JSON.stringify(preview).includes("预览识别结果"));
  assert.ok(JSON.stringify(preview).includes("ABC123"));
  assert.deepEqual(requests.at(-1).payload.files.map(file => file.name), ["ticket.pdf"]);
  assert.equal(requests.at(-1).authorization, "Bearer mock-token");
  assert.equal(requests.some(item => item.route.endsWith("/confirm")), false);

  context.confirmImport(event({ ...fields, booking: "hotel-1", amount: "239" }, { trip: "trip-1", receipt: "receipt-1" }));
  const request = requests.at(-1);
  assert.equal(request.route, "trips/trip-1/drafts/receipt-1/confirm");
  assert.equal(request.payload.activityId, "hotel-1");
  assert.equal(request.payload.fields.amount, "239");
  assert.equal(request.payload.recordExpense, false);
  assert.deepEqual(access, ["active-token", "active-token"]);

  const empty = context.previewCard("trip-1", { ...draft, suggestedActivityId: null }, []);
  assert.match(JSON.stringify(empty), /新建预约并保存凭证/);
  assert.doesNotMatch(JSON.stringify(empty), /确认关联/);
  context.confirmImport(event({ ...fields, bookingKind: "住宿" }, { trip: "trip-1", receipt: "receipt-1", mode: "create" }));
  assert.equal(requests.at(-1).payload.activityId, null);
  assert.equal(requests.at(-1).payload.newBooking, "住宿");

});
