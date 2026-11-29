import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createBunchat } from "../supabase/functions/bunchat/runtime.js";

const table = new Map();
const published = [];
const stored = new Map();
let groqCalls = 0;

const app = createBunchat({
  crypto,
  secret: "test-secret",
  fetch: async (_url, init) => {
    groqCalls++;
    const body = JSON.parse(init.body);
    const system = body.messages[0].content;
    const content = system.includes("one word") ? "trolling" : system.includes("BunBot") ? "roasted 🔥" : "take a breather 🙂";
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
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
  async putObjects(files) { for (const f of files) stored.set(f.filename, f.file); },
  async removeObjects(names) { for (const n of names) stored.delete(n); },
  async publish(batches) { published.push(...batches); },
});

const call = async (route, body, headers = {}) => {
  const isForm = body instanceof FormData;
  const res = await app.handle(new Request(`http://x/functions/v1/bunchat${route}`, {
    method: "POST",
    headers: isForm ? headers : { "content-type": "application/json", ...headers },
    body: isForm ? body : JSON.stringify(body),
  }));
  return { status: res.status, body: await res.json() };
};

const delivered = (topic) => published.filter((b) => b.topic === topic).flatMap((b) => b.list.map((d) => JSON.parse(d)));

async function connect(name, password) {
  const reg = await call("/register", { username: name, password });
  assert.equal(reg.body.ok, true);
  const bad = await call("/login", { username: name, password: "wrong" });
  assert.equal(bad.status, 401);
  const login = await call("/login", { username: name, password });
  assert.equal(login.body.ok, true);
  const token = login.body.token;
  const open = await call("/rpc", { op: "open" });
  assert.equal(open.body.out.map((d) => JSON.parse(d).type)[0], "welcome");
  const send = (msg, extra = {}, h = {}) => call("/rpc", { op: "msg", clientId: open.body.clientId, msg, ...extra }, { "x-bc-token": token, ...h });
  const auth = await send({ type: "auth", username: "someone-else" });
  const ok = auth.body.out.map((d) => JSON.parse(d)).find((m) => m.type === "auth-ok");
  assert.equal(ok.username, name);
  return { name, token, clientId: open.body.clientId, topic: open.body.topic, send };
}

const alice = await connect("alice", "pw-a");
const bob = await connect("bob", "pw-b");

const storedAlice = table.get("users|alice").data;
assert.ok(storedAlice.password.startsWith("pbkdf2$"), "password hashed");

const forged = await call("/profile", { username: "alice", about: "hacked" }, { "x-bc-token": bob.token });
assert.equal(table.get("users|alice").data.about || "", "");
assert.equal(forged.body.ok, true);

await alice.send({ type: "create-group", name: "crew" });
const g = table.get("groups|crew");
assert.ok(g, "group persisted");
assert.equal(g.data.owner, "alice");

await bob.send({ type: "join-group", name: "crew", code: g.data.code });
assert.ok(table.get("groups|crew").data.members.includes("bob"));

await alice.send({ type: "send-text", scope: "group", group: "crew", text: "hello crew" });
const bobGot = delivered(bob.topic).filter((m) => m.type === "new-message");
assert.ok(bobGot.some((m) => m.message.text === "hello crew"), "bob receives group message via realtime");

await bob.send({ type: "create-room", name: "lounge" });
const room = [...table.values()].find((r) => r.kind === "rooms" && r.data.name === "lounge");
assert.ok(room, "room persisted");
await bob.send({ type: "join-room", roomId: room.id });
await alice.send({ type: "join-room", roomId: room.id });

const toxic = "you are worthless trash";
const r1 = await alice.send({ type: "send-text", scope: "room", room: room.id, roomId: room.id, text: toxic }, { cls: { [toxic]: 0.97 } }, { "x-groq-key": "k" });
const r1types = r1.body.out.map((d) => JSON.parse(d).type);
assert.ok(r1types.includes("moderation-block"), `blocked: ${r1types}`);
assert.ok(![...table.values()].some((r) => r.kind === "messages" && r.data.text === toxic), "toxic not stored");
const score = table.get(`scores|${room.id}::alice`).data.score;
assert.equal(score, 80);

const fine = "good morning everyone";
await alice.send({ type: "send-text", scope: "room", room: room.id, roomId: room.id, text: fine }, { cls: { [fine]: 0.01 } });
assert.ok([...table.values()].some((r) => r.kind === "messages" && r.data.text === fine), "clean room message stored");

const sus = "you play like a bot lol";
const before = groqCalls;
await alice.send({ type: "send-text", scope: "room", room: room.id, roomId: room.id, text: sus }, { cls: { [sus]: 0.5 } }, { "x-groq-key": "k" });
assert.ok(groqCalls > before, "judge consulted for suspicious text");
assert.ok(table.get(`scores|${room.id}::alice`).data.score < 81, "trolling verdict lowers score");

const form = new FormData();
form.set("scope", "group");
form.set("group", "crew");
form.set("caption", "pic");
form.set("media", new File([new Uint8Array([1, 2, 3])], "cat.png", { type: "image/png" }));
const up = await call("/upload", form, { "x-bc-token": alice.token });
assert.equal(up.body.ok, true);
const photo = [...table.values()].find((r) => r.kind === "messages" && r.data.kind === "photo");
assert.ok(photo.data.photoUrl.startsWith("/storage/"));
assert.ok(stored.has(photo.data.photoUrl.slice(9)), "file uploaded to storage");

const noAuth = await call("/upload", form);
assert.equal(noAuth.status, 401);

await alice.send({ type: "send-text", scope: "dm", recipient: "bob", text: "psst bob" });
const dmMsg = [...table.values()].find((r) => r.kind === "messages" && r.data.text === "psst bob");
assert.ok(dmMsg, "dm stored");
await bob.send({ type: "dm-read", with: "alice", ts: dmMsg.data.ts });
assert.equal(table.get("users|bob").data.dmRead.alice, dmMsg.data.ts, "read receipt persisted");
assert.ok(delivered(alice.topic).some((m) => m.type === "dm-read" && m.by === "bob" && m.ts === dmMsg.data.ts), "sender told the dm was read");
const reauth = await alice.send({ type: "auth", username: "alice" });
const okAgain = reauth.body.out.map((d) => JSON.parse(d)).find((m) => m.type === "auth-ok");
assert.equal(okAgain.dmReadBy.bob, dmMsg.data.ts, "read state restored on login");

const refreshed = await alice.send({ type: "users-refresh" });
const usersList = refreshed.body.out.map((d) => JSON.parse(d)).find((m) => m.type === "users-list");
assert.deepEqual([...usersList.users].sort(), ["alice", "bob"]);

await alice.send({ type: "typing-score", wpm: 72, acc: 96, chars: 180 });
await bob.send({ type: "typing-score", wpm: 999, acc: 100 });
await bob.send({ type: "typing-score", wpm: 55, acc: 99 });
const board = (await bob.send({ type: "typing-leaderboard" })).body.out.map((d) => JSON.parse(d)).find((m) => m.type === "typing-leaderboard");
assert.deepEqual(board.rows.map((r) => [r.user, r.wpm]), [["alice", 72], ["bob", 55]], "shared typing leaderboard, impossible scores rejected");

const presence = [...table.values()].filter((r) => r.kind === "client");
assert.equal(presence.length, 2);
for (const k of table.keys()) if (k.startsWith("client|") && k.includes(bob.clientId)) table.get(k).data.seen = 1;
await alice.send({ type: "group-detail", name: "crew" });
assert.ok(!table.has(`client|${bob.clientId}`), "stale client dropped");
const gone = await bob.send({ type: "group-detail", name: "crew" });
assert.equal(gone.body.gone, true);

console.log("edge runtime ok", { rows: table.size, published: published.length, groqCalls });
