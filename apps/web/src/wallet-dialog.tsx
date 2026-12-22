import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { validTicket, walletBatchSize, walletColors } from "../../../packages/contracts/src/wallet.ts";
import type { WalletTicket } from "../../../packages/contracts/src/wallet.ts";
import type { ReceiptFields } from "../../../packages/contracts/src/trip-notebook.ts";
import type { TicketDraft, TicketHints } from "./wallet-data.ts";
import type { WorkspaceClient } from "./workspace-client.ts";
import "./workspace-panels.css";
import "./wallet-dialog.css";

type Source = { tripId: string; receiptId: string; index: number; name: string; hints: TicketHints };
type Props = { client: WorkspaceClient; source?: Source; close(): void; attach?(file: File): void };
type Link = { url: string; count: number };
const labels = { blue: "蓝", green: "绿", purple: "紫", orange: "橙", red: "红", dark: "深灰" };

export function ReceiptWalletButton({ client, tripId, receiptId, index, name, fields }: {
  client: WorkspaceClient; tripId: string; receiptId: string; index: number; name: string; fields: ReceiptFields;
}) {
  const [source, setSource] = useState<Source>();
  return <>
    <button type="button" className="secondary" aria-label={name + " 制作 Apple Wallet 票券"}
      onClick={() => setSource({ tripId, receiptId, index, name, hints: { title: fields.title, date: fields.date, time: fields.time } })}>制成钱包票券</button>
    {source && <WalletDialog source={source} client={client} close={() => setSource(undefined)} />}
  </>;
}

function TicketEditor({ draft, number, change }: { draft: TicketDraft; number: number; change(value: TicketDraft): void }) {
  const { ticket, page, thumbnail, selected } = draft;
  const edit = (patch: Partial<WalletTicket>) => change({ ...draft, ticket: { ...ticket, ...patch } });
  const field = (key: "title" | "date" | "time" | "holder" | "seat" | "place", label: string, max: number) =>
    <label>{label}<input value={ticket[key]} maxLength={max} onChange={event => edit({ [key]: event.target.value })} /></label>;
  return <article className="wallet-row">
    <label className="work-check"><input type="checkbox" checked={selected} onChange={() => change({ ...draft, selected: !selected })} />
      第 {number} 张 · 原件第 {page} 页 · {ticket.format}{/^https?:|^www\./i.test(ticket.code) && " · 网址，请核对用途"}</label>
    <div className="wallet-layout">
      <div className="wallet-ticket" data-color={ticket.color}>
        <div><span>TravelMaster</span><strong>{ticket.seat}</strong></div>
        <h3>{ticket.title || "请填写票名"}</h3>
        <div><span>{[ticket.date, ticket.time].filter(Boolean).join("  ")}</span><span>{ticket.holder}</span></div>
        <img src={thumbnail} alt={"第 " + number + " 张原票码"} />
      </div>
      <div className="wallet-fields">
        {field("title", "票名（必填）", 64)}
        <div className="work-two">{field("date", "日期", 32)}{field("time", "时间", 24)}</div>
        <div className="work-two">{field("seat", "座位", 32)}{field("holder", "持票人", 40)}</div>
        {field("place", "地点（票背）", 64)}
        <label>票面颜色<select value={ticket.color} onChange={e => edit({ color: e.target.value as WalletTicket["color"] })}>
          {walletColors.map(c => <option key={c} value={c}>{labels[c]}</option>)}
        </select></label>
      </div>
    </div>
    <details><summary>核对原始票码</summary><code>{ticket.code}</code></details>
  </article>;
}

