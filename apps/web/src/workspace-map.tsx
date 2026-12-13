import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { dateAfter } from "../../../packages/contracts/src/trip-notebook.ts";
import type { Activity, Notebook } from "../../../packages/contracts/src/trip-notebook.ts";

type Point = NonNullable<Activity["place"]>;
type Mark = { point: Point; key: string; label: string; selected: boolean };
const attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

function MapCanvas({ marks, onChoose, onPin, mapLabel }: {
  marks: Mark[]; onChoose(key: string): void; onPin?(lat: number, lng: number): void; mapLabel: string;
}) {
  const [tileIssue, setTileIssue] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>(undefined);
  const layers = useRef<L.LayerGroup>(undefined);
  const choose = useRef(onChoose), pin = useRef(onPin);
  choose.current = onChoose;
  pin.current = onPin;

  useEffect(() => {
    if (!host.current) return;
    const instance = L.map(host.current, { scrollWheelZoom: false }).setView([25, 15], 2);
    const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution, maxZoom: 19, referrerPolicy: "strict-origin",
    });
    let loadedTile = false;
    tiles.on("tileload", () => { loadedTile = true; setTileIssue(false); });
    tiles.on("tileerror", () => { if (!loadedTile) setTileIssue(true); });
    tiles.addTo(instance);
    map.current = instance;
    layers.current = L.layerGroup().addTo(instance);
    const resize = new ResizeObserver(() => instance.invalidateSize());
    resize.observe(host.current);
    instance.on("click", event => pin.current?.(event.latlng.lat, L.Util.wrapNum(event.latlng.lng, [-180, 180])));
    return () => { resize.disconnect(); instance.remove(); map.current = undefined; layers.current = undefined; };
  }, []);

  const coordinates = marks.map(item => item.key).join("|");
  useEffect(() => {
    const instance = map.current;
    if (!instance || !marks.length) return;
    const points = marks.map(item => [item.point.lat, item.point.lng] as L.LatLngTuple);
    if (points.length === 1) instance.setView(points[0], onPin ? 13 : 14);
    else instance.fitBounds(points, { padding: [32, 32], maxZoom: 15 });
  // Selection should leave the current viewport in place.
  }, [coordinates, onPin !== undefined]);

  useEffect(() => {
    const group = layers.current;
    if (!group) return;
    group.clearLayers();
    for (const mark of marks) {
      const marker = L.marker([mark.point.lat, mark.point.lng], {
        title: mark.label, alt: mark.label, keyboard: true,
        icon: L.divIcon({ className: mark.selected ? "work-marker selected" : "work-marker", iconSize: [20, 20], iconAnchor: [10, 10] }),
      }).on("click", () => choose.current(mark.key));
      const text = document.createElement("span");
      text.textContent = mark.label;
      marker.bindTooltip(text, { direction: "top", offset: [0, -10], permanent: !onPin }).addTo(group);
    }
  }, [marks, onPin]);

  return <>
    <div ref={host} className={"work-map-canvas" + (onPin ? " picking" : "")} aria-label={mapLabel} role="region" />
    {tileIssue && <p role="status">底图暂时不可用，行程日期和地点仍可查看。</p>}
  </>;
}

function keyOf(point: Point) { return point.lat.toFixed(5) + "," + point.lng.toFixed(5); }

export function WorkspaceMap({ notebook, openActivity }: { notebook: Notebook; openActivity(id: string): void }) {
  const [day, setDay] = useState("");
  const [selected, setSelected] = useState("");
  const entries = useMemo(() => notebook.events.filter(event => event.day < notebook.length).map(event => ({
    event, date: dateAfter(notebook.start, event.day),
  })).sort((left, right) => left.date.localeCompare(right.date) || left.event.time.localeCompare(right.event.time)), [notebook]);
  const visible = day ? entries.filter(item => item.date <= day && (item.event.endDate || item.date) >= day) : entries;
  const groups = new Map<string, { point: Point; visits: { id: string; title: string; date: string; endDate?: string; kind: string }[] }>();
  for (const { event, date } of visible) {
    for (const [point, kind] of [[event.place, event.slot === "交通" ? "出发" : ""], [event.arrival, "到达"]] as const) {
      if (!point) continue;
      const key = keyOf(point);
      const group = groups.get(key) ?? { point, visits: [] };
      group.visits.push({ id: event.id, title: event.title, date: kind === "到达" ? event.endDate || date : date,
        endDate: event.slot === "住宿" ? event.endDate : undefined, kind });
      groups.set(key, group);
    }
  }
  const marks = [...groups].map(([key, { point, visits }]) => {
    const dates = [...new Set(visits.map(visit => visit.date.slice(5) + (visit.endDate ? "–" + visit.endDate.slice(5) : "")))];
    return { key, point, label: point.label + " · " + dates.slice(0, 3).join("、") + (dates.length > 3 ? "…" : ""), selected: key === selected };
  });
  const chosen = groups.get(selected);
  return <>
    <div className="work-actions"><label>日期 <select value={day} onChange={event => { setDay(event.target.value); setSelected(""); }}>
      <option value="">全程</option>{Array.from({ length: notebook.length }, (_, index) => dateAfter(notebook.start, index)).map(date =>
        <option key={date} value={date}>{date}</option>)}
    </select></label></div>
    <MapCanvas marks={marks} onChoose={key => {
      const visits = groups.get(key)?.visits ?? [];
      const ids = [...new Set(visits.map(visit => visit.id))];
      if (ids.length === 1) openActivity(ids[0]);
      else setSelected(key);
    }} mapLabel="旅行行程地图" />
    {chosen && <section className="work-map-selection"><h3>{chosen.point.label}</h3>
      <ul className="work-list">{chosen.visits.map((visit, index) => <li key={visit.id + index}>
        <button type="button" className="work-link" onClick={() => openActivity(visit.id)}>{visit.title}</button>
        <time dateTime={visit.date}>{visit.date}{visit.endDate && " 至 " + visit.endDate}{visit.kind && " · " + visit.kind}</time>
      </li>)}</ul></section>}
    <h3>{day || "全程行程"}</h3>
    {visible.length === 0 && <p>这段时间暂无行程。</p>}
    <ul className="work-list">{visible.map(({ event, date }) => <li key={event.id}>
      <button type="button" className="work-link" onClick={() => openActivity(event.id)}>{event.title}</button>
      <span>{date}{event.time && " · " + event.time}{!event.place && !event.arrival && " · 待标记地点"}</span>
      {event.place && <button type="button" className="secondary" onClick={() => setSelected(keyOf(event.place!))}>查看地图地点</button>}
    </li>)}</ul>
  </>;
}

export function WorkspacePin({ label, point, onPoint }: { label: string; point?: Point; onPoint(point: Point): void }) {
  const marks = point ? [{ point, key: keyOf(point), label: point.label, selected: true }] : [];
  const onPin = (lat: number, lng: number) => onPoint({ label, lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) });
  return <MapCanvas marks={marks} onChoose={() => {}} onPin={onPin} mapLabel="点击地图设置地点" />;
}
