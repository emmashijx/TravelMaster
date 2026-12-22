import { test } from "node:test";
import assert from "node:assert/strict";
import { nearbyText, ticketDetails } from "../src/wallet-data.ts";

test("same-page tickets keep their own seat across stacked and side-by-side layouts", () => {
  for (const centers of [[{x:450,y:110},{x:450,y:360}], [{x:100,y:120},{x:400,y:120}]]) {
    const text = centers.flatMap(({x,y},index)=>[
      {x:x-50,y:y-32,size:24,text:"模拟剧院"},
      {x:x-50,y,size:12,text:"DATE START SEAT"},
      {x:x-50,y:y+32,size:12,text:"17 JAN 2027 19:00 B"+(12+index)},
    ]);
    for (let i=0;i<2;i++) {
      const info=ticketDetails(nearbyText(text, centers, i), {}, "test.pdf");
      assert.equal(info.title,"模拟剧院");
      assert.equal(info.seat,"B"+(12+i));
      assert.equal(info.date,"17 JAN 2027");
      assert.equal(info.time,"19:00");
    }
  }
});
test("image-only PDFs use booking details or the file name", () => {
  assert.equal(ticketDetails([],{},"展览.pdf").title,"展览");
  assert.equal(ticketDetails([],{title:"日落游船"},"unknown.pdf").title,"日落游船");
});
test("do not use column labels or a date as a title or seat", () => {
  const text = ["DATE START SEAT", "17 JAN 2027 19:00"].map(text => ({ x: 10, y: 10, size: 12, text }));
  const info = ticketDetails(text, { title: "日落游船" }, "receipt.pdf");
  assert.equal(info.title, "日落游船");
  assert.equal(info.seat, "");
});
