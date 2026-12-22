import { lazy, Suspense, useEffect, useRef } from "react";
import type { Notebook, Workspace } from "../../../packages/contracts/src/trip-notebook.ts";
import type { Trip } from "@travelmaster/contracts";
import { WorkspaceBookingForm } from "./workspace-booking-form.tsx";
import { WorkspaceActivity } from "./workspace-activity.tsx";
import { WorkspaceChecklist } from "./workspace-checklist.tsx";
import { WorkspaceConsumption } from "./workspace-consumption.tsx";
import type { WorkspaceClient } from "./workspace-client.ts";
import { WorkspaceReceipts } from "./workspace-receipts.tsx";
import "./workspace-panels.css";

const WorkspaceMap = lazy(() => import("./workspace-map.tsx").then(module => ({ default: module.WorkspaceMap })));
export type WorkspacePanel = {
  kind: "checklist" | "map" | "activity" | "receipts" | "booking" | "consumption";
  id?: string;
  linkedActivity?: string;
  daily?: boolean;
  gmail?: boolean;
  file?: File;
};

type Props = {
  panel: WorkspacePanel; trip: Trip; today: string; workspace: Workspace; notebook: Notebook; client: WorkspaceClient;
  save(notebook: Notebook): Promise<void>; initialize(): Promise<void>; refresh(): Promise<void>;
  open(panel: WorkspacePanel): void; close(): void;
};

export function WorkspacePanelDialog({ panel, trip, today, workspace, notebook, client, save, initialize, refresh, open, close }: Props) {
  const tripId = trip.id;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const openActivity = (id: string) => open({ kind: "activity", id });
  const activity = panel.kind === "activity" && notebook.events.find(item => item.id === panel.id);
  const title = panel.kind === "map" ? "行程地图" : panel.kind === "checklist" ? "旅行清单" : panel.kind === "consumption" ? "个人总结" :
    panel.kind === "booking" ? "添加预约" : panel.kind === "receipts" ? (panel.daily ? "拍照记账" : panel.gmail ? "从 Gmail 导入" : "导入票据") : activity ? activity.title : "行程详情";

  return <dialog ref={dialog} aria-labelledby="workspace-panel-title" className={"work-dialog" + (panel.kind === "map" ? " wide" : "")} onClose={close}>
    <header><h2 id="workspace-panel-title">{title}</h2><button type="button" className="secondary" onClick={close}>关闭</button></header>
    <main>
      {panel.kind === "checklist" && <WorkspaceChecklist key={panel.id ?? panel.linkedActivity ?? "list"} workspace={workspace} notebook={notebook}
        initialId={panel.id} linkedActivity={panel.linkedActivity} save={save} openActivity={openActivity} />}
      {panel.kind === "map" && <Suspense fallback={<p role="status">正在加载地图…</p>}><WorkspaceMap notebook={notebook} openActivity={openActivity} /></Suspense>}
      {panel.kind === "consumption" && <WorkspaceConsumption trip={trip} today={today} client={client} />}
      {panel.kind === "activity" && (activity ? <WorkspaceActivity key={activity.id} activity={activity} workspace={workspace} notebook={notebook}
        tripId={tripId} today={today} client={client} save={save} refresh={refresh}
        openChecklist={linkedActivity => open({ kind: "checklist", linkedActivity })}
        openReceipt={linkedActivity => open({ kind: "receipts", linkedActivity })} /> : <p>这项行程已经移除。</p>)}
      {panel.kind === "booking" && workspace.actor.role !== "viewer" && <WorkspaceBookingForm notebook={notebook} save={save} done={openActivity} />}
      {panel.kind === "receipts" && workspace.actor.role !== "viewer" && <WorkspaceReceipts key={panel.linkedActivity ?? (panel.daily ? "daily" : "receipt")}
        workspace={workspace} notebook={notebook} client={client} tripId={tripId} today={today} initialActivity={panel.linkedActivity}
        initialFile={panel.file} daily={panel.daily} gmail={panel.gmail} initialize={initialize} refresh={refresh} done={id => id ? openActivity(id) : close()} />}
    </main>
  </dialog>;
}
