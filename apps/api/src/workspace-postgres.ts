import { registerWallet } from "./wallet.ts";
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { FastifyInstance } from "fastify";
import { blankNotebook, sumConsumption } from "../../../packages/contracts/src/trip-notebook.ts";
import type { Activity, ConsumptionEntry, Expense, Notebook, WorkspaceMember } from "../../../packages/contracts/src/trip-notebook.ts";
import { DecisionError } from "./decisions.ts";
import { registerGmailReceiptRoutes } from "./gmail-receipts.ts";
import type { GmailCredentialStore, GmailTrip } from "./gmail-receipts.ts";
import { registerReceiptRoutes } from "./receipts.ts";
import { receiptSummary } from "./receipt-types.ts";
import type { ReceiptFile, StoredReceipt } from "./receipt-types.ts";
import { registerWorkspaceRoutes } from "./workspace.ts";
import type { WorkspaceAccess, WorkspaceStore } from "./workspace.ts";

export async function migrateNotebook(db: NodePgDatabase) {
  await db.transaction(async tx => {
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS trip_notebooks (
        trip_id uuid PRIMARY KEY REFERENCES trips(id) ON DELETE CASCADE,
        version integer NOT NULL,
        notebook jsonb NOT NULL
      )
    `);
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS trip_receipts (
        id uuid PRIMARY KEY,
        trip_id uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        owner_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        published boolean NOT NULL DEFAULT false,
        fingerprint text NOT NULL,
        document jsonb NOT NULL,
        file_data jsonb NOT NULL
      )
    `);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS trip_receipts_trip_idx ON trip_receipts (trip_id, published)`);
    await tx.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS trip_receipts_published_fingerprint_idx
      ON trip_receipts (trip_id, fingerprint) WHERE published;
    `);
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS trip_gmail_credentials (
        fingerprint text PRIMARY KEY,
        actor_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        kind text NOT NULL CHECK (kind IN ('code', 'token')),
        expires_at timestamptz NOT NULL
      )
    `);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS trip_gmail_actor_idx ON trip_gmail_credentials (actor_id)`);
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS trip_consumption (
        trip_id uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        actor_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        id text NOT NULL,
        entry_date date NOT NULL,
        kind text NOT NULL CHECK (kind IN ('cola', 'iceCream', 'fries')),
        quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
        size_ml integer,
        recorded_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (trip_id, actor_id, id),
        CHECK ((kind = 'cola' AND size_ml IS NOT NULL AND size_ml BETWEEN 1 AND 10000)
          OR (kind <> 'cola' AND size_ml IS NULL))
      )
    `);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS trip_consumption_actor_idx ON trip_consumption (actor_id, trip_id)`);
  });
}

type StoredTrip = { name: string; startDate: string; endDate: string };
type LegacyRecord = { id: string; kind: "activity" | "booking" | "expense"; data: Record<string, string | null> };

export function fromLegacyRecords(trip: StoredTrip, rows: LegacyRecord[], members: WorkspaceMember[]): Notebook | null {
  if (!rows.length) return null;
  const notebook = blankNotebook(trip);
  const periods = { morning: "上午", afternoon: "下午", evening: "晚上" } as const;
  const actorId = (name: string) => members.find(member => member.name === name)?.id;
  for (const { id, kind, data } of rows) {
    const value = (key: string) => data[key] ?? "";
    const date = value("date");
    if (kind === "expense") {
      const expense: Expense = {
        id, title: value("title"), date, amount: value("amount"), currency: value("currency"), category: value("category").slice(0, 40),
        memo: actorId(value("payer")) ? "" : value("payer"),
        ...(actorId(value("payer")) ? { payerId: actorId(value("payer")) } : {}),
      };
      notebook.expenses.push(expense);
      continue;
    }
    const day = (Date.parse(date) - Date.parse(trip.startDate)) / 86_400_000;
    if (!Number.isInteger(day) || day < 0 || day > 730) continue;
    const period = periods[value("period") as keyof typeof periods] ?? "上午";
    const category = value("category");
    const slot = category === "transport" ? "交通" : category === "lodging" ? "住宿" : period;
    const desc = [value("place") || value("location"), value("notes"), value("status") === "cancelled" ? "已取消" : ""].filter(Boolean).join("\n");
    const status = value("status");
    const activity: Activity = {
      id, day, title: value("title"), slot, time: value("time"), desc,
      status: status === "booked" || status === "pending" ? status : "free", deadline: value("deadline").slice(0, 10),
      url: value("url"), ...(value("reference") ? { order: value("reference") } : {}),
    };
    notebook.events.push(activity);
  }
  return notebook;
}

