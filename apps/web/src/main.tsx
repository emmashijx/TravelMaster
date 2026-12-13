import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { demoAccounts } from "@travelmaster/contracts/demo";
import type { DemoAccount } from "@travelmaster/contracts/demo";
import { createTripClient } from "./client.ts";
import "./style.css";
import { TripWorkspace } from "./notebook-workspace.tsx";


function App() {
  const [account, setAccount] = useState<DemoAccount>("owner");
  const client = useMemo(() => createTripClient(account), [account]);

  return (
    <div className="travel-app">
      {import.meta.env.DEV && <header className="dev-toolbar">
        {import.meta.env.DEV && (
          <label className="scenario">
            {import.meta.env.MODE === "local-api" ? "本地 API · 模拟身份" : "浏览器模拟 · 模拟身份"}
            <select value={account} onChange={event => setAccount(event.target.value as DemoAccount)}>
              {demoAccounts.map(person => <option key={person.id} value={person.id}>{person.label}</option>)}
            </select>
          </label>
        )}
      </header>}
      <TripWorkspace key={account} client={client} canCreate={account !== "anonymous"} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
