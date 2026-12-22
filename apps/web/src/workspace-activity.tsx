import { ReceiptWalletButton } from "./wallet-dialog.tsx";
import { Fragment, lazy, Suspense, useState } from "react";
import type { FormEvent } from "react";
import { categories, dateAfter } from "../../../packages/contracts/src/trip-notebook.ts";
import type { Activity, Expense, Notebook, Receipt, Workspace } from "../../../packages/contracts/src/trip-notebook.ts";
import type { WorkspaceClient } from "./workspace-client.ts";

const WorkspacePin = lazy(() => import("./workspace-map.tsx").then(module => ({ default: module.WorkspacePin })));
type Point = NonNullable<Activity["place"]>;
type PointInput = { label: string; lat: string; lng: string };
const inputPoint = (point?: Point): PointInput => ({ label: point?.label ?? "", lat: point ? String(point.lat) : "", lng: point ? String(point.lng) : "" });

function validatePoint(form: PointInput, fallback: string): Point | undefined {
  if (!form.lat && !form.lng) return undefined;
  const lat = Number(form.lat), lng = Number(form.lng);
  if (!form.lat || !form.lng || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new Error("请输入完整的纬度和经度，或在地图上选点。");
  }
  return { label: form.label.trim() || fallback, lat, lng };
}

function PointEditor({ caption, value, fallback, update }: { caption: string; value: PointInput; fallback: string; update(value: PointInput): void }) {
  const [map, setMap] = useState(false);
  let point: Point | undefined;
  try { point = validatePoint(value, fallback); } catch { /* Allow partial inputs until save. */ }
  return <fieldset className="work-location"><legend>{caption}</legend>
    <label>地点名<input maxLength={120} value={value.label} placeholder={fallback} onChange={event => update({ ...value, label: event.target.value })} /></label>
    <div className="work-two">
      <label>纬度<input type="number" step="any" min="-90" max="90" value={value.lat} onChange={event => update({ ...value, lat: event.target.value })} /></label>
      <label>经度<input type="number" step="any" min="-180" max="180" value={value.lng} onChange={event => update({ ...value, lng: event.target.value })} /></label>
    </div>
    <div className="work-actions"><button type="button" className="secondary" onClick={() => setMap(!map)}>{map ? "收起地图" : "在地图上选点"}</button>
      <a href={"https://www.openstreetmap.org/search?query=" + encodeURIComponent(value.label || fallback)} target="_blank" rel="noreferrer">查找地点</a></div>
    {map && <Suspense fallback={<p role="status">正在加载地图…</p>}><WorkspacePin label={value.label || fallback} point={point}
      onPoint={next => update(inputPoint(next))} /></Suspense>}
  </fieldset>;
}

