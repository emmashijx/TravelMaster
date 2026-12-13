import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Trip } from "@travelmaster/contracts";
import { consumptionKinds } from "../../../packages/contracts/src/trip-notebook.ts";
import type { ConsumptionEntry, ConsumptionSummary } from "../../../packages/contracts/src/trip-notebook.ts";
import type { WorkspaceClient } from "./workspace-client.ts";

const labels = {
  cola: { name: "可乐", unit: "瓶／罐" },
  iceCream: { name: "冰淇淋", unit: "球" },
  fries: { name: "薯条", unit: "份" },
};
const sizes = [250, 330, 500];
const numbers = new Intl.NumberFormat("zh-CN");
const equivalents = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });

export function WorkspaceConsumption({ trip, today, client }: { trip: Trip; today: string; client: WorkspaceClient }) {
  const [summary, setSummary] = useState<ConsumptionSummary>();
  const [view, setView] = useState<"current" | "all">("current");
  const [retry, setRetry] = useState(0);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<ConsumptionEntry["kind"]>("cola");
  const [size, setSize] = useState("330");
  const [date, setDate] = useState(today < trip.startDate ? trip.startDate : today > trip.endDate ? trip.endDate : today);
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState("");
  const [notice, setNotice] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  const requestId = useRef<{ id: string; data: string }>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    void client.consumption(trip.id, controller.signal).then(setSummary, error => {
      if (!controller.signal.aborted) setIssue(error instanceof Error ? error.message : "暂时无法读取个人总结。");
    });
    return () => controller.abort();
  }, [client, trip.id, retry]);

  async function change(persist: () => Promise<ConsumptionSummary>, message: string, complete?: () => void) {
    if (pending) return;
    setPending(true);
    setIssue("");
    setNotice("");
    try {
      setSummary(await persist());
      setNotice(message);
      complete?.();
    } catch (error) {
      setIssue(error instanceof Error ? error.message : "暂时无法保存计数，请重试。");
    } finally {
      setPending(false);
    }
  }

  function closeForm() {
    setAdding(false);
    addButton.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const quantity = Number(fields.get("quantity"));
    const sizeMl = Number(size === "custom" ? fields.get("sizeMl") : size);
    const data = JSON.stringify({ kind, date, quantity, sizeMl: kind === "cola" ? sizeMl : undefined });
    if (requestId.current?.data !== data) requestId.current = { id: crypto.randomUUID(), data };
    const base = { id: requestId.current.id, date, quantity };
    const entry: ConsumptionEntry = kind === "cola" ? { ...base, kind, sizeMl } : { ...base, kind };
    void change(() => client.addConsumption(trip.id, entry), "已记录。", () => {
      requestId.current = undefined;
      closeForm();
    });
  }

  if (!summary) return issue ? <div>
    <p role="alert">{issue}</p>
    <button type="button" onClick={() => { setIssue(""); setRetry(attempt => attempt + 1); }}>重试</button>
  </div> : <p role="status">正在加载个人总结…</p>;

  const total = summary[view];
  return <div className="work-consumption">
    <div className="work-actions consumption-toolbar">
      <div className="work-actions" role="group" aria-label="统计范围">
        <button type="button" aria-pressed={view === "current"} className={view === "current" ? "" : "secondary"} onClick={() => setView("current")}>本次旅行</button>
        <button type="button" aria-pressed={view === "all"} className={view === "all" ? "" : "secondary"} onClick={() => setView("all")}>所有旅行</button>
      </div>
      <button ref={addButton} type="button" aria-expanded={adding} onClick={() => { setAdding(!adding); setNotice(""); setIssue(""); }}>记一笔</button>
    </div>
    <dl className="consumption-totals" aria-label={view === "current" ? "本次旅行累计" : "所有旅行累计"}>
      <div><dt>可乐</dt><dd>约 <strong>{equivalents.format(total.colaMl / 330)}</strong> 瓶</dd>
        <dd className="consumption-units">按 330 mL 换算 · 共 {numbers.format(total.colaMl)} mL</dd></div>
      <div><dt>冰淇淋</dt><dd><strong>{numbers.format(total.iceCream)}</strong> 球</dd></div>
      <div><dt>薯条</dt><dd><strong>{numbers.format(total.fries)}</strong> 份</dd></div>
    </dl>
    {adding && <form className="work-form" onSubmit={submit}>
      <fieldset className="consumption-fields" disabled={pending}>
        <legend>记到本次旅行</legend>
        <div className="work-two">
          <label>项目<select autoFocus value={kind} onChange={event => setKind(event.target.value as ConsumptionEntry["kind"])}>
            {consumptionKinds.map(item => <option key={item} value={item}>{labels[item].name}</option>)}
          </select></label>
          <label>数量（{labels[kind].unit}）<input type="number" name="quantity" required min={1} max={999} step={1} defaultValue={1} inputMode="numeric" /></label>
          {kind === "cola" && <label>可乐规格<select value={size} onChange={event => setSize(event.target.value)}>
            {sizes.map(value => <option key={value} value={value}>{value} mL</option>)}<option value="custom">自定义</option>
          </select></label>}
          {kind === "cola" && size === "custom" && <label>容量（mL）<input type="number" name="sizeMl" required min={1} max={10_000} step={1} inputMode="numeric" /></label>}
          <label>日期<input type="date" required min={trip.startDate} max={trip.endDate} value={date} onChange={event => setDate(event.target.value)} /></label>
        </div>
        <div className="work-actions"><button disabled={pending}>{pending ? "正在记录…" : "保存记录"}</button><button type="button" className="secondary" onClick={closeForm}>取消</button></div>
      </fieldset>
    </form>}
    {issue && <p role="alert">{issue}</p>}
    {notice && <p role="status">{notice}</p>}
    <h3>本次旅行明细</h3>
    {summary.entries.length ? <ul className="work-list consumption-entries">
      {summary.entries.map(entry => <li key={entry.id}>
        <div><strong>{labels[entry.kind].name}</strong>
          <div className="consumption-units"><time dateTime={entry.date}>{entry.date}</time> · {entry.kind === "cola" && entry.sizeMl + " mL × "}{entry.quantity} {labels[entry.kind].unit}</div></div>
        <button className="work-link" type="button" aria-label={"撤销" + labels[entry.kind].name + "记录"} disabled={pending}
          onClick={() => void change(() => client.removeConsumption(trip.id, entry.id), "已撤销记录。")}>撤销</button>
      </li>)}
    </ul> : <p className="consumption-units">这趟旅行还没有计数记录。</p>}
  </div>;
}
