import { useState } from "react";
import type { FormEvent } from "react";
import type { Notebook, Task, Workspace } from "../../../packages/contracts/src/trip-notebook.ts";

const templates = [
  { label: "出发前", team: ["确认住宿及入住方式", "核对交通和景点预约"], individual: ["检查证件有效期", "保存电子票和离线地图"] },
  { label: "打包", team: [], individual: ["带好证件", "准备充电器和转换插头", "准备常用药品"] },
  { label: "当天出门前", team: ["确认集合地点和出发时间"], individual: ["携带当天票据", "检查手机电量"] },
];

export function newTask(title = "", activityId: string | null = null): Task {
  return { id: crypto.randomUUID(), title, deadline: "", assigneeId: null, activityId, mode: "team", done: false, checkedBy: [] };
}

type Props = {
  workspace: Workspace; notebook: Notebook; initialId?: string; linkedActivity?: string;
  save(notebook: Notebook): Promise<void>; openActivity(id: string): void;
};

export function WorkspaceChecklist({ workspace, notebook, initialId, linkedActivity, save, openActivity }: Props) {
  const canEdit = workspace.actor.role !== "viewer";
  const [filter, setFilter] = useState<"mine" | "all">(initialId ? "all" : "mine");
  const [draft, setDraft] = useState<Task | null>(() => linkedActivity
    ? newTask(notebook.events.find(event => event.id === linkedActivity)?.title ?? "", linkedActivity) : null);
  const [template, setTemplate] = useState("");
  const [issue, setIssue] = useState("");
  const [pending, setPending] = useState(false);
  const names = new Map(workspace.members.map(member => [member.id, member.name]));
  const activities = new Map(notebook.events.map(event => [event.id, event.title]));
  const actor = workspace.actor.id;
  const doneForMe = (task: Task) => task.mode === "team" ? task.done : task.checkedBy.includes(actor);
  const mine = (task: Task) => task.mode === "individual" || task.assigneeId === actor;
  const tasks = (filter === "mine" ? notebook.tasks.filter(mine) : notebook.tasks).slice().sort((left, right) =>
    Number(doneForMe(left)) - Number(doneForMe(right)) || (left.deadline || "9999").localeCompare(right.deadline || "9999"));

  async function saveTasks(update: Task[]) {
    setIssue("");
    setPending(true);
    try {
      await save({ ...notebook, tasks: update });
      return true;
    } catch (error) {
      setIssue(error instanceof Error ? error.message : "暂时无法保存清单。");
      return false;
    } finally { setPending(false); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft?.title.trim()) return;
    const edited = { ...draft, title: draft.title.trim() };
    const updated = notebook.tasks.some(task => task.id === edited.id)
      ? notebook.tasks.map(task => task.id === edited.id ? edited : task) : [...notebook.tasks, edited];
    if (await saveTasks(updated)) { setDraft(null); setFilter("all"); }
  }

  function toggle(task: Task, checked: boolean) {
    const edited = task.mode === "team" ? { ...task, done: checked } :
      { ...task, checkedBy: checked ? [...new Set([...task.checkedBy, actor])] : task.checkedBy.filter(id => id !== actor) };
    void saveTasks(notebook.tasks.map(other => other.id === task.id ? edited : other));
  }

  async function copyTemplate() {
    const selected = templates.find(item => item.label === template);
    if (!selected) return;
    const additions = [
      ...selected.team.map(title => newTask(title)),
      ...selected.individual.map(title => ({ ...newTask(title), mode: "individual" as const })),
    ].filter(item => !notebook.tasks.some(task => task.title === item.title && task.mode === item.mode));
    if (!additions.length) { setIssue("这份模板的事项都在清单里了。"); return; }
    if (await saveTasks([...notebook.tasks, ...additions])) { setFilter("all"); setTemplate(""); }
  }

  return <div className="workspace-checklist">
    <div className="work-actions">
      <button type="button" aria-pressed={filter === "mine"} className={filter === "mine" ? "" : "secondary"} onClick={() => setFilter("mine")}>我的待办 ({notebook.tasks.filter(task => mine(task) && !doneForMe(task)).length})</button>
      <button type="button" aria-pressed={filter === "all"} className={filter === "all" ? "" : "secondary"} onClick={() => setFilter("all")}>全部待办 ({notebook.tasks.length})</button>
      {canEdit && <button type="button" onClick={() => setDraft(newTask())}>添加待办</button>}
    </div>
    {canEdit && templates.length > 0 && <div className="work-actions work-template">
      <label>清单模板 <select value={template} onChange={event => setTemplate(event.target.value)}>
        <option value="">选择模板</option>{templates.map(item => <option key={item.label}>{item.label}</option>)}
      </select></label>
      <button type="button" className="secondary" disabled={!template || pending} onClick={() => void copyTemplate()}>添加模板</button>
    </div>}
    {draft && <form className="work-form" onSubmit={submit}>
      <label>事项<input required maxLength={120} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
      <div className="work-two">
        <label>勾选方式<select value={draft.mode} disabled={draft.checkedBy.length > 0} onChange={event => setDraft({
          ...draft, mode: event.target.value as Task["mode"], done: false, assigneeId: null,
        })}><option value="team">全队一次</option><option value="individual">每人一次</option></select></label>
        <label>截止日<input type="date" value={draft.deadline} onChange={event => setDraft({ ...draft, deadline: event.target.value })} /></label>
        {draft.mode === "team" && <label>负责人<select value={draft.assigneeId ?? ""} onChange={event => setDraft({ ...draft, assigneeId: event.target.value || null })}>
          <option value="">未分配</option>
          {workspace.members.filter(member => member.role !== "viewer" || member.id === draft.assigneeId).map(member =>
            <option key={member.id} value={member.id}>{member.name}</option>)}
        </select></label>}
        <label>关联行程<select value={draft.activityId ?? ""} onChange={event => setDraft({ ...draft, activityId: event.target.value || null })}>
          <option value="">独立待办</option>{notebook.events.map(activity => <option key={activity.id} value={activity.id}>{activity.title}</option>)}
        </select></label>
      </div>
      <div className="work-actions"><button disabled={pending}>保存待办</button><button type="button" className="secondary" onClick={() => setDraft(null)}>取消</button></div>
    </form>}
    {issue && <p role="alert">{issue}</p>}
    {!tasks.length && <p>{filter === "mine" ? "目前没有分给你的待办。" : "这趟旅行还没有待办。"}</p>}
    <ul className="work-list">
      {tasks.map(task => {
        const activeMembers = workspace.members.filter(member => member.role !== "viewer");
        const completed = activeMembers.filter(member => task.checkedBy.includes(member.id));
        const activity = task.activityId && activities.get(task.activityId);
        return <li key={task.id} className={initialId === task.id ? "work-highlight" : undefined}>
          <label className="work-check"><input type="checkbox" checked={doneForMe(task)} disabled={!canEdit || pending} onChange={event => toggle(task, event.target.checked)} /><strong>{task.title}</strong></label>
          <div className="work-meta">
            {task.mode === "team" ? <span>{task.assigneeId ? names.get(task.assigneeId) ?? "原成员" : "未分配"}</span>
              : <span title={completed.map(member => member.name).join("、")}>{completed.length}/{activeMembers.length} 已完成</span>}
            {task.deadline && <time dateTime={task.deadline}>{task.deadline} 截止</time>}
            {activity && task.activityId && <button type="button" className="work-link" onClick={() => openActivity(task.activityId!)}>{activity}</button>}
          </div>
          {canEdit && <div className="work-actions"><button type="button" className="secondary" disabled={pending} onClick={() => setDraft(task)}>编辑</button>
            <button type="button" className="work-link" disabled={pending} onClick={() => {
              if (window.confirm("删除这个待办？")) void saveTasks(notebook.tasks.filter(other => other.id !== task.id));
            }}>删除</button></div>}
        </li>;
      })}
    </ul>
  </div>;
}