type Props = {
  activity: Activity; notebook: Notebook; workspace: Workspace; tripId: string; today: string; client: WorkspaceClient;
  save(notebook: Notebook): Promise<void>; refresh(): Promise<void>; openChecklist(id: string): void; openReceipt(id: string): void;
};
export function WorkspaceActivity({ activity, notebook, workspace, tripId, today, client, save, refresh, openChecklist, openReceipt }: Props) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(activity);
  const [point, setPoint] = useState(inputPoint(activity.place));
  const [arrival, setArrival] = useState(inputPoint(activity.arrival));
  const [paid, setPaid] = useState(false);
  const [paidDate, setPaidDate] = useState(today);
  const [payloadIssue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [expenseReceipt, setExpenseReceipt] = useState<Receipt>();
  const receipts = workspace.receipts.filter(receipt => receipt.activityId === activity.id);
  const linkedExpenses = notebook.expenses.filter(expense => expense.activityId === activity.id);
  const activityDate = dateAfter(notebook.start, activity.day);
  const canEdit = workspace.actor.role !== "viewer";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setIssue("");
    setBusy(true);
    try {
      const { place: _place, arrival: _arrival, price, currency, ...base } = form;
      const location = validatePoint(point, activity.title);
      const destination = validatePoint(arrival, activity.title);
      if ((price && !currency) || (!price && currency) || paid && (!price || !currency || Number(price) <= 0)) throw new Error("请填写有效的金额和币种。");
      const edited = { ...base, ...(location ? { place: location } : {}), ...(destination ? { arrival: destination } : {}),
        ...(price && currency ? { price, currency } : {}) };
      const next = { ...notebook, events: notebook.events.map(value => value.id === activity.id ? edited : value) };
      if (paid && price && currency) {
        const existing = linkedExpenses.find(expense => expense.currency === currency && Number(expense.amount) === Number(price));
        if (!existing) {
          const category = form.slot === "交通" ? "交通" : form.slot === "住宿" ? "住宿" : "门票";
          const expense: Expense = { id: crypto.randomUUID(), title: form.title, date: paidDate, amount: price,
            currency, category, memo: "", payerId: workspace.actor.id, activityId: activity.id };
          next.expenses = [...next.expenses, expense];
        }
      }
      await save(next);
      setEditing(false);
    } catch (failure) { setIssue(failure instanceof Error ? failure.message : "暂时无法保存。"); }
    finally { setBusy(false); }
  }

  return <div>
    <p className="work-meta"><time dateTime={activityDate}>{activityDate}</time>{activity.time && <span>{activity.time}</span>}
      {activity.endDate && <span>至 {activity.endDate} {activity.endTime}</span>}<span>{activity.slot}</span></p>
    {activity.desc && <p className="work-description">{activity.desc}</p>}
    <div className="work-meta">
      {activity.order && <span>订单号 {activity.order}</span>}
      {activity.price && <span>预订价格 {activity.currency} {activity.price}</span>}
      {activity.place && <span>地点 {activity.place.label}</span>}
      {activity.arrival && <span>到达 {activity.arrival.label}</span>}
    </div>
    {activity.url && /^https?:\/\//i.test(activity.url) && <p><a href={activity.url} target="_blank" rel="noreferrer">打开原预订链接</a></p>}
    {canEdit && <div className="work-actions">
      <button type="button" className="secondary" onClick={() => { if (!editing) setForm(activity); setEditing(!editing); }}>{editing ? "关闭编辑" : "编辑预订及地点"}</button>
      <button type="button" className="secondary" onClick={() => openChecklist(activity.id)}>添加待办</button>
      <button type="button" onClick={() => openReceipt(activity.id)}>上传凭证</button>
    </div>}
    {editing && <form className="work-form" onSubmit={submit}>
      <div className="work-two">
        <label>订单号<input maxLength={160} value={form.order ?? ""} onChange={event => setForm({ ...form, order: event.target.value })} /></label>
        <label>结束日期<input type="date" min={activityDate} value={form.endDate ?? ""} onChange={event => setForm({ ...form, endDate: event.target.value })} /></label>
        <label>结束时间<input type="time" value={form.endTime ?? ""} onChange={event => setForm({ ...form, endTime: event.target.value })} /></label>
        <label>预订价格<input inputMode="decimal" pattern="[0-9]{1,10}([.][0-9]{1,3})?" value={form.price ?? ""}
          onChange={event => setForm({ ...form, price: event.target.value })} /></label>
        <label>币种<input maxLength={3} pattern="[A-Z]{3}" placeholder="EUR" value={form.currency ?? ""}
          onChange={event => setForm({ ...form, currency: event.target.value.toUpperCase() })} /></label>
      </div>
      <label className="work-check"><input type="checkbox" checked={paid} onChange={event => setPaid(event.target.checked)} />已支付，同时记账</label>
      {paid && <label>付款日期<input type="date" required value={paidDate} onChange={event => setPaidDate(event.target.value)} /></label>}
      <PointEditor caption={form.slot === "交通" ? "出发地点" : "地点"} value={point} fallback={activity.title} update={setPoint} />
      {form.slot === "交通" && <PointEditor caption="到达地点" value={arrival} fallback={activity.title} update={setArrival} />}
      <button disabled={busy}>保存详情</button>
    </form>}
    {payloadIssue && <p role="alert">{payloadIssue}</p>}
    {receipts.length > 0 && <section><h3>凭证</h3><ul className="work-list">{receipts.map(receipt => <li key={receipt.id}>
      <strong>{receipt.fields.title || (receipt.source === "gmail" ? "Gmail 票据" : "上传凭证")}</strong>
      {receipt.fields.amount && <span>{receipt.fields.currency} {receipt.fields.amount}</span>}
      <div className="work-actions">
        {canEdit && <button type="button" className="secondary" onClick={() => setExpenseReceipt(receipt)}>
          {linkedExpenses.some(expense => expense.receiptId === receipt.id) ? "调整关联账目" : "确认支出"}
        </button>}
        {receipt.files.map((file, index) => <Fragment key={index}><button className="work-link"
        type="button" onClick={() => void client.download(tripId, receipt.id, index, file.name).catch(failure => setIssue(failure.message))}>{file.name}</button>
        {file.mime === "application/pdf" && <ReceiptWalletButton client={client} tripId={tripId} receiptId={receipt.id}
          index={index} name={file.name} fields={receipt.fields} />}</Fragment>)}</div>
    </li>)}</ul></section>}
    {expenseReceipt && <ReceiptExpenseForm key={expenseReceipt.id} receipt={expenseReceipt}
      existing={linkedExpenses} today={today} cancel={() => setExpenseReceipt(undefined)}
      save={async (fields, date, expenseId) => {
        await client.recordExpense(tripId, expenseReceipt.id, { fields, activityId: activity.id, recordExpense: true, expenseDate: date, expenseId });
        await refresh();
        setExpenseReceipt(undefined);
      }} />}
    {linkedExpenses.length > 0 && <section><h3>关联账目</h3><ul className="work-list">
      {linkedExpenses.map(expense => <li key={expense.id}><span>{expense.date} · {expense.category}</span><strong>{expense.currency} {expense.amount}</strong></li>)}
    </ul></section>}
  </div>;
}

