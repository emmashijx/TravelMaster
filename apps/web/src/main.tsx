import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Trip } from "@travelmaster/contracts";
import { demoAccounts } from "@travelmaster/contracts/demo";
import type { DemoAccount } from "@travelmaster/contracts/demo";
import { createTripClient } from "./client.ts";
import type { TripClient } from "./client.ts";
import { TripForm } from "./trip-form.tsx";
import "./style.css";

const roleLabels = { owner: "所有者", editor: "可编辑", viewer: "仅查看" };

function TripWorkspace({ client, canCreate }: { client: TripClient; canCreate: boolean }) {
  const [trips, setTrips] = useState<Trip[]>();
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    client.list(controller.signal).then(setTrips, (error: Error) => {
      if (!controller.signal.aborted) setLoadError(error.message);
    });
    return () => controller.abort();
  }, [client]);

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
          <TripForm disabled={!trips} onSave={async input => {
            const trip = await client.create(input);
            setTrips(current => [trip, ...(current ?? [])]);
          }} />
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
