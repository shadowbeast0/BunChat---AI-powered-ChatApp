import postgres from "npm:postgres@3.4.5";
import crypto from "node:crypto";
import { createBunchat } from "./runtime.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SECRET = Deno.env.get("BUNCHAT_SECRET") || SERVICE_KEY;
const BUCKET = "bunchat";
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 4, idle_timeout: 20 });

const serviceHeaders = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };

const app = createBunchat({
  crypto,
  secret: SECRET,
  fetch: (url: string, init: RequestInit) => fetch(url, init),
  async transact(fn: (db: unknown) => Promise<void>) {
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(424242)`;
      await fn({
        async load() {
          const rows = await tx`select kind, id, data from bc_rows`;
          return rows.map((r) => ({ kind: r.kind, id: r.id, data: r.data }));
        },
        async save(upserts: { kind: string; id: string; data: unknown }[], removals: { kind: string; id: string }[]) {
          if (upserts.length) {
            await tx`
              insert into bc_rows (kind, id, data)
              select k, i, d::jsonb from unnest(${upserts.map((u) => u.kind)}::text[], ${upserts.map((u) => u.id)}::text[], ${upserts.map((u) => JSON.stringify(u.data))}::text[]) as t(k, i, d)
              on conflict (kind, id) do update set data = excluded.data`;
          }
          if (removals.length) {
            await tx`
              delete from bc_rows where (kind, id) in (
                select * from unnest(${removals.map((r) => r.kind)}::text[], ${removals.map((r) => r.id)}::text[]))`;
          }
        },
      });
    });
  },
  async putObjects(files: { filename: string; file: File }[]) {
    await Promise.all(files.map(async ({ filename, file }) => {
      const resp = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${encodeURIComponent(filename)}`, {
        method: "POST",
        headers: { ...serviceHeaders, "Content-Type": file.type || "application/octet-stream", "x-upsert": "true", "cache-control": "max-age=31536000" },
        body: file,
      });
      if (!resp.ok) throw new Error(`upload failed ${resp.status}`);
    }));
  },
  async removeObjects(names: string[]) {
    await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}`, {
      method: "DELETE",
      headers: { ...serviceHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: names }),
    });
  },
  async publish(batches: { topic: string; list: string[] }[]) {
    await fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { ...serviceHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: batches.map((b) => ({ topic: b.topic, event: "m", payload: { d: b.list }, private: false })) }),
    });
  },
});

Deno.serve(async (req) => {
  try {
    return await app.handle(req);
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ ok: false, error: "Server error" }), {
      status: 500,
      headers: { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" },
    });
  }
});