function ReceiptExpenseForm({ receipt, existing, today, cancel, save }: {
  receipt: Receipt; existing: Expense[]; today: string; cancel(): void;
  save(fields: Receipt["fields"], date: string, expenseId: string | null): Promise<void>;
}) {
  const existingExpense = existing.find(expense => expense.receiptId === receipt.id);
  const [amount, setAmount] = useState(existingExpense?.amount ?? receipt.fields.amount);
  const [currency, setCurrency] = useState(existingExpense?.currency ?? receipt.fields.currency);
  const [category, setCategory] = useState(existingExpense?.category ?? (receipt.fields.category || "其他"));
  const [date, setDate] = useState(existingExpense?.date ?? today);
  const [choice, setChoice] = useState(existingExpense?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError("");
    try { await save({ ...receipt.fields, amount, currency, category, payment: "paid" }, date, choice || null); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "暂时无法记账。"); }
    finally { setBusy(false); }
  }
  return <form className="work-form" onSubmit={submit}>
    <h3>确认实付并记账</h3>
    <div className="work-two">
      <label>实付金额<input required inputMode="decimal" pattern="[0-9]{1,10}([.][0-9]{1,3})?" value={amount} onChange={event => setAmount(event.target.value)} /></label>
      <label>币种<input required maxLength={3} pattern="[A-Z]{3}" value={currency} onChange={event => setCurrency(event.target.value.toUpperCase())} /></label>
      <label>付款日期<input type="date" required value={date} onChange={event => setDate(event.target.value)} /></label>
      <label>分类<select value={category} onChange={event => setCategory(event.target.value)}>
        {categories.map(value => <option key={value}>{value}</option>)}
      </select></label>
    </div>
    {existing.length > 0 && <label>已有账目<select value={choice} onChange={event => setChoice(event.target.value)} disabled={!!existingExpense}>
      <option value="">使用匹配账目，或新增</option>
      {existing.map(expense => <option key={expense.id} value={expense.id}>{expense.title} · {expense.currency} {expense.amount}</option>)}
    </select></label>}
    {error && <p role="alert">{error}</p>}
    <div className="work-actions"><button disabled={busy}>确认实付</button><button type="button" className="secondary" onClick={cancel}>取消</button></div>
  </form>;
}
