import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Trip } from "@travelmaster/contracts";
import type { DecisionList } from "../../../packages/contracts/src/decisions.ts";
import { DecisionDialog } from "./decision-dialog.tsx";
import type { DecisionEntry } from "./decision-dialog.tsx";
import { createDecisionClient } from "./decision-client.ts";
import type { TripClient } from "./client.ts";
import { TripForm } from "./trip-form.tsx";
import { ItineraryImportDialog } from "./itinerary-import-dialog.tsx";
import type { ImportResult } from "./itinerary-import-dialog.tsx";
import type { ImportedActivity, ImportRange } from "./itinerary-import.ts";
import { notebookDocument } from "./notebook-template.ts";
import "./notebook-workspace.css";

const liveDecisions = createDecisionClient();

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
  const [creating, setCreating] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [importRange, setImportRange] = useState<ImportRange>();
  const [decisionEntry, setDecisionEntry] = useState<DecisionEntry>();
  const [decisionList, setDecisionList] = useState<{ tripId: string; list: DecisionList }>();
  const [decisionError, setDecisionError] = useState<{ tripId: string; message: string }>();
  const frame = useRef<HTMLIFrameElement>(null);
  const sequence = useRef(0);
  const trip = trips?.find(t => t.id === selected);
  const tripId = trip?.id;
  const decisionClient = useLiveDecisions ? liveDecisions : client.decisions;
  const hasDecisions = !!decisionClient;
  const shared = decisionList?.tripId === tripId ? decisionList?.list : undefined;
  const canManageMembers = !!renderMembers && (shared?.role ?? trip?.role) === "owner";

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

  useEffect(syncFrame, [syncFrame]);
  useEffect(() => {
    const controller = new AbortController();
    client.list(controller.signal).then(value => {setTrips(value);setSelected(value[0]?.id ?? "");}, (error: Error) => {
      if (!controller.signal.aborted) setLoadError(error.message);
    });
    return () => controller.abort();
  }, [client]);
  useEffect(() => {
    function message(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== location.origin) return;
      if (event.data?.type === "travelmaster-create" && canCreate) setCreating(true);
      if (event.data?.type === "travelmaster-select" && trips?.some(t => t.id === event.data.id)) {
        setImportRange(undefined);
        setDecisionEntry(undefined);
        setShowMembers(false);
        setSelected(event.data.id);
      }
      if (event.data?.type === "travelmaster-members" && canManageMembers && trip?.id === event.data.id) setShowMembers(true);
      if (event.data?.type === "travelmaster-decision" && hasDecisions && trip && trip.id === event.data.id) {
        const entry = event.data.entry;
        if (typeof entry?.id === "string" || entry?.draft?.candidate) setDecisionEntry(entry);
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
  }, [trip, trips, canCreate, hasDecisions, canManageMembers]);
  const document = useMemo(() => trip && notebookDocument(trip, trips ?? [], hasDecisions, canManageMembers), [trip, trips, hasDecisions, canManageMembers]);
  const error = decisionError?.tripId === tripId ? decisionError?.message : undefined;
  return <>
    {loadError && <p role="alert">{loadError}</p>}
    {!trips && !loadError && <p role="status">正在加载旅行…</p>}
    {error && <p role="status">共同决定同步失败。{error} <button onClick={() => void loadDecisions()}>重试</button></p>}
    {document && <iframe ref={frame} className="notebook-frame" title="旅行手记" srcDoc={document} onLoad={syncFrame} />}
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
    {trips?.length === 0 && <section className="empty-workspace"><h1>我的旅行</h1><p>暂无可查看的旅行。</p>{canCreate && <button onClick={() => setCreating(true)}>＋ 新建旅行</button>}</section>}
    {creating && <div className="create-backdrop"><section className="create-dialog" role="dialog" aria-modal="true" aria-labelledby="trip-create"><header><h2 id="trip-create">新建旅行</h2><button type="button" onClick={() => setCreating(false)} aria-label="关闭">×</button></header><TripForm onSave={async input => {
      const trip = await client.create(input);
      setTrips(current => [trip, ...(current ?? [])]);setSelected(trip.id);setCreating(false);
    }} /></section></div>}
  </>;
}