export function postgresWorkspaceStore(db: NodePgDatabase): WorkspaceStore {
  return {
    withTrip(tripId, actorId, writing, use) {
      return db.transaction(async tx => {
        const { rows: [trip] } = await tx.execute<StoredTrip>(sql`
          SELECT name, start_date::text AS "startDate", end_date::text AS "endDate"
          FROM trips WHERE id = ${tripId} ${writing ? sql`FOR UPDATE` : sql``}
        `);
        if (!trip) throw new DecisionError(404, "找不到这趟旅行。");
        const { rows: members } = await tx.execute<WorkspaceMember>(sql`
          SELECT person.id, person.name, members.role
          FROM trip_members AS members JOIN "user" AS person ON person.id = members.user_id
          WHERE members.trip_id = ${tripId} AND NOT person.disabled
          ORDER BY person.name, person.id
        `);
        const actor = members.find((member: WorkspaceMember) => member.id === actorId);
        if (!actor) throw new DecisionError(404, "找不到这趟旅行。");
        return use({
          trip, actor, members,
          async read() {
            const { rows: [row] } = await tx.execute<{ notebook: Notebook; version: number }>(sql`
              SELECT notebook, version FROM trip_notebooks WHERE trip_id = ${tripId}
            `);
            const { rows } = await tx.execute<{ document: StoredReceipt }>(sql`
              SELECT document FROM trip_receipts WHERE trip_id = ${tripId} AND published
              ORDER BY created_at DESC
            `);
            let notebook = row?.notebook ?? null;
            if (!row) {
              const result = await tx.execute<LegacyRecord>(sql`
                SELECT id, kind, data FROM travel_records WHERE trip_id = ${tripId} ORDER BY updated_at, id
              `);
              notebook = fromLegacyRecords(trip, result.rows, members);
            }
            return { actor, members, version: row?.version ?? 0, notebook, receipts: rows.map((item: { document: StoredReceipt }) => receiptSummary(item.document)) };
          },
          async deleteTrip() {
            await tx.execute(sql`DELETE FROM trips WHERE id = ${tripId}`);
          },
          async consumption() {
            const { rows } = await tx.execute<{ entry: ConsumptionEntry }>(sql`
              SELECT jsonb_strip_nulls(jsonb_build_object('id', id, 'date', entry_date::text,
                'kind', kind, 'quantity', quantity, 'sizeMl', size_ml)) AS entry
              FROM trip_consumption WHERE trip_id = ${tripId} AND actor_id = ${actorId}
              ORDER BY entry_date DESC, recorded_at DESC, id
            `);
            const entries = rows.map((row: { entry: ConsumptionEntry }) => row.entry);
            const { rows: grouped } = await tx.execute<{ kind: ConsumptionEntry["kind"]; quantity: number; sizeMl?: number }>(sql`
              SELECT kind, size_ml AS "sizeMl", sum(quantity)::float8 AS quantity
              FROM trip_consumption AS logs JOIN trip_members AS members
                ON members.trip_id = logs.trip_id AND members.user_id = logs.actor_id
              WHERE logs.actor_id = ${actorId}
              GROUP BY kind, size_ml
            `);
            return { entries, current: sumConsumption(entries), all: sumConsumption(grouped) };
          },
          async addConsumption(entry) {
            await tx.execute(sql`
              INSERT INTO trip_consumption (trip_id, actor_id, id, entry_date, kind, quantity, size_ml)
              VALUES (${tripId}, ${actorId}, ${entry.id}, ${entry.date}, ${entry.kind}, ${entry.quantity},
                ${entry.kind === "cola" ? entry.sizeMl : null}) ON CONFLICT (trip_id, actor_id, id) DO NOTHING
            `);
          },
          async removeConsumption(id) {
            await tx.execute(sql`DELETE FROM trip_consumption WHERE trip_id = ${tripId} AND actor_id = ${actorId} AND id = ${id}`);
          },
          async draftCount() {
            const { rows: [row] } = await tx.execute<{ count: number }>(sql`
              SELECT count(*)::int AS count FROM trip_receipts
              WHERE trip_id = ${tripId} AND owner_id = ${actorId} AND NOT published AND created_at > now() - interval '7 days'
            `);
            return row.count;
          },
          async draftList() {
            const { rows } = await tx.execute<{ document: StoredReceipt }>(sql`
              SELECT document FROM trip_receipts
              WHERE trip_id = ${tripId} AND owner_id = ${actorId} AND NOT published AND created_at > now() - interval '7 days'
              ORDER BY created_at DESC LIMIT 12
            `);
            return rows.map((row: { document: StoredReceipt }) => row.document);
          },
          async findReceipt(id) {
            const { rows: [row] } = await tx.execute<{ document: StoredReceipt; fileData: string[] }>(sql`
              SELECT document, file_data AS "fileData" FROM trip_receipts
              WHERE trip_id = ${tripId} AND id::text = ${id}
                AND (published OR (owner_id = ${actorId} AND created_at > now() - interval '7 days'))
            `);
            if (!row) return undefined;
            return { ...row.document, files: row.document.files.map((file: ReceiptFile, index: number): ReceiptFile => ({ ...file, data: row.fileData[index] })) };
          },
          async findDuplicate(fingerprint) {
            const { rows: [row] } = await tx.execute<{ id: string }>(sql`
              SELECT id FROM trip_receipts WHERE trip_id = ${tripId} AND published AND fingerprint = ${fingerprint}
            `);
            return row?.id ?? null;
          },
          async saveReceipt(receipt) {
            await tx.execute(sql`
              DELETE FROM trip_receipts WHERE trip_id = ${tripId} AND NOT published AND created_at <= now() - interval '7 days'
            `);
            const document = { ...receipt, files: receipt.files.map(file => ({ ...file, data: "" })) };
            await tx.execute(sql`
              INSERT INTO trip_receipts (id, trip_id, owner_id, fingerprint, document, file_data)
              VALUES (${receipt.id}, ${tripId}, ${actorId}, ${receipt.fingerprint},
                ${JSON.stringify(document)}::jsonb, ${JSON.stringify(receipt.files.map(file => file.data))}::jsonb)
            `);
          },
          async discardDraft(id) {
            await tx.execute(sql`
              DELETE FROM trip_receipts WHERE id::text = ${id} AND trip_id = ${tripId} AND owner_id = ${actorId} AND NOT published
            `);
          },
          async publishReceipt(id, fields, activityId) {
            const { rows } = await tx.execute(sql`
              UPDATE trip_receipts SET published = true,
                document = document || ${JSON.stringify({ published: true, fields, activityId })}::jsonb
              WHERE id::text = ${id} AND trip_id = ${tripId} AND owner_id = ${actorId} AND NOT published RETURNING id
            `);
            if (!rows.length) throw new DecisionError(409, "凭证已保存。");
          },
          async write(notebook, version) {
            const { rows: [row] } = await tx.execute<{ version: number }>(sql`
              INSERT INTO trip_notebooks (trip_id, version, notebook)
              VALUES (${tripId}, ${version + 1}, ${JSON.stringify(notebook)}::jsonb)
              ON CONFLICT (trip_id) DO UPDATE SET version = excluded.version, notebook = excluded.notebook
              WHERE trip_notebooks.version = ${version} RETURNING version
            `);
            if (!row) throw new DecisionError(409, "同行成员已更新旅行。");
            return row.version;
          },
        });
      }, writing ? undefined : { isolationLevel: "repeatable read", accessMode: "read only" });
    },
  };
}

