import { readFileSync, writeFileSync } from "node:fs";

const entry = "/workspace/apps/api/src/real-app.ts";
const source = readFileSync(entry, "utf8");
const anchor = "  registerPostgresDecisions(app, db, access);";
if (source.split(anchor).length !== 2 || source.includes("registerPostgresNotebook")) {
  throw new Error("Unrecognized itinerary decisions registration.");
}
writeFileSync(entry, 'import { registerPostgresNotebook } from "./workspace-postgres.ts";\n' +
  source.replace(anchor, anchor + "\n  registerPostgresNotebook(app, db, access);"));
