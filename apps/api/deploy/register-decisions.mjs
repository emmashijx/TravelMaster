import { readFileSync, writeFileSync } from "node:fs";

const entry = "/workspace/apps/api/src/real-app.ts";
const source = readFileSync(entry, "utf8");
const anchor = "  registerTravel(app, db, access);";
if (source.split(anchor).length !== 2 || source.includes("registerPostgresDecisions")) {
  throw new Error("Unrecognized production API registration");
}
const updated = 'import { registerPostgresDecisions } from "./decisions-postgres.ts";\n' +
  source.replace(anchor, anchor + "\n  registerPostgresDecisions(app, db, access);");
writeFileSync(entry, updated);
