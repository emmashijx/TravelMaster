import { useEffect, useMemo, useRef, useState } from "react";
import type { Trip } from "@travelmaster/contracts";
import type { TripClient } from "./client.ts";
import { TripForm } from "./trip-form.tsx";
import { notebookDocument } from "./notebook-template.ts";
import "./notebook-workspace.css";

export function TripWorkspace({ client, canCreate }: { client: TripClient; canCreate: boolean }) {
  const [trips, setTrips] = useState<Trip[]>();
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState("");
  const [creating, setCreating] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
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
      if (event.data?.type === "travelmaster-select" && trips?.some(t => t.id === event.data.id)) setSelected(event.data.id);
    }
    window.addEventListener("message", message);
    return () => window.removeEventListener("message", message);
  }, [trips, canCreate]);
  const trip = trips?.find(t => t.id === selected);
  const document = useMemo(() => trip && notebookDocument(trip, trips ?? []), [trip, trips]);
  return <>
    {loadError && <p role="alert">{loadError}</p>}
    {!trips && !loadError && <p role="status">正在加载旅行…</p>}
    {document && <iframe ref={frame} className="notebook-frame" title="旅行手记" srcDoc={document} />}
    {trips?.length === 0 && <section className="empty-workspace"><h1>我的旅行</h1><p>暂无可查看的旅行。</p>{canCreate && <button onClick={() => setCreating(true)}>＋ 新建旅行</button>}</section>}
    {creating && <div className="create-backdrop"><section className="create-dialog" role="dialog" aria-modal="true" aria-labelledby="trip-create"><header><h2 id="trip-create">新建旅行</h2><button type="button" onClick={() => setCreating(false)} aria-label="关闭">×</button></header><TripForm onSave={async input => {
      const trip = await client.create(input);
      setTrips(current => [trip, ...(current ?? [])]);setSelected(trip.id);setCreating(false);
    }} /></section></div>}
  </>;
}

