import { useEffect, useMemo, useRef, useState } from "react";
import type { Trip } from "@travelmaster/contracts";
import type { TripClient } from "./client.ts";
import { TripForm } from "./trip-form.tsx";
import { ItineraryImportDialog } from "./itinerary-import-dialog.tsx";
import type { ImportResult } from "./itinerary-import-dialog.tsx";
import type { ImportedActivity, ImportRange } from "./itinerary-import.ts";
import { notebookDocument } from "./notebook-template.ts";
import "./notebook-workspace.css";

export function TripWorkspace({ client, canCreate }: { client: TripClient; canCreate: boolean }) {
  const [trips, setTrips] = useState<Trip[]>();
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState("");
  const [creating, setCreating] = useState(false);
  const [importRange, setImportRange] = useState<ImportRange>();
  const frame = useRef<HTMLIFrameElement>(null);
  const trip = trips?.find(t => t.id === selected);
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
        setSelected(event.data.id);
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
  }, [trip, trips, canCreate]);
  const document = useMemo(() => trip && notebookDocument(trip, trips ?? []), [trip, trips]);
  return <>
    {loadError && <p role="alert">{loadError}</p>}
    {!trips && !loadError && <p role="status">正在加载旅行…</p>}
    {document && <iframe ref={frame} className="notebook-frame" title="旅行手记" srcDoc={document} />}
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