export function postgresGmailCredentials(db: NodePgDatabase): GmailCredentialStore {
  return {
    async issue(actorId, codeHash) {
      await db.transaction(async tx => {
        await tx.execute(sql`SELECT id FROM "user" WHERE id = ${actorId} FOR UPDATE`);
        await tx.execute(sql`DELETE FROM trip_gmail_credentials WHERE expires_at <= now() OR (kind = 'code' AND actor_id = ${actorId})`);
        await tx.execute(sql`INSERT INTO trip_gmail_credentials VALUES (${codeHash}, ${actorId}, 'code', now() + interval '10 minutes')`);
      });
    },
    async exchange(codeHash, tokenHash) {
      return db.transaction(async tx => {
        const { rows: [candidate] } = await tx.execute<{ actorId: string }>(sql`
          SELECT actor_id AS "actorId" FROM trip_gmail_credentials WHERE fingerprint = ${codeHash} AND kind = 'code'
        `);
        if (!candidate) return false;
        await tx.execute(sql`SELECT id FROM "user" WHERE id = ${candidate.actorId} FOR UPDATE`);
        const { rows: [row] } = await tx.execute<{ actorId: string }>(sql`
          DELETE FROM trip_gmail_credentials WHERE fingerprint = ${codeHash} AND kind = 'code' AND expires_at > now()
          RETURNING actor_id AS "actorId"
        `);
        if (!row) return false;
        await tx.execute(sql`INSERT INTO trip_gmail_credentials VALUES (${tokenHash}, ${row.actorId}, 'token', now() + interval '90 days')`);
        return true;
      });
    },
    async find(tokenHash) {
      const { rows: [row] } = await db.execute<{ actorId: string }>(sql`
        SELECT actor_id AS "actorId" FROM trip_gmail_credentials JOIN "user" ON id = actor_id AND NOT disabled
        WHERE fingerprint = ${tokenHash} AND kind = 'token' AND expires_at > now()
      `);
      return row?.actorId;
    },
    async revoke(actorId) {
      await db.transaction(async tx => {
        await tx.execute(sql`SELECT id FROM "user" WHERE id = ${actorId} FOR UPDATE`);
        await tx.execute(sql`DELETE FROM trip_gmail_credentials WHERE actor_id = ${actorId}`);
      });
    },
    async trips(actorId) {
      const { rows } = await db.execute<GmailTrip>(sql`
        SELECT trips.id, trips.name, trips.start_date::text AS "startDate"
        FROM trips JOIN trip_members ON trip_id = trips.id
        WHERE user_id = ${actorId} AND role IN ('owner', 'editor')
        ORDER BY trips.start_date DESC, trips.name
      `);
      return rows;
    },
  };
}

export function registerPostgresNotebook(app: FastifyInstance, db: NodePgDatabase, access: WorkspaceAccess) {
  app.addHook("onReady", () => migrateNotebook(db));
  const options = { access, store: postgresWorkspaceStore(db) };
  const errorCodes = {
    400: "INVALID_INPUT", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT",
  } as const;

  app.register(async notebook => {
    notebook.setErrorHandler((error, _request, reply) => {
      if (error instanceof DecisionError) {
        return reply.code(error.statusCode).send({ code: errorCodes[error.statusCode], message: error.message });
      }
      if (error instanceof Error && "statusCode" in error && error.statusCode === 413) {
        return reply.code(413).send({ code: "PAYLOAD_TOO_LARGE", message: "一次导入的文件合计最多 8 MB。" });
      }
      throw error;
    });
    registerWorkspaceRoutes(notebook, options);
    registerReceiptRoutes(notebook, options);
    registerWallet(notebook, access);
    registerGmailReceiptRoutes(notebook, options, postgresGmailCredentials(db));
  });
}
