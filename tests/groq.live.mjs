import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createBunchat } from "../supabase/functions/bunchat/runtime.js";

const KEY = process.env.GROQ_API_KEY;
if (!KEY) {
  console.log("GROQ_API_KEY not set, skipping live Groq check");
  process.exit(0);
}

const table = new Map();
const answers = [];
const published = [];
const app = createBunchat({
  crypto,
  secret: "live-secret",
  fetch: async (url, init) => {
    const res = await fetch(url, init);
    const text = await res.clone().text();
    const body = JSON.parse(init.body);
    answers.push({ model: body.model, status: res.status, reply: (() => { try { return JSON.parse(text).choices[0].message.content; } catch { return text.slice(0, 120); } })() });
    return res;
  },
  async transact(fn) {
    await fn({
      async load() { return [...table.values()].map((r) => structuredClone(r)); },
      async save(upserts, removals) {
        for (const u of upserts) table.set(`${u.kind}|${u.id}`, structuredClone(u));
        for (const r of removals) table.delete(`${r.kind}|${r.id}`);
      },
    });
  },
  async putObjects() {},
  async removeObjects() {},
  async publish(batches) { published.push(...batches); },
});

const call = async (route, body, headers = {}) => {
  const res = await app.handle(new Request(`http://x/functions/v1/bunchat${route}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  }));
  return res.json();
};

async function connect(name) {
  await call("/register", { username: name, password: "pw" });
  const { token } = await call("/login", { username: name, password: "pw" });
  const open = await call("/rpc", { op: "open" });
  const send = (msg, cls = {}) => call("/rpc", { op: "msg", clientId: open.clientId, msg, cls }, { "x-bc-token": token, "x-groq-key": KEY });
  await send({ type: "auth", username: name });
  return { send, topic: open.topic };
}

const owner = await connect("owner");
const troll = await connect("troll");
await owner.send({ type: "create-room", name: "arena" });
const room = [...table.values()].find((r) => r.kind === "rooms").id;
await owner.send({ type: "join-room", roomId: room });
await troll.send({ type: "join-room", roomId: room });
await owner.send({ type: "room-toggle-troll-mode", roomId: room, value: true });

const lines = ["owner you are a pathetic loser and everyone here hates you", "owner shut up, nobody asked for your garbage opinion idiot", "owner go cry somewhere else you worthless clown", "owner you are the dumbest person in this room, just leave", "owner everyone is laughing at you, you absolute failure"];
for (const text of lines) await troll.send({ type: "send-text", scope: "room", room, roomId: room, text }, { [text]: 0.6 });
console.log("Groq calls:", answers);

const bot = [...table.values()].filter((r) => r.kind === "messages" && r.data.from === "BunBot");
console.log("BunBot said:", bot.map((r) => r.data.text));
assert.ok(bot.length >= 1, "BunBot roasts the troll on the third trolling message");
