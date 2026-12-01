import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { Trip } from "@travelmaster/contracts";
import { demoAccounts } from "@travelmaster/contracts/demo";
import type { DemoAccount } from "@travelmaster/contracts/demo";
import { createTripClient } from "./client.ts";
import type { TripClient } from "./client.ts";
import type { TravelOption } from "./travel-options.ts";
import { DestinationSelector, TimeZoneSelector } from "./travel-selectors.tsx";
import "./style.css";

const roleLabels = { owner: "所有者", editor: "可编辑", viewer: "仅查看" };

function TripWorkspace({ client, canCreate }: { client: TripClient; canCreate: boolean }) {
  const [trips, setTrips] = useState<Trip[]>();
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [destinations, setDestinations] = useState<TravelOption[]>([]);
  const [timeZone, setTimeZone] = useState<TravelOption | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    client.list(controller.signal).then(setTrips, (error: Error) => {
      if (!controller.signal.aborted) setLoadError(error.message);
    });
    return () => controller.abort();
  }, [client]);

  async function createTrip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const destination = destinations.map(country => country.label).join("、");
    if (!destination || destination.length > 100 || !timeZone) {
      setSaveError(!destination ? "请选择至少一个目的地国家。" :
        destination.length > 100 ? "目的地名称合计不能超过 100 个字符，请减少国家数量。" : "请选择旅行时区。");
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      const trip = await client.create({
        name: String(fields.get("name")),
        destination,
        startDate: String(fields.get("startDate")),
        endDate: String(fields.get("endDate")),
        timeZone: timeZone.id,
      });
      setTrips(current => [trip, ...(current ?? [])]);
      form.reset();
      setDestinations([]);
      setTimeZone(null);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "保存失败。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="workspace">
      <section aria-labelledby="trip-list">
        <h2 id="trip-list">我的旅行</h2>
        {loadError && <p role="alert">{loadError}</p>}
        {!trips && !loadError && <p role="status">正在加载旅行…</p>}
        {trips?.length === 0 && <p>暂无可查看的旅行。</p>}
        {trips && trips.length > 0 && (
          <ul className="trips">
            {trips.map(trip => (
              <li key={trip.id}>
                <h3>{trip.name}</h3>
                <span className="role">{roleLabels[trip.role]}</span>
                <p>{trip.destination} · {trip.timeZone}</p>
                <p><time>{trip.startDate}</time> 至 <time>{trip.endDate}</time></p>
              </li>
            ))}
          </ul>
        )}
      </section>
      {canCreate && (
        <section aria-labelledby="trip-create">
          <h2 id="trip-create">创建旅行</h2>
          <form onSubmit={createTrip}>
            <label>名称<input name="name" required maxLength={100} /></label>
            <DestinationSelector value={destinations} onChange={setDestinations} />
            <div className="dates">
              <label>开始日期<input name="startDate" type="date" required /></label>
              <label>结束日期<input name="endDate" type="date" required /></label>
            </div>
            <TimeZoneSelector value={timeZone} onChange={setTimeZone} />
            {saveError && <p role="alert">{saveError}</p>}
            <button disabled={saving || !trips}>{saving ? "保存中…" : "创建旅行"}</button>
          </form>
        </section>
      )}
    </div>
  );
}

function App() {
  const [account, setAccount] = useState<DemoAccount>("owner");
  const client = useMemo(() => createTripClient(account), [account]);

  return (
    <main>
      <header>
        <h1>TravelMaster</h1>
        {import.meta.env.DEV && (
          <label className="scenario">
            {import.meta.env.MODE === "local-api" ? "本地 API · 模拟身份" : "浏览器模拟 · 模拟身份"}
            <select value={account} onChange={event => setAccount(event.target.value as DemoAccount)}>
              {demoAccounts.map(person => <option key={person.id} value={person.id}>{person.label}</option>)}
            </select>
          </label>
        )}
      </header>
      <TripWorkspace key={account} client={client} canCreate={account !== "anonymous"} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
