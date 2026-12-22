import { ReceiptWalletButton } from "./wallet-dialog.tsx";
import { Fragment, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { bookingKinds, categories, dateAfter, maxReceiptBytes, receiptFileTypes } from "../../../packages/contracts/src/trip-notebook.ts";
import type { BookingKind, Notebook, ReceiptDraft, ReceiptFields, Workspace } from "../../../packages/contracts/src/trip-notebook.ts";
import type { WorkspaceClient } from "./workspace-client.ts";

const newBookingValue = "new:booking";

const formatMime: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
};

async function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("无法读取这个文件。"));
    reader.readAsDataURL(file);
  });
}

type Props = {
  workspace: Workspace; notebook: Notebook; client: WorkspaceClient; tripId: string; initialActivity?: string;
  initialFile?: File; daily?: boolean; gmail?: boolean; today: string; initialize(): Promise<void>; refresh(): Promise<void>; done(activity: string | null): void;
};

export function WorkspaceReceipts({ workspace, notebook, client, tripId, initialActivity, initialFile, daily, gmail, today, initialize, refresh, done }: Props) {
  const [drafts, setDrafts] = useState<ReceiptDraft[]>([]);
  const [draft, setDraft] = useState<ReceiptDraft>();
  const [fields, setFields] = useState<ReceiptFields>();
  const [selected, setSelected] = useState(initialActivity ?? "");
  const [kind, setKind] = useState<BookingKind | "">("");
  const [expense, setExpense] = useState(!!daily);
  const [expenseId, setExpenseId] = useState("");
  const [expenseDate, setExpenseDate] = useState(today);
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState("");
  const [preview, setPreview] = useState<{ url: string; mime: string; name: string }>();
  const [pairCode, setPairCode] = useState("");
  const pairVersion = useRef(0);
  useEffect(() => {
    let active = true;
    client.drafts(tripId).then(value => { if (active) setDrafts(existing => [...existing, ...value.filter(v => !existing.some(d => d.id === v.id))]); }, failure => {
      if (active) setIssue(failure instanceof Error ? failure.message : "无法读取草稿。");
    });
    return () => { active = false; };
  }, [client, tripId]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  function selectDraft(value: ReceiptDraft) {
    setIssue("");
    setDraft(value);
    setFields(value.fields);
    setSelected(initialActivity ?? value.suggestedActivityId ?? (daily ? "" : newBookingValue));
    setKind(bookingKinds.find(item => item === value.fields.category) ?? "");
    setExpense(!!daily);
    setExpenseId("");
    setExpenseDate(daily && value.fields.date ? value.fields.date : today);
  }

  const started = useRef(false);
  useEffect(() => {
    if (initialFile && !started.current) { started.current = true; void upload([initialFile]); }
  }, [initialFile]);

  async function upload(fileList: FileList | File[] | null) {
    const files = [...(fileList ?? [])];
    if (!files.length || pending) return;
    setIssue("");
    setPending(true);
    try {
      if (files.length > 3 || files.reduce((size, file) => size + file.size, 0) > maxReceiptBytes) {
        throw new Error("一次最多上传 3 个文件，合计不超过 8 MB。");
      }
      const attachments = [];
      let text = "";
      for (const file of files) {
        const mime = formatMime[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? file.type;
        if (!receiptFileTypes.some(type => type === mime)) throw new Error("请选择 PDF、PNG、JPEG 或 WebP。");
        if (mime === "application/pdf" && !text) {
          try {
            const { readPdfLines } = await import("./itinerary-files.ts");
            text = (await readPdfLines(file, 20)).join("\n").slice(0, 12_000);
          } catch { /* Image-based PDFs can still be recognized or linked manually. */ }
        }
        attachments.push({ name: file.name.slice(0, 180), mime, data: await encodeFile(file) });
      }
      const value = await client.upload(tripId, { files: attachments, text });
      setDrafts(items => [value, ...items.filter(d => d.id !== value.id)]);
      selectDraft(value);
      if (files.length === 1) setPreview({ url: URL.createObjectURL(files[0]), mime: attachments[0].mime, name: files[0].name });
      else setPreview(undefined);
    } catch (failure) { setIssue(failure instanceof Error ? failure.message : "票据上传失败。"); }
    finally { setPending(false); }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!draft || !fields) return;
    setPending(true);
    setIssue("");
    try {
      const newBooking = selected === newBookingValue;
      if (newBooking && !kind) { setIssue("请选择预约类型。"); return; }
      if (!newBooking) await initialize();
      const result = await client.confirm(tripId, draft.id, {
        fields, activityId: newBooking ? null : selected || null, recordExpense: expense,
        ...(newBooking && kind ? { newBooking: kind } : {}),
        ...(expense ? { expenseDate, expenseId: newBooking ? null : expenseId || null } : {}),
      });
      await refresh();
      done(result.activityId);
    } catch (failure) { setIssue(failure instanceof Error ? failure.message : "暂时无法确认票据。"); }
    finally { setPending(false); }
  }

  async function pair() {
    try {
      setIssue("");
      const version = ++pairVersion.current;
      const { code } = await client.pairGmail();
      if (version === pairVersion.current) setPairCode(code);
    } catch (failure) { setIssue(failure instanceof Error ? failure.message : "暂时无法生成配对码。"); }
  }

  const creatingBooking = selected === newBookingValue;
  const expenseCandidates = notebook.expenses.filter(item => (item.activityId ?? "") === selected);
  const input = (label: string, field: keyof Pick<ReceiptFields, "title" | "date" | "endDate" | "time" | "order" | "amount" | "currency">, type = "text") =>
    fields && <label>{label}<input type={type} value={fields[field]} required={creatingBooking && (field === "title" || field === "date")} maxLength={field === "currency" ? 3 : field === "order" ? 160 : 120}
      pattern={field === "currency" ? "[A-Z]{3}" : field === "amount" ? "[0-9]{1,10}([.][0-9]{1,3})?" : undefined}
      inputMode={field === "amount" ? "decimal" : undefined}
      onChange={event => setFields({ ...fields, [field]: field === "currency" ? event.target.value.toUpperCase() : event.target.value })} /></label>;

  return <div>
    <div className="work-actions work-upload">
      <label className="work-file">上传 PDF 或截图<input type="file" multiple accept={receiptFileTypes.join(",")} disabled={pending}
        onChange={event => { void upload(event.target.files); event.currentTarget.value = ""; }} /></label>
      <label className="work-file">拍照<input type="file" accept="image/*" capture="environment" disabled={pending}
        onChange={event => { void upload(event.target.files); event.currentTarget.value = ""; }} /></label>
    </div>
    {pending && <p role="status">正在处理票据…</p>}
    {issue && <p role="alert">{issue}</p>}
    {drafts.length > 0 && <details open={!draft}><summary>未确认的票据 ({drafts.length})</summary>
      <ul className="work-list">{drafts.map(value => <li key={value.id}>
        <button type="button" className="work-link" disabled={pending} onClick={() => { setPreview(undefined); selectDraft(value); }}>
          {value.fields.title || value.files[0]?.name || "票据草稿"} · {value.source === "gmail" ? "Gmail" : "文件"}
        </button>
        <button type="button" className="secondary" disabled={pending} onClick={async () => {
          if (!window.confirm("丢弃这份未确认的票据？")) return;
          try {
            await client.discard(tripId, value.id);
            setDrafts(items => items.filter(item => item.id !== value.id));
            if (draft?.id === value.id) { setDraft(undefined); setFields(undefined); setPreview(undefined); }
          } catch (failure) { setIssue(failure instanceof Error ? failure.message : "无法删除草稿。"); }
        }}>丢弃</button>
      </li>)}</ul>
    </details>}
    {draft && fields && <form className="work-form" onSubmit={confirm}>
      <h3>核对票据</h3>
      {draft.recognition === "manual" && <p>这份票据没有可用的识别结果，可以手动填写或直接关联预订。</p>}
      {draft.duplicateId && <p role="status">找到相似凭证，请核对已有预订和账目。</p>}
      {preview && (preview.mime.startsWith("image/") ? <img className="work-proof" src={preview.url} alt={preview.name} />
        : <a href={preview.url} target="_blank" rel="noreferrer">预览原 PDF</a>)}
      {draft.files.length > 0 && <div className="work-actions">{draft.files.map((file, index) => <Fragment key={index}><button type="button" className="work-link"
        onClick={() => void client.download(tripId, draft.id, index, file.name).catch(failure => setIssue(failure.message))}>{file.name}</button>
          {file.mime === "application/pdf" && <ReceiptWalletButton client={client} tripId={tripId} receiptId={draft.id}
            index={index} name={file.name} fields={fields} />}</Fragment>)}</div>}
      {input("票据名称", "title")}
      <div className="work-two">{input("行程或消费日期", "date", "date")}{input("结束日期", "endDate", "date")}{input("时间", "time", "time")}
        {input("订单号", "order")}{input("金额", "amount")}{input("币种", "currency")}
        <label>分类<select value={fields.category} onChange={event => setFields({ ...fields, category: event.target.value })}>
          <option value="">待分类</option>{categories.map(category => <option key={category}>{category}</option>)}
        </select></label>
        <label>付款状态<select value={fields.payment} onChange={event => setFields({ ...fields, payment: event.target.value as ReceiptFields["payment"] })}>
          <option value="unknown">待核实</option><option value="due">待付款</option><option value="paid">已付款</option>
        </select></label>
      </div>
      <label>凭证保存到<select value={selected} onChange={event => { setSelected(event.target.value); setExpenseId(""); }}>
        <option value="">仅记为日常支出</option>
        <option value={newBookingValue}>新建预约并保存凭证</option>
        {notebook.events.filter(activity => activity.day < notebook.length).slice().sort((left, right) => left.day - right.day).map(activity => <option key={activity.id} value={activity.id}>
          {dateAfter(notebook.start, activity.day)} · {activity.title}{activity.order && " · " + activity.order}
        </option>)}
      </select></label>
      {selected === draft.suggestedActivityId && <p>已推荐匹配的预约，请核对。</p>}
      {creatingBooking && <label>预约类型<select required value={kind} onChange={event => setKind(event.target.value as BookingKind | "")}>
        <option value="">请选择预约类型</option>
        {bookingKinds.map(value => <option key={value}>{value}</option>)}
      </select></label>}
      <label className="work-check"><input type="checkbox" checked={expense} onChange={event => setExpense(event.target.checked)} />同时确认记账</label>
      {expense && <div className="work-two">
        <label>记账日期<input type="date" required value={expenseDate} onChange={event => setExpenseDate(event.target.value)} /></label>
        {!creatingBooking && <label>已有账目<select value={expenseId} onChange={event => setExpenseId(event.target.value)}>
          <option value="">使用匹配账目，或新增</option>{expenseCandidates.map(item => <option key={item.id} value={item.id}>{item.title} · {item.currency} {item.amount}</option>)}
        </select></label>}
      </div>}
      <div className="work-actions work-confirm"><button disabled={pending || (!selected && !expense)}>{creatingBooking ? "新建预约并保存凭证" : selected ? "确认关联" : "确认入账"}</button>
        <button type="button" className="secondary" onClick={() => { setDraft(undefined); setFields(undefined); setPreview(undefined); }}>稍后处理</button></div>
    </form>}
    <details className="work-gmail" open={gmail || undefined}><summary>从 Gmail 导入</summary>
      <p>在 Gmail 安装 Travel Master 扩展后，用配对码连接。打开订单邮件即可在侧栏选择「导入 Travel Master」。</p>
      <div className="work-actions">
        <a href="https://mail.google.com/" target="_blank" rel="noreferrer">打开 Gmail</a>
        <button type="button" className="secondary" onClick={() => void pair()}>生成配对码</button>
        <button type="button" className="work-link" onClick={() => {
          if (!window.confirm("解除 Gmail 与 Travel Master 的连接？")) return;
          pairVersion.current++;
          void client.revokeGmail().then(() => setPairCode(""), failure => setIssue(failure.message));
        }}>解除连接</button></div>
      {pairCode && <label>配对码（10 分钟内有效）<input readOnly value={pairCode} onFocus={event => event.target.select()} /></label>}
    </details>
    {workspace.receipts.length > 0 && <details><summary>已保存凭证 ({workspace.receipts.length})</summary>
      <ul className="work-list">{workspace.receipts.map(value => <li key={value.id}><strong>{value.fields.title || value.files[0]?.name || "Gmail 票据"}</strong>
        <div className="work-actions">{value.files.map((file, index) => <Fragment key={index}><button type="button" className="work-link"
          onClick={() => void client.download(tripId, value.id, index, file.name).catch(failure => setIssue(failure.message))}>{file.name}</button>
          {file.mime === "application/pdf" && <ReceiptWalletButton client={client} tripId={tripId} receiptId={value.id}
            index={index} name={file.name} fields={value.fields} />}</Fragment>)}</div></li>)}</ul>
    </details>}
  </div>;
}
