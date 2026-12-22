import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Trip } from "@travelmaster/contracts";
import type { Notebook } from "../../../packages/contracts/src/trip-notebook.ts";
import { createWorkspaceClient } from "./workspace-client.ts";
import { useSharedNotebook } from "./use-shared-notebook.ts";
import { agenda, forgetLegacyNotebook, importLegacyNotebook, markLegacyMigrated, readLegacyNotebook } from "./workspace-data.ts";
import type { WorkspacePanel } from "./workspace-panels.tsx";
import type { DecisionList } from "../../../packages/contracts/src/decisions.ts";
import { DecisionDialog } from "./decision-dialog.tsx";
import type { DecisionEntry } from "./decision-dialog.tsx";
import { createDecisionClient } from "./decision-client.ts";
import type { TripClient } from "./client.ts";
import { TripDeleteDialog } from "./trip-delete-dialog.tsx";
import { TripForm } from "./trip-form.tsx";
import { ItineraryImportDialog } from "./itinerary-import-dialog.tsx";
import type { ImportResult } from "./itinerary-import-dialog.tsx";
import type { ImportedActivity, ImportRange } from "./itinerary-import.ts";
import { notebookDocument } from "./notebook-template.ts";
import "./notebook-workspace.css";

const WalletDialog = lazy(() => import("./wallet-dialog.tsx").then(module => ({ default: module.WalletDialog })));
const WorkspacePanelDialog = lazy(() => import("./workspace-panels.tsx").then(module => ({ default: module.WorkspacePanelDialog })));

const liveDecisions = createDecisionClient();
const liveWorkspace = createWorkspaceClient();

