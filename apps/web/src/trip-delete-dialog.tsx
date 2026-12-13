import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

export function TripDeleteDialog({ name, onDelete, onClose }: {
  name: string; onDelete(): Promise<void>; onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [issue, setIssue] = useState("");
  const matchesName = confirmation.trim() === name.trim();
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (deleting || !matchesName) return;
    setDeleting(true);
    setIssue("");
    try { await onDelete(); }
    catch (error) { setIssue(error instanceof Error ? error.message : "暂时无法删除旅行。"); }
    finally { setDeleting(false); }
  }

  return <dialog ref={dialog} className="itinerary-import decision-dialog" aria-labelledby="delete-trip-title"
    onCancel={event => { event.preventDefault(); if (!deleting) onClose(); }}>
    <header className="itinerary-import-header"><h2 id="delete-trip-title">删除旅行</h2></header>
    <form className="itinerary-import-content trip-delete-form" onSubmit={submit}>
      <p>删除「{name}」会移除所有同行成员在这趟旅行中的行程、预约、凭证、清单、共同决定、账目和个人计数。此操作无法在 Travel Master 恢复。</p>
      <label>输入旅行名称确认<input value={confirmation} onChange={event => setConfirmation(event.target.value)}
        disabled={deleting} autoFocus autoComplete="off" /></label>
      {issue && <p role="alert">{issue}</p>}
      <div className="work-actions">
        <button type="button" className="secondary" disabled={deleting} onClick={onClose}>取消</button>
        <button disabled={deleting || !matchesName}>{deleting ? "正在删除…" : "永久删除旅行"}</button>
      </div>
    </form>
  </dialog>;
}