export function WalletDialog({ client, source, close, attach }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const job = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File>();
  const [original, setOriginal] = useState("");
  const [drafts, setDrafts] = useState<TicketDraft[]>([]);
  const [busy, setBusy] = useState("");
  const [issue, setIssue] = useState("");
  const [notice, setNotice] = useState("");
  const [links, setLinks] = useState<Link[]>([]);
  const [consent, setConsent] = useState(false);
  const selected = drafts.filter(d => d.selected);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setOriginal(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => () => {
    for (const { url } of links) if (url.startsWith("blob:")) URL.revokeObjectURL(url);
  }, [links]);

  function resetOutput() {
    setLinks([]); setConsent(false); setIssue("");
  }

  async function scan(input: File | Source) {
    job.current?.abort();
    const controller = new AbortController();
    job.current = controller;
    const { signal } = controller;
    setBusy("正在读取 PDF…"); setDrafts([]); setFile(undefined); setNotice(""); resetOutput();
    try {
      const local = input instanceof File;
      const pdf = local ? input : new File([await client.receiptFile(input.tripId, input.receiptId, input.index)], input.name, { type: "application/pdf" });
      signal.throwIfAborted();
      if (!pdf.size || pdf.size > 10 * 1024 * 1024) throw Error("请选择不超过 10 MB 的非空 PDF。");
      if (!(await pdf.slice(0, 5).text()).startsWith("%PDF-")) throw Error("请选择有效的 PDF 文件。");
      signal.throwIfAborted();
      setFile(pdf);
      const { scanWalletPdf } = await import("./itinerary-files.ts");
      const result = await scanWalletPdf(pdf, local ? {} : input.hints, signal, text => { if (!signal.aborted) setBusy(text); });
      signal.throwIfAborted();
      setDrafts(result.drafts);
      setNotice([
        result.duplicates ? "已合并 " + result.duplicates + " 个重复票码。" : "",
        result.unsupported ? result.unsupported + " 个票码无法原样转换，请使用原件。" : "",
        result.skip.length ? "第 " + result.skip.join("、") + " 页未识别到支持的条码。" : "",
        !result.drafts.length ? "未找到可用票码。请检查原件清晰度或使用官方票券。" : "",
      ].filter(Boolean).join(" "));
    } catch (error) {
      if (!signal.aborted) setIssue(error instanceof Error && /[\u3400-\u9fff]/.test(error.message)
        ? error.message : "无法读取 PDF。请检查文件是否加密或损坏，或刷新后重试。");
    } finally { if (!signal.aborted) setBusy(""); }
  }

  useEffect(() => {
    dialog.current?.showModal();
    if (source) void scan(source);
    return () => job.current?.abort();
  }, [source]);

  async function generate() {
    if (busy || !consent || !selected.length || selected.some(d => !validTicket(d.ticket))) return;
    const controller = new AbortController();
    job.current = controller;
    const { signal } = controller;
    const ids: string[] = [];
    setIssue(""); setLinks([]);
    try {
      for (const { ticket } of selected) {
        setBusy("正在生成 " + (ids.length + 1) + " / " + selected.length);
        const result = await client.issuePass(ticket, signal);
        ids.push(result.id);
      }
    } catch (error) {
      if (!signal.aborted) setIssue("已生成 " + ids.length + " 张。" +
        (error instanceof Error && /[\u3400-\u9fff]/.test(error.message) ? error.message : "连接中断，请稍后重试。"));
    }
    const ready: Link[] = [];
    try {
      for (let start = 0; start < ids.length && !signal.aborted; start += walletBatchSize) {
        const group = ids.slice(start, start + walletBatchSize);
        ready.push({ url: await client.walletFile(group), count: group.length });
      }
    } catch { if (!signal.aborted) setIssue("获取票券失败，请重试。"); }
    finally {
      if (!signal.aborted) { setLinks(ready); setBusy(""); }
      else ready.forEach(link => { if (link.url.startsWith("blob:")) URL.revokeObjectURL(link.url); });
    }
  }

  function importReceipt() {
    if (!file || !attach) return;
    if (window.confirm("将原 PDF 上传到当前旅行的票据草稿并关闭制票窗口？请先下载已生成的票券，未保存的票面编辑会丢失。")) attach(file);
  }

  return createPortal(<dialog ref={dialog} className="work-dialog wallet-dialog" aria-label="Apple Wallet 制票" onClose={close}>
    <header><h2>Apple Wallet 制票</h2><button type="button" className="secondary" onClick={close}>关闭</button></header>
    <main>
      {!source && <div className="wallet-source">
        <label className="work-file">{file ? "更换 PDF" : "选择 PDF 拆票"}
          <input type="file" accept=".pdf,application/pdf" disabled={!!busy} onChange={e => {
            const next = e.target.files?.[0]; e.target.value = ""; if (next) void scan(next);
          }} /></label>
        <p>本机识别，最多 10 MB、30 页。支持 QR、Aztec、PDF417 和 Code 128 的静态文本码。</p>
      </div>}
      {file && <div className="work-actions"><a href={original} target="_blank" rel="noreferrer">查看原件 · {file.name}</a>
        {attach && file.size <= 8 * 1024 * 1024 && <button className="work-link" disabled={!!busy} type="button"
          onClick={importReceipt}>导入当前旅行的预约与凭证</button>}</div>}
      {notice && <p role="status">{notice}</p>}
      {!!drafts.length && <>
        <div className="work-actions"><strong>识别到 {drafts.length} 张 · 已选 {selected.length} 张</strong>
          <button type="button" disabled={!!busy} className="work-link" onClick={() => {
            resetOutput(); setDrafts(drafts.map(d => ({ ...d, selected: selected.length !== drafts.length })));
          }}>{selected.length === drafts.length ? "取消全选" : "全选"}</button></div>
        <p>请核对票面和原码，取消勾选广告或说明链接。动态码请用官方应用，入场时保留原件。</p>
        <fieldset disabled={!!busy}>
          {drafts.map((d,i) => <TicketEditor key={i} draft={d} number={i+1} change={next => {
            resetOutput(); setDrafts(drafts.map((old,j) => i === j ? next : old));
          }} />)}
          <label className="work-check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
            我已核对并有权使用这些票，同意将所选票码和票面信息发送至 WalletWallet 签发并保存。请勿包含证件或支付信息。</label>
        </fieldset>
        <p>仅生成个人副本。每包最多 10 张，签发后请在 20 分钟内添加。修改票面重新签发会消耗额度。</p>
      </>}
      {issue && <p role="alert">{issue}</p>}
      {busy && <p role="status">{busy}</p>}
      {!!drafts.length && <div className="wallet-footer">
        {links.map(({ url, count },i) => <a className="wallet-add" key={url} href={url}
          download={url.startsWith("blob:") ? "TravelMaster." + (count > 1 ? "pkpasses" : "pkpass") : undefined}>
          {links.length > 1 && "第 " + (i+1) + " 包 · "}添加 {count} 张到 Apple Wallet</a>)}
        {(!links.length || issue) && <button type="button" disabled={!consent || !!busy || !selected.length || selected.some(d => !validTicket(d.ticket))}
          onClick={() => void generate()}>{issue ? "重试" : "生成 " + selected.length + " 张票券"}</button>}
        {!!links.length && <button type="button" className="work-link" onClick={resetOutput}>链接失效？重新生成</button>}
      </div>}
    </main>
  </dialog>, document.body);
}