function MembersDialog({ children, onClose }: { children: ReactNode; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="itinerary-import decision-dialog" aria-labelledby="members-title" onClose={onClose}>
    <header className="itinerary-import-header"><h2 id="members-title">管理同行成员</h2><button type="button" onClick={onClose}>关闭</button></header>
    <div className="itinerary-import-content">{children}</div>
  </dialog>;
}

export function TripWorkspace({ client, canCreate, useLiveDecisions = false, renderMembers }: {
  client: TripClient; canCreate: boolean; useLiveDecisions?: boolean; renderMembers?(tripId: string): ReactNode;
}) {
  const [trips, setTrips] = useState<Trip[]>();
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState("");
  const [wallet, setWallet] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [panel, setPanel] = useState<WorkspacePanel>();
  const [now, setNow] = useState(() => new Date());
  const [legacyDone, setLegacyDone] = useState<string>();
  const [showMembers, setShowMembers] = useState(false);
  const [importRange, setImportRange] = useState<ImportRange>();
  const [decisionEntry, setDecisionEntry] = useState<DecisionEntry>();
  const [decisionList, setDecisionList] = useState<{ tripId: string; list: DecisionList }>();
  const [decisionError, setDecisionError] = useState<{ tripId: string; message: string }>();
  const frame = useRef<HTMLIFrameElement>(null);
  const sequence = useRef(0);
  const trip = trips?.find(t => t.id === selected);
  const tripId = trip?.id;
  const workspaceClient = useLiveDecisions ? liveWorkspace : client.workspace;
  const hasWorkspace = !!workspaceClient;
  const notebookState = useSharedNotebook(trip, workspaceClient);
  const { workspace, notebook, save: saveNotebook, refresh: refreshNotebook } = notebookState;
  const deleteTrip = workspaceClient?.deleteTrip ?? client.deleteTrip;
  const canDeleteTrip = !!deleteTrip && (workspace?.actor.role ?? trip?.role) === "owner";
  const legacy = useMemo(() => hasWorkspace && trip && legacyDone !== trip.id && readLegacyNotebook(trip), [hasWorkspace, trip, legacyDone]);
  const itineraryAgenda = useMemo(() => trip && notebook && workspace && agenda(notebook, trip.timeZone, workspace.actor.id, now),
    [trip, notebook, workspace, now]);
  const decisionClient = useLiveDecisions ? liveDecisions : client.decisions;
  const hasDecisions = !!decisionClient;
  const shared = decisionList?.tripId === tripId ? decisionList?.list : undefined;
  const canManageMembers = !!renderMembers && (shared?.role ?? trip?.role) === "owner";

  const switchTrip = useCallback((id: string) => {
    setImportRange(undefined);
    setDecisionEntry(undefined);
    setShowMembers(false);
    setConfirmDelete(false);
    setPanel(undefined);
    setWallet(false);
    setSelected(id);
  }, []);

  const loadDecisions = useCallback(async (signal?: AbortSignal) => {
    if (!tripId || !decisionClient) return;
    const request = ++sequence.current;
    try {
      const list = await decisionClient.list(tripId, signal);
      if (request === sequence.current) {
        setDecisionList({ tripId, list });
        setDecisionError(undefined);
      }
    } catch (failure) {
      if (request === sequence.current && !signal?.aborted) {
        setDecisionError({ tripId, message: failure instanceof Error ? failure.message : "暂时无法同步共同决定。" });
        if (failure instanceof Error && "status" in failure && [401, 403, 404].includes(Number(failure.status))) {
          setDecisionList(undefined);
          setDecisionEntry(undefined);
        }
      }
    }
  }, [decisionClient, tripId]);

  useEffect(() => {
    if (!tripId || !decisionClient) return;
    const controller = new AbortController();
    const refresh = () => { if (window.document.visibilityState === "visible") void loadDecisions(controller.signal); };
    void loadDecisions(controller.signal);
    const timer = window.setInterval(refresh, 8000);
    window.document.addEventListener("visibilitychange", refresh);
    return () => {
      sequence.current++;
      controller.abort();
      window.clearInterval(timer);
      window.document.removeEventListener("visibilitychange", refresh);
    };
  }, [decisionClient, loadDecisions, tripId]);

  const syncFrame = useCallback(() => {
    if (!tripId || !hasDecisions) return;
    frame.current?.contentWindow?.postMessage({
      type: "travelmaster-decisions", id: tripId, decisions: shared?.decisions ?? [],
    }, location.origin);
  }, [hasDecisions, shared, tripId]);

  const syncNotebookFrame = useCallback(() => {
    if (!tripId || !workspace || !notebook || !itineraryAgenda || notebookState.saving) return;
    frame.current?.contentWindow?.postMessage({
      type: "travelmaster-workspace-data", id: tripId, notebook, role: workspace.actor.role,
      attachedIds: workspace.receipts.map(receipt => receipt.activityId).filter(Boolean), agenda: itineraryAgenda,
    }, location.origin);
  }, [tripId, workspace, notebook, itineraryAgenda, notebookState.saving]);

  useEffect(syncFrame, [syncFrame]);
  useEffect(syncNotebookFrame, [syncNotebookFrame]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    client.list(controller.signal).then(value => {setTrips(value);setSelected(value[0]?.id ?? "");}, (error: Error) => {
      if (!controller.signal.aborted) setLoadError(error.message);
    });
    return () => controller.abort();
  }, [client]);
  useEffect(() => {
    if (notebookState.errorStatus !== 404 || !tripId) return;
    const controller = new AbortController();
    void client.list(controller.signal).then(next => {
      if (controller.signal.aborted || next.some(item => item.id === tripId)) return;
      setTrips(next);
      switchTrip(next[0]?.id ?? "");
    }).catch(() => undefined);
    return () => controller.abort();
  }, [client, tripId, notebookState.errorStatus, switchTrip]);

  useEffect(() => {
    function message(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== location.origin) return;
      if (event.data?.type === "travelmaster-wallet" && trip && trip.id === event.data.id) setWallet(true);
      if (event.data?.type === "travelmaster-create" && canCreate) setCreating(true);
      if (event.data?.type === "travelmaster-select" && trips?.some(t => t.id === event.data.id)) {
        switchTrip(event.data.id);
      }
      if (event.data?.type === "travelmaster-delete-trip" && canDeleteTrip &&
          trip?.id === event.data.id) setConfirmDelete(true);
      if (event.data?.type === "travelmaster-members" && canManageMembers && trip?.id === event.data.id) setShowMembers(true);
      if (event.data?.type === "travelmaster-decision" && hasDecisions && trip && trip.id === event.data.id) {
        const entry = event.data.entry;
        if (typeof entry?.id === "string" || entry?.draft?.candidate) setDecisionEntry(entry);
      }
      if (hasWorkspace && workspace && notebook && trip?.id === event.data?.id) {
        if (event.data.type === "travelmaster-notebook-edit" && workspace.actor.role !== "viewer") {
          const { previous, notebook: edited } = event.data;
          if (previous?.events && edited?.events) void saveNotebook(previous, edited).catch(() => undefined);
        }
        if (event.data.type === "travelmaster-workspace-open") {
          const kind = event.data.panel;
          const id = typeof event.data.recordId === "string" ? event.data.recordId : undefined;
          if (kind === "wallet") setWallet(true);
          if (kind === "activity" || kind === "checklist" || kind === "map" || kind === "consumption") setPanel({ kind, id });
          if (kind === "receipts" && workspace.actor.role !== "viewer") setPanel({ kind, daily: id === "daily", gmail: id === "gmail" });
          if (kind === "booking" && workspace.actor.role !== "viewer") setPanel({ kind });
        }
      }
      if (event.data?.type === "travelmaster-import" && trip && trip.role !== "viewer" && trip.id === event.data.id) {
        const range = event.data.range;
        if (typeof range?.start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(range.start) &&
            Number.isFinite(Date.parse(range.start)) && Number.isInteger(range.length) && range.length > 0) {
          setImportRange({ start: range.start, length: range.length });
        }
      }
    }
    window.addEventListener("message", message);
    return () => window.removeEventListener("message", message);
  }, [trip, trips, canCreate, hasDecisions, canManageMembers, hasWorkspace, workspace, notebook, saveNotebook, canDeleteTrip, switchTrip]);
  const document = useMemo(() => trip && notebookDocument(trip, trips ?? [], hasDecisions, canManageMembers, hasWorkspace, canDeleteTrip), [trip, trips, hasDecisions, canManageMembers, hasWorkspace, canDeleteTrip]);
  const error = decisionError?.tripId === tripId ? decisionError?.message : undefined;
  const showMigration = !!(legacy && trip && workspace && notebook && workspace.actor.role !== "viewer");
  function exportRejected() {
    if (!notebookState.rejected) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(notebookState.rejected, null, 2)], { type: "application/json" }));
    const link = window.document.createElement("a");
    link.href = url;
    link.download = "未同步的旅行手记.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <>
    {loadError && <p role="alert">{loadError}</p>}
    {!trips && !loadError && <p role="status">正在加载旅行…</p>}
    {error && <p role="status">共同决定同步失败。{error} <button onClick={() => void loadDecisions()}>重试</button></p>}
    {hasWorkspace && trip && !workspace && !notebookState.error && <p role="status">正在同步旅行手记…</p>}
    {notebookState.error && <div className="workspace-sync" role="alert"><p>{notebookState.error}</p>
      <button type="button" className="secondary" onClick={() => void refreshNotebook()}>重新同步</button>
      {notebookState.rejected && <button type="button" className="secondary" onClick={exportRejected}>导出本次修改</button>}</div>}
    {showMigration && trip && workspace && notebook && <div className="workspace-sync">
      <p>这台设备有旧版行程和账目。导入后，旅行成员可以一起查看。</p>
      <button type="button" disabled={!!notebookState.saving} onClick={() => void saveNotebook(notebook,
        importLegacyNotebook(trip, legacy, notebook, !!workspace.notebook)).then(() => { markLegacyMigrated(trip.id); setLegacyDone(trip.id); }, () => undefined)}>导入到共享旅行</button>
      <button type="button" className="secondary" onClick={() => setLegacyDone(trip.id)}>稍后</button>
    </div>}
    {document && (!hasWorkspace || workspace) && <iframe ref={frame} className="notebook-frame" title="旅行手记" srcDoc={document} onLoad={() => {
      syncFrame(); syncNotebookFrame();
    }} />}
    {wallet && <Suspense fallback={<p role="status">正在加载制票工具…</p>}>
      <WalletDialog client={workspaceClient ?? liveWorkspace} close={() => setWallet(false)}
        attach={workspace && workspace.actor.role !== "viewer" ? file => {
          setWallet(false); setPanel({ kind: "receipts", file });
        } : undefined} />
    </Suspense>}
    {trip && panel && workspace && notebook && workspaceClient && itineraryAgenda && <Suspense fallback={<p role="status">正在加载…</p>}><WorkspacePanelDialog
      key={trip.id} panel={panel} trip={trip} today={itineraryAgenda.date} workspace={workspace} notebook={notebook}
      client={workspaceClient} save={next => saveNotebook(notebook, next)}
      initialize={async () => { if (!workspace.notebook) await saveNotebook(notebook, notebook); }}
      refresh={refreshNotebook} open={setPanel} close={() => setPanel(undefined)} /></Suspense>}
    {trip && deleteTrip && canDeleteTrip && confirmDelete && <TripDeleteDialog key={trip.id} name={trip.name}
      onClose={() => setConfirmDelete(false)} onDelete={async () => {
        await deleteTrip(trip.id, trip.name.trim());
        const next = (trips ?? []).filter(item => item.id !== trip.id);
        forgetLegacyNotebook(trip.id);
        setTrips(next);
        switchTrip(next[0]?.id ?? "");
      }} />}
    {trip && renderMembers && canManageMembers && showMembers && <MembersDialog onClose={() => setShowMembers(false)}>{renderMembers(trip.id)}</MembersDialog>}
    {trip && decisionEntry && decisionClient && <DecisionDialog trip={shared ? { ...trip, role: shared.role } : trip}
      entry={decisionEntry} client={decisionClient} onChange={() => void loadDecisions()} onClose={() => setDecisionEntry(undefined)} />}
    {trip && importRange && <ItineraryImportDialog tripName={trip.name} range={importRange}
      onClose={() => setImportRange(undefined)} onImport={rows => {
        const notebook = frame.current?.contentWindow as (Window & {
          travelmasterImport?: (rows: ImportedActivity[]) => ImportResult;
        }) | null;
        if (!notebook?.travelmasterImport) throw new Error("行程页已刷新，请重新打开导入窗口。");
        return notebook.travelmasterImport(rows);
      }} />}
    {trips?.length === 0 && <section className="empty-workspace"><h1>我的旅行</h1><p>暂无可查看的旅行。</p><button type="button" onClick={() => setWallet(true)}>钱包制票</button>{" "}{canCreate && <button onClick={() => setCreating(true)}>＋ 新建旅行</button>}</section>}
    {creating && <div className="create-backdrop"><section className="create-dialog" role="dialog" aria-modal="true" aria-labelledby="trip-create"><header><h2 id="trip-create">新建旅行</h2><button type="button" onClick={() => setCreating(false)} aria-label="关闭">×</button></header><TripForm onSave={async input => {
      const trip = await client.create(input);
      setTrips(current => [trip, ...(current ?? [])]);setSelected(trip.id);setCreating(false);
    }} /></section></div>}
  </>;
}

