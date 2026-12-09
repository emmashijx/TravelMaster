import assert from "node:assert/strict";
import { test } from "node:test";
import { blankNotebook } from "../../../packages/contracts/src/trip-notebook.ts";
import type { Activity, Task } from "../../../packages/contracts/src/trip-notebook.ts";
import { agenda, mergeNotebook } from "../src/workspace-data.ts";

const trip = { name: "京都", startDate: "2027-03-20", endDate: "2027-03-22" };
const event = (id: string, day: number, time: string): Activity => ({
  id, day, time, title: id, slot: "上午", status: "free", desc: "", deadline: "", url: "",
});

test("agenda uses trip-local calendar days and includes ongoing and unscheduled activities", () => {
  const notebook = blankNotebook(trip);
  notebook.events = [
    event("结束", 0, "09:30"), { ...event("进行中", 0, "18:00"), endTime: "21:00" },
    event("稍后", 0, "22:00"), event("未排时间", 0, ""), event("明早", 1, "09:00"),
  ];
  notebook.tasks = [{ id: "due", title: "明天的待办", mode: "team", assigneeId: null, activityId: null, done: false, deadline: "2027-03-21", checkedBy: [] }];
  const view = agenda(notebook, "Asia/Tokyo", "owner", new Date("2027-03-20T10:30:00Z"));
  assert.deepEqual(view.today.map(item => item.title), ["进行中", "稍后", "未排时间"]);
  assert.deepEqual(view.next.map(item => item.title), ["明早", "明天的待办"]);
  assert.equal(agenda(notebook, "America/Los_Angeles", "owner", new Date("2027-03-20T00:30:00Z")).date, "2027-03-19");
});

test("merge preserves disjoint edits and merges only each person's checklist status", () => {
  const task: Task = { id: "task", title: "打包", mode: "individual", assigneeId: null, activityId: null, done: false, deadline: "", checkedBy: [] };
  const before = { ...blankNotebook(trip), tasks: [task], events: [event("A", 0, "10:00")] };
  const owner = { ...before, tasks: [{ ...task, checkedBy: ["owner"] }], events: [...before.events, event("B", 1, "11:00")] };
  const editor = { ...before, tasks: [{ ...task, checkedBy: ["editor"] }], events: [...before.events, event("C", 1, "13:00")] };
  const merged = mergeNotebook(before, owner, editor);
  assert.deepEqual(merged.events.map(item => item.id), ["A", "C", "B"]);
  assert.equal(merged.tasks[0].checkedBy.length, 2);
  assert.throws(() => mergeNotebook(before, { ...before, title: "同一字段 A" }, { ...before, title: "同一字段 B" }));
});
