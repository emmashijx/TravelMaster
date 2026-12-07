import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { decisionSlots } from "../../../packages/contracts/src/decisions.ts";
import type { Candidate, CandidateInput, Decision, DecisionAction, DiscussionEntry, NewDecision } from "../../../packages/contracts/src/decisions.ts";
import type { Trip } from "@travelmaster/contracts";
import { DecisionRequestError } from "./decision-client.ts";
import type { DecisionClient } from "./decision-client.ts";
import "./decision-dialog.css";

export type DecisionEntry = { id: string } | { draft: NewDecision };

const blankCandidate: CandidateInput = { title: "", time: "", place: "", notes: "", url: "" };
const timestamp = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
const readField = (form: FormData, name: string) => String(form.get(name) ?? "");

function readCandidate(form: FormData): CandidateInput {
  return {
    title: readField(form, "candidateTitle"), time: readField(form, "time"), place: readField(form, "place"),
    notes: readField(form, "notes"), url: readField(form, "url"),
  };
}

function CandidateFields({ initial = blankCandidate }: { initial?: CandidateInput }) {
  return <div className="decision-fields">
    <label className="decision-wide">方案名称<input name="candidateTitle" required maxLength={100} defaultValue={initial.title} /></label>
    <label>时间<input name="time" type="time" defaultValue={initial.time} /></label>
    <label>地点<input name="place" maxLength={200} defaultValue={initial.place} /></label>
    <label className="decision-wide">链接<input name="url" type="url" maxLength={1024} defaultValue={initial.url} /></label>
    <label className="decision-wide">方案说明<textarea name="notes" rows={3} maxLength={2000} defaultValue={initial.notes} /></label>
  </div>;
}

function Entries({ entries }: { entries: DiscussionEntry[] }) {
  if (!entries.length) return null;
  return <ul className="decision-discussion">
    {entries.map(entry => <li key={entry.id}>
      <small>{entry.author.name} · {entry.kind === "note" ? "备注" : "评论"} · {timestamp.format(new Date(entry.createdAt))}</small>
      <p>{entry.text}</p>
    </li>)}
  </ul>;
}

