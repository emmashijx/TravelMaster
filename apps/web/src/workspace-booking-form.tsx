import { useState } from "react";
import type { FormEvent } from "react";
import { bookingKinds, createBookingActivity, dateAfter } from "../../../packages/contracts/src/trip-notebook.ts";
import type { BookingKind, Notebook } from "../../../packages/contracts/src/trip-notebook.ts";

export function WorkspaceBookingForm({ notebook, save, done }: {
  notebook: Notebook; save(notebook: Notebook): Promise<void>; done(id: string): void;
}) {
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (key: string) => String(form.get(key) ?? "").trim();
    try {
      setIssue("");
      setPending(true);
      const booking = createBookingActivity(notebook, {
        title: field("title"), date: field("date"), endDate: field("endDate"), time: field("time"), order: field("order"),
        amount: "", currency: "",
      }, field("kind") as BookingKind, crypto.randomUUID());
      await save({ ...notebook, events: [...notebook.events, booking] });
      done(booking.id);
    } catch (error) { setIssue(error instanceof Error ? error.message : "暂时无法保存预约。"); }
    finally { setPending(false); }
  }

  return <form className="work-form" onSubmit={submit}>
    <label>预约名称<input name="title" required maxLength={120} /></label>
    <div className="work-two">
      <label>预约类型<select name="kind" required defaultValue="">
        <option value="">选择类型</option>{bookingKinds.map(kind => <option key={kind}>{kind}</option>)}
      </select></label>
      <label>日期<input name="date" type="date" required min={notebook.start} max={dateAfter(notebook.start, notebook.length - 1)} /></label>
      <label>时间<input name="time" type="time" /></label>
      <label>结束日期<input name="endDate" type="date" min={notebook.start} /></label>
    </div>
    <label>订单号<input name="order" maxLength={160} /></label>
    {issue && <p role="alert">{issue}</p>}
    <div className="work-actions"><button disabled={pending}>{pending ? "正在保存…" : "保存预约"}</button></div>
  </form>;
}
