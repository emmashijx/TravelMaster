import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Decision, DecisionAuthor, DecisionSummary } from "../../../packages/contracts/src/decisions.ts";
import type { Trip } from "../../../packages/contracts/src/trips.ts";
import { DecisionError, registerDecisionRoutes } from "./decisions.ts";
import type { DecisionStore } from "./decisions.ts";

export async function migrateDecisions(db: NodePgDatabase) {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS itinerary_decisions (
      id uuid PRIMARY KEY,
      trip_id uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      source_id text,
      body jsonb NOT NULL,
      UNIQUE (trip_id, source_id)
    )
  `);
}

export function postgresDecisionStore(db: NodePgDatabase): DecisionStore {
  return {
    withTrip(tripId, actorId, writing, use) {
      return db.transaction(async tx => {
        // Travel and membership writes use the same trip lock.
        if (writing) await tx.execute(sql`SELECT id FROM trips WHERE id = ${tripId} FOR UPDATE`);
        const { rows: [trip] } = await tx.execute<{
          role: Trip["role"]; startDate: string; endDate: string;
        }>(sql`
          SELECT members.role, trips.start_date::text AS "startDate", trips.end_date::text AS "endDate"
          FROM trips JOIN trip_members AS members ON members.trip_id = trips.id
          WHERE trips.id = ${tripId} AND members.user_id = ${actorId}
        `);
        if (!trip) throw new DecisionError(404, "找不到这趟旅行。");
        return use({
          ...trip,
          async list() {
            const { rows } = await tx.execute<{ summary: DecisionSummary }>(sql`
              SELECT (body - 'discussion' - 'history' - 'candidates') ||
                jsonb_build_object(
                  'candidateCount', jsonb_array_length(body->'candidates'),
                  'selected', (SELECT item FROM jsonb_array_elements(body->'candidates') AS candidate(item)
                    WHERE item->>'id' = body->'outcome'->>'candidateId')
                ) AS summary
              FROM itinerary_decisions WHERE trip_id = ${tripId}
              ORDER BY body->>'date', id
            `);
            return rows.map((row: { summary: DecisionSummary }) => row.summary);
          },
          async get(id) {
            const { rows: [row] } = await tx.execute<{ body: Decision }>(sql`
              SELECT body FROM itinerary_decisions WHERE trip_id = ${tripId} AND id = ${id}
            `);
            return row?.body;
          },
          async findSource(id) {
            const { rows: [row] } = await tx.execute<{ body: Decision }>(sql`
              SELECT body FROM itinerary_decisions WHERE trip_id = ${tripId} AND source_id = ${id}
            `);
            return row?.body;
          },
          async count() {
            const { rows: [row] } = await tx.execute<{ count: number }>(sql`
              SELECT count(*)::integer AS count FROM itinerary_decisions WHERE trip_id = ${tripId}
            `);
            return row.count;
          },
          async insert(decision) {
            await tx.execute(sql`
              INSERT INTO itinerary_decisions (id, trip_id, source_id, body)
              VALUES (${decision.id}, ${tripId}, ${decision.sourceId}, ${JSON.stringify(decision)}::jsonb)
            `);
          },
          async update(decision) {
            await tx.execute(sql`
              UPDATE itinerary_decisions SET body = ${JSON.stringify(decision)}::jsonb
              WHERE id = ${decision.id} AND trip_id = ${tripId}
            `);
          },
        });
      }, writing ? undefined : { isolationLevel: "repeatable read", accessMode: "read only" });
    },
  };
}

export function registerPostgresDecisions(app: FastifyInstance, db: NodePgDatabase, access: (request: FastifyRequest) => Promise<DecisionAuthor>) {
  app.addHook("onReady", () => migrateDecisions(db));
  registerDecisionRoutes(app, { access, store: postgresDecisionStore(db) });
}