export function DecisionDialog({ trip, entry, client, onChange, onClose }: {
  trip: Trip; entry: DecisionEntry; client: DecisionClient;
  onChange: () => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [decision, setDecision] = useState<Decision>();
  const [createdId, setCreatedId] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [finalizing, setFinalizing] = useState<Candidate>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = "id" in entry ? entry.id : createdId;
  const draft = "draft" in entry && !createdId ? entry.draft : undefined;
  const isOwner = trip.role === "owner";

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  function receive(value: Decision) {
    setDecision(current => current && current.revision > value.revision ? current : value);
  }

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const load = () => void client.detail(trip.id, id, controller.signal).then(receive, failure => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 8000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [client, id, trip.id]);

  async function mutate(run: () => Promise<Decision>, after?: () => void) {
    setBusy(true);
    setError("");
    try {
      const value = await run();
      receive(value);
      onChange();
      after?.();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "操作失败，请重试。");
      if (id && failure instanceof DecisionRequestError && failure.status === 409) {
        await client.detail(trip.id, id).then(receive, () => {});
      }
    } finally {
      setBusy(false);
    }
  }

  function send(action: DecisionAction, after?: () => void) {
    if (id) void mutate(() => client.update(trip.id, id, action), after);
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const form = new FormData(event.currentTarget);
    const input: NewDecision = {
      title: readField(form, "decisionTitle"), date: readField(form, "date"),
      slot: readField(form, "slot") as NewDecision["slot"], sourceId: draft.sourceId, candidate: readCandidate(form),
    };
    void mutate(async () => {
      const value = await client.create(trip.id, input);
      setCreatedId(value.id);
      return value;
    });
  }

  const selected = decision?.candidates.find(candidate => candidate.id === decision.outcome?.candidateId);
  const discussion = decision?.discussion ?? [];

  return <dialog ref={dialog} className="itinerary-import decision-dialog" onClose={onClose} aria-labelledby="decision-title">
    <header className="itinerary-import-header">
      <div>
        <h2 id="decision-title">{decision?.title ?? (draft ? "创建待决定行程" : "候选与讨论")}</h2>
        <p>{decision ? `${decision.date} · ${decision.slot}` : trip.name}</p>
      </div>
      <button type="button" className="secondary" onClick={() => dialog.current?.close()}>关闭</button>
    </header>
    <div className="itinerary-import-content decision-content">
      {error && <p role="alert">{error}</p>}
      {!draft && !decision && !error && <p role="status">正在加载共同决定…</p>}
      {draft && <form onSubmit={create}>
        {draft.sourceId && <p>保存后，现有行程将成为第一个候选，同行成员可以查看。</p>}
        <div className="decision-fields">
          <label className="decision-wide">要决定的行程<input name="decisionTitle" required maxLength={100} defaultValue={draft.title} /></label>
          <label>日期<input name="date" type="date" required min={trip.startDate} max={trip.endDate} defaultValue={draft.date} /></label>
          <label>时段<select name="slot" defaultValue={draft.slot}>{decisionSlots.map(slot => <option key={slot}>{slot}</option>)}</select></label>
        </div>
        <h3>第一个候选</h3>
        <CandidateFields initial={draft.candidate} />
        <button disabled={busy}>{busy ? "正在创建…" : "创建待决定行程"}</button>
      </form>}
      {decision && <>
        {decision.outcome && selected ? <div className="decision-choice">
          <strong>已选定 · {selected.title}</strong>
          <p>{decision.outcome.reason}</p>
          <small>{decision.outcome.author.name} · {timestamp.format(new Date(decision.outcome.createdAt))}</small>
          {isOwner && <button type="button" className="secondary" disabled={busy}
            onClick={() => send({ kind: "reopen", revision: decision.revision })}>重新讨论</button>}
        </div> : <p className="decision-state">待决定 · {decision.candidates.length} 个候选</p>}
        <h3>候选方案</h3>
        <ol className="decision-candidates">
          {decision.candidates.map(candidate => <li key={candidate.id}>
            <div className="decision-candidate-heading">
              <h4>{candidate.title}</h4>
              {isOwner && !decision.outcome && <button type="button" className="secondary" disabled={busy}
                onClick={() => setFinalizing(candidate)}>选定此方案</button>}
            </div>
            <small>{[candidate.time, candidate.place, candidate.author.name].filter(Boolean).join(" · ")}</small>
            {candidate.notes && <p>{candidate.notes}</p>}
            {candidate.url && <a href={candidate.url} target="_blank" rel="noopener noreferrer">打开方案链接</a>}
            <Entries entries={discussion.filter(item => item.candidateId === candidate.id)} />
          </li>)}
        </ol>
        {!decision.outcome && (adding
          ? <form onSubmit={event => {
              event.preventDefault();
              send({ kind: "candidate", candidate: readCandidate(new FormData(event.currentTarget)) }, () => setAdding(false));
            }}>
              <h3>添加候选</h3>
              <CandidateFields />
              <div className="decision-actions"><button disabled={busy}>保存候选</button>
                <button type="button" className="secondary" onClick={() => setAdding(false)}>取消</button></div>
            </form>
          : <button type="button" className="secondary" disabled={busy} onClick={() => setAdding(true)}>添加候选</button>)}
        {finalizing && isOwner && !decision.outcome && <form className="decision-choice" onSubmit={event => {
          event.preventDefault();
          send({ kind: "finalize", candidateId: finalizing.id, reason: readField(new FormData(event.currentTarget), "reason"),
            revision: decision.revision }, () => setFinalizing(undefined));
        }}>
          <h3>选定 {finalizing.title}</h3>
          <label>定案理由<textarea name="reason" rows={2} required maxLength={800} /></label>
          <div className="decision-actions"><button disabled={busy}>确认定案</button>
            <button type="button" className="secondary" onClick={() => setFinalizing(undefined)}>取消</button></div>
        </form>}
        <div className="decision-thread">
          <h3>行程讨论</h3>
          <Entries entries={discussion.filter(item => !item.candidateId)} />
          <form onSubmit={event => {
            event.preventDefault();
            const node = event.currentTarget;
            const fields = new FormData(node);
            send({ kind: readField(fields, "kind") === "note" ? "note" : "comment",
              text: readField(fields, "text"), candidateId: readField(fields, "candidateId") || null },
            () => { if (node.elements.namedItem("text") instanceof HTMLTextAreaElement) {
              (node.elements.namedItem("text") as HTMLTextAreaElement).value = "";
            } });
          }}>
            <div className="decision-fields">
              <label>添加类型<select name="kind"><option value="comment">评论</option><option value="note">备注</option></select></label>
              <label>写给<select name="candidateId"><option value="">整项行程</option>
                {decision.candidates.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.title}</option>)}</select></label>
            </div>
            <label>内容<textarea name="text" rows={3} required maxLength={2000} /></label>
            <button disabled={busy}>发表</button>
          </form>
        </div>
        {decision.history.length > 0 && <details className="decision-history">
          <summary>定案记录（{decision.history.length}）</summary>
          <ol>{decision.history.map((item, index) => <li key={index}>
            <small>{item.author.name} · {timestamp.format(new Date(item.createdAt))}</small>
            <p>{item.kind === "reopened" ? "重新讨论" :
              `选定 ${decision.candidates.find(candidate => candidate.id === item.candidateId)?.title} · ${item.reason}`}</p>
          </li>)}</ol>
        </details>}
      </>}
    </div>
  </dialog>;
}
