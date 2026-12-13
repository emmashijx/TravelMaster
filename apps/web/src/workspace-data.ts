import { blankNotebook, dateAfter } from "../../../packages/contracts/src/trip-notebook.ts";
import type { Activity, Expense, Notebook, Task } from "../../../packages/contracts/src/trip-notebook.ts";
import type { Trip } from "../../../packages/contracts/src/trips.ts";

function stable(value: unknown): string {
  if (value === undefined) return "";
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return "{" + Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, field]) => JSON.stringify(key) + ":" + stable(field)).join(",") + "}";
  }
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  return JSON.stringify(value);
}

function mergeValue<T>(before: T, edited: T, shared: T): T {
  if (stable(before) === stable(edited)) return shared;
  if (stable(before) === stable(shared) || stable(edited) === stable(shared)) return edited;
  throw new Error("同行成员也修改了这条记录。请核对当前内容后重试。");
}

function mergeRecords<T extends { id: string }>(
  before: T[], edited: T[], shared: T[], mergeRecord = mergeValue<T | undefined>,
): T[] {
  const old = new Map(before.map(item => [item.id, item]));
  const next = new Map(edited.map(item => [item.id, item]));
  const current = new Map(shared.map(item => [item.id, item]));
  return Array.from(new Set([...current.keys(), ...next.keys(), ...old.keys()])).flatMap(id => {
    const item = mergeRecord(old.get(id), next.get(id), current.get(id));
    return item ? [item] : [];
  });
}

function mergeTask(before?: Task, edited?: Task, shared?: Task): Task | undefined {
  if (!before || !edited || !shared) return mergeValue(before, edited, shared);
  const beforeIds = new Set(before.checkedBy), editedIds = new Set(edited.checkedBy), sharedIds = new Set(shared.checkedBy);
  const checkedBy = [...new Set([...beforeIds, ...editedIds, ...sharedIds])].filter(id =>
    mergeValue(beforeIds.has(id), editedIds.has(id), sharedIds.has(id)));
  return { ...mergeValue({ ...before, checkedBy: [] }, { ...edited, checkedBy: [] }, { ...shared, checkedBy: [] }), checkedBy };
}

export function mergeNotebook(before: Notebook, edited: Notebook, shared: Notebook): Notebook {
  const notes: Notebook["notes"] = {};
  for (const day of new Set([...Object.keys(before.notes), ...Object.keys(edited.notes), ...Object.keys(shared.notes)])) {
    const note = mergeValue(before.notes[day], edited.notes[day], shared.notes[day]);
    if (note !== undefined) notes[day] = note;
  }
  return {
    title: mergeValue(before.title, edited.title, shared.title),
    start: mergeValue(before.start, edited.start, shared.start),
    length: mergeValue(before.length, edited.length, shared.length),
    notes,
    events: mergeRecords<Activity>(before.events, edited.events, shared.events),
    expenses: mergeRecords<Expense>(before.expenses, edited.expenses, shared.expenses),
    tasks: mergeRecords<Task>(before.tasks, edited.tasks, shared.tasks, mergeTask),
  };
}

const legacyMigratedKey = (tripId: string) => "travelmaster-notebook-v1-migrated:" + tripId;

export function markLegacyMigrated(tripId: string) {
  try { localStorage.setItem(legacyMigratedKey(tripId), "true"); } catch { /* Import has already succeeded. */ }
}

export function forgetLegacyNotebook(tripId: string) {
  try {
    localStorage.removeItem("travelmaster-notebook-v1:" + tripId);
    localStorage.removeItem(legacyMigratedKey(tripId));
  } catch { /* The server has already deleted the trip. */ }
}

export function readLegacyNotebook(trip: Trip): Notebook | null {
  try {
    if (localStorage.getItem(legacyMigratedKey(trip.id))) return null;
    const stored = JSON.parse(localStorage.getItem("travelmaster-notebook-v1:" + trip.id) ?? "null") as Partial<Notebook> | null;
    if (!stored || !Array.isArray(stored.events) || !stored.events.length && !stored.expenses?.length &&
        !Object.values(stored.notes ?? {}).some(Boolean)) return null;
    return { ...blankNotebook(trip), ...stored, tasks: [], expenses: stored.expenses ?? [] };
  } catch {
    return null;
  }
}

export function importLegacyNotebook(trip: Trip, legacy: Notebook, current: Notebook, initialized: boolean): Notebook {
  if (!initialized) return legacy;
  const baseline = blankNotebook(trip);
  const activeIds = new Set(current.events.map(event => event.id));
  const expenseIds = new Set(current.expenses.map(expense => expense.id));
  const offset = Math.round((Date.parse(legacy.start) - Date.parse(current.start)) / 86_400_000);
  const events = legacy.events.flatMap(event => {
    const day = event.day + offset;
    if (activeIds.has(event.id) || day < 0 || day >= current.length) return [];
    return [{ ...event, day }];
  });
  const notes = { ...current.notes };
  for (const [oldDay, note] of Object.entries(legacy.notes)) {
    const day = Number(oldDay) + offset;
    if (day >= 0 && day < current.length && !notes[day]) notes[day] = note;
  }
  return {
    ...baseline, ...current, notes,
    events: [...current.events, ...events],
    expenses: [...current.expenses, ...legacy.expenses.filter(expense => !expenseIds.has(expense.id))],
  };
}

export type AgendaItem = { id: string; title: string; time: string; type: "activity" | "task" };
export function agenda(notebook: Notebook, timeZone: string, actorId: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const local = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  const date = [local("year"), local("month"), local("day")].join("-");
  const time = local("hour") + ":" + local("minute");
  const tomorrow = dateAfter(date, 1);
  function entries(day: string, remaining: boolean): AgendaItem[] {
    const items: AgendaItem[] = notebook.events.flatMap(event => {
      if (event.day >= notebook.length) return [];
      const start = dateAfter(notebook.start, event.day);
      const end = event.endDate || start;
      if (day < start || day > end) return [];
      const running = day > start || !!event.endTime && event.endTime > time || end > start;
      if (remaining && event.time && event.time < time && !running) return [];
      if (day === end && day > start && remaining && event.endTime && event.endTime <= time) return [];
      return [{ id: event.id, title: event.title, time: day === start ? event.time : day === end ? event.endTime || "" : "", type: "activity" }];
    });
    items.sort((left, right) => (left.time || "99").localeCompare(right.time || "99"));
    return items.concat(notebook.tasks.filter(task => task.deadline === day &&
      (task.mode === "team" ? !task.done : !task.checkedBy.includes(actorId)))
      .map(task => ({ id: task.id, title: task.title, time: "待办截止", type: "task" })));
  }
  return { date, tomorrow, today: entries(date, true), next: entries(tomorrow, false) };
}
