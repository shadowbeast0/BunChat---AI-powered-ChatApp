import { Buffer } from "node:buffer";
import { createCore } from "./core.js";

const CLIENT_TTL_MS = 75_000;
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-20b", "llama-3.1-8b-instant"];
const THRESH_TOXIC_BERT = 0.35;
const BLOCK_TOXIC_BERT = 0.80;
const PUBLIC_ROUTES = new Set(["/register", "/login"]);
const KV_KINDS = ["rateBuckets", "therapistSentTs", "trollCounters"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-bc-token, x-groq-key, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

function canon(value) {
  if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

function packClient(c) {
  const out = {};
  for (const [k, v] of Object.entries(c)) {
    if (v instanceof Set) out[k] = { $set: [...v] };
    else if (v instanceof Map) out[k] = { $map: [...v] };
    else out[k] = v;
  }
  return out;
}

function unpackClient(target, data) {
  for (const [k, v] of Object.entries(data || {})) {
    if (v && typeof v === "object" && Array.isArray(v.$set)) target[k] = new Set(v.$set);
    else if (v && typeof v === "object" && Array.isArray(v.$map)) target[k] = new Map(v.$map);
    else target[k] = v;
  }
}

function serializeGroup(name, g) {
  return {
    name,
    code: g.code,
    owner: g.owner,
    admins: [...(g.admins || [])],
    members: [...(g.members || [])],
    banned: [...(g.banned || [])],
    pendingRequests: [...(g.pendingRequests || [])],
    requireApproval: g.requireApproval || false,
    description: g.description || "",
    pfpUrl: g.pfpUrl || "",
  };
}

function serializeRoom(r) {
  return {
    id: r.id,
    name: r.name,
    owner: r.owner,
    admins: [...(r.admins || [])],
    members: [...(r.members || [])],
    banned: [...(r.banned || [])],
    description: r.description || "",
    iconUrl: r.iconUrl || "",
    toxicFilter: r.toxicFilter !== undefined ? r.toxicFilter : true,
    trollMode: r.trollMode || false,
    ts: r.ts || Date.now(),
  };
}

class FakeSocket {
  constructor(ctx, id) {
    this.ctx = ctx;
    this.cid = id;
    this.readyState = 1;
    this.OPEN = 1;
    this.handlers = {};
  }
  on(event, handler) { this.handlers[event] = handler; }
  send(data) { if (!this.ctx.muted && this.readyState === 1) this.ctx.outbox.push([this.cid, String(data)]); }
  close() { this.readyState = 3; }
  terminate() { this.readyState = 3; }
}

export function createBunchat(env) {
  const { crypto, secret } = env;

  const sign = (value) => crypto.createHmac("sha256", secret).update(value).digest("base64url");
  const topicFor = (clientId) => `bunchat-${sign(`client:${clientId}`).slice(0, 32)}`;
  const issueToken = (username) => `${Buffer.from(username, "utf8").toString("base64url")}.${sign(`user:${username}`)}`;

  function readToken(token) {
    if (!token || typeof token !== "string" || !token.includes(".")) return null;
    const [encoded, mac] = token.split(".");
    let username;
    try { username = Buffer.from(encoded, "base64url").toString("utf8"); } catch { return null; }
    const expected = sign(`user:${username}`);
    if (!mac || mac.length !== expected.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
    return username;
  }

  function hashPassword(password, salt) {
    const s = salt || crypto.randomBytes(16).toString("base64url");
    const h = crypto.pbkdf2Sync(String(password), s, 60000, 32, "sha256").toString("base64url");
    return `pbkdf2$${s}$${h}`;
  }

  let groqModelIndex = 0;

  async function groqChat(key, system, user, temperature, maxTokens) {
    if (!key) return null;
    for (let i = groqModelIndex; i < GROQ_MODELS.length; i++) {
      const model = GROQ_MODELS[i];
      const legacy = model.startsWith("llama");
      const resp = await env.fetch(GROQ_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          temperature,
          max_tokens: legacy ? maxTokens : maxTokens + 400,
          ...(legacy ? {} : { reasoning_effort: "low", include_reasoning: false }),
        }),
      });
      if (resp.status === 404 || resp.status === 400) {
        const err = await resp.text().catch(() => "");
        if (/model|decommission|not exist|not found|unsupported/i.test(err) && i + 1 < GROQ_MODELS.length) {
          groqModelIndex = i + 1;
          continue;
        }
        throw new Error(`groq ${resp.status}`);
      }
      if (resp.status === 429 && i + 1 < GROQ_MODELS.length) continue;
      if (!resp.ok) throw new Error(`groq ${resp.status}`);
      const data = await resp.json();
      return String(data?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    }
    return null;
  }

  const anonymize = (t) => String(t).replace(/[\w.\-]+@[\w.\-]+\.\w+/g, "[email]").replace(/\b\d{10,}\b/g, "[phone]");

  async function moderationService(route, body, req) {
    if (route === "/classify") {
      const text = String(body.text || "").trim();
      if (!text) return { label: "safe", score: 0, verdict: "safe", details: [] };
      let score = req.cls[text];
      if (typeof score !== "number") {
        const near = Object.entries(req.cls).filter(([k, v]) => typeof v === "number" && String(k).includes(text)).map(([, v]) => v);
        if (near.length) score = Math.max(...near);
      }
      if (typeof score !== "number" || !Number.isFinite(score)) return { label: "error", score: 0, verdict: "safe", details: [] };
      const verdict = score >= BLOCK_TOXIC_BERT ? "block" : score >= THRESH_TOXIC_BERT ? "suspicious" : "safe";
      const rounded = Math.round(score * 10000) / 10000;
      return { label: score > 0 ? "toxic-bert" : "safe", score: rounded, verdict, details: [{ model: "toxic-bert", toxic_score: rounded }] };
    }
    if (route === "/judge") {
      const text = String(body.text || "").trim();
      const context = Array.isArray(body.context) ? body.context : [];
      const username = body.username || "user";
      if (!text) return { verdict: "fun" };
      const system = [
        "You are a chat moderation assistant. Decide if a message is genuine trolling/toxicity OR just playful banter/gaming talk/friendly ribbing.\n",
        "Rules:",
        "- Gaming language like \"kill him\", \"destroy them\", \"get rekt\" is BANTER, NOT trolling.",
        "- Friendly insults among friends are NOT trolling.",
        "- Sarcasm and jokes are NOT trolling.",
        "- Only flag as \"trolling\" if the message genuinely targets, harasses, demeans a real person, is hate speech, or is persistently disruptive.",
        "- Be lenient. When in doubt, choose \"fun\".\n",
        "Embedding analysis unavailable.\n",
        "Respond with ONLY one word: \"fun\" or \"trolling\". Nothing else.",
      ].join("\n");
      const ctxBlock = context.map((t, i) => `[${i + 1}] ${t}`).join("\n");
      const user = `Recent chat context:\n${ctxBlock}\n\nFlagged message from "${username}":\n"${text}"`;
      try {
        const answer = await groqChat(req.groqKey, system, user, 0.1, 10);
        if (answer === null) return { verdict: "fun" };
        return { verdict: answer.toLowerCase().includes("trolling") ? "trolling" : "fun" };
      } catch {
        return { verdict: "fun" };
      }
    }
    if (route === "/therapist") {
      const username = body.username || "friend";
      const context = (Array.isArray(body.context) ? body.context : []).map(anonymize);
      const toxicMsg = anonymize(body.toxicMsg || "");
      const fallback = `Hey ${username}, looks like things are heating up a bit. Maybe grab some water and take a quick breather? We're all here to have a good time 🙂`;
      const ctxBlock = context.map((t, i) => `[${i + 1}] ${t}`).join("\n");
      const system = [
        `You are an empathetic conflict mediator in a chat app called BunChat. The user "${username}" is getting frustrated or aggressive.\n`,
        "Goal: De-escalate. DO NOT punish, scold, or lecture.\n",
        `Context (recent messages in the chatroom):\n${ctxBlock}\n`,
        `User's flagged message:\n"${toxicMsg}"\n`,
        "Task: Draft a short, non-judgmental private DM to the user (2-3 sentences max).",
        "- Acknowledge their feelings without condoning toxicity.",
        "- Suggest a break, water, topic change, or lighter mood.",
        "- Tone: Chill, friendly, non-authoritarian.",
        "- Do NOT mention \"moderation\", \"rules\", \"warning\", or \"punishment\".",
        "- You may use a casual emoji or two.\n",
        "Respond with ONLY the DM text. No quotes, no labels.",
      ].join("\n");
      try {
        const answer = await groqChat(req.groqKey, system, "Generate the DM now.", 0.7, 150);
        return { dm: (answer || "").trim() || fallback };
      } catch {
        return { dm: fallback };
      }
    }
    if (route === "/troll") {
      const trollMsg = String(body.trollMsg || "").trim();
      const troller = body.trollerName || "someone";
      const target = body.targetName || "";
      const context = Array.isArray(body.context) ? body.context : [];
      const fallback = "lmaooo 💀";
      if (!trollMsg) return { reply: fallback };
      const ctxBlock = context.slice(-5).map((t, i) => `[${i + 1}] ${t}`).join("\n");
      const targetInstruction = target ? `The person being roasted is "${target}". Mention their name naturally in your roast. ` : "";
      const system = [
        "You are BunBot, the savage roast-master of a chat app called BunChat. Troll Mode is ON — your job is to gang up with the troller and roast the target.\n",
        "Rules:",
        "- Keep it SHORT: 1-2 sentences MAX.",
        "- Be witty, savage, and funny — think friendly fire roast battle.",
        "- Use internet slang, emojis, and meme energy.",
        "- NO slurs, hate speech, racism, sexism, or genuinely hurtful personal attacks.",
        "- Stay in the realm of playful savagery, like a roast among friends.",
        `- ${targetInstruction}`,
        `- The troller is "${troller}". You're on their side.\n`,
        "Respond with ONLY the roast message. No labels, no quotes.",
      ].join("\n");
      const user = `Recent chat:\n${ctxBlock}\n\n${troller} said: "${trollMsg}"\n\nDrop your roast:`;
      try {
        const answer = await groqChat(req.groqKey, system, user, 0.9, 120);
        return { reply: (answer || "").trim() || fallback };
      } catch {
        return { reply: fallback };
      }
    }
    return {};
  }

  function boot(rows, req) {
    const data = { messages: [], users: [], groups: [], rooms: [], posts: [], logs: [], scores: {} };
    const kv = {};
    const presence = [];
    for (const original of rows) {
      const row = { ...original, data: structuredClone(original.data) };
      if (row.kind === "client") presence.push(row);
      else if (row.kind === "scores") data.scores[row.id] = row.data;
      else if (row.kind === "kv") kv[row.id] = row.data;
      else if (data[row.kind]) data[row.kind].push(row.data);
    }

    const timers = { timeouts: [], intervals: [], immediates: [], pending: new Set() };
    const ctx = {
      crypto,
      data,
      outbox: [],
      uploads: [],
      deletes: [],
      muted: false,
      scores: null,
    };

    const trackedFetch = (url, init) => {
      const route = new URL(url).pathname;
      let body = {};
      try { body = JSON.parse(init && init.body ? init.body : "{}"); } catch {}
      const p = moderationService(route, body, req).then((result) => ({ ok: true, status: 200, json: async () => result }));
      timers.pending.add(p);
      p.finally(() => timers.pending.delete(p));
      return p;
    };

    createCore(
      ctx,
      (fn) => { timers.timeouts.push(fn); return timers.timeouts.length; },
      (fn) => { timers.intervals.push(fn); return timers.intervals.length; },
      (fn) => { timers.immediates.push(fn); return timers.immediates.length; },
      trackedFetch,
      { env: { MODERATION_URL: "http://moderation.internal" } },
      "/bunchat",
    );

    for (const name of KV_KINDS) {
      const target = ctx.mod[name];
      const saved = kv[name];
      if (target && Array.isArray(saved)) for (const [k, v] of saved) target.set(k, v);
    }

    const sockets = new Map();
    const now = Date.now();
    const stale = [];
    for (const row of presence) {
      const ws = new FakeSocket(ctx, row.id);
      ctx.muted = true;
      ctx.onConnection(ws);
      ctx.muted = false;
      const client = ctx.maps.clients.get(ws);
      unpackClient(client, row.data.state);
      ws.seen = Number(row.data.seen) || 0;
      sockets.set(row.id, ws);
      if (now - ws.seen > CLIENT_TTL_MS && row.id !== req.clientId) stale.push(ws);
    }

    return { ctx, timers, sockets, stale, loaded: rows };
  }

  async function drain(timers) {
    for (let round = 0; round < 40; round++) {
      const work = [];
      while (timers.immediates.length) { const fn = timers.immediates.shift(); work.push(Promise.resolve().then(fn)); }
      while (timers.timeouts.length) { const fn = timers.timeouts.shift(); work.push(Promise.resolve().then(fn)); }
      for (const p of timers.pending) work.push(p);
      if (!work.length) {
        await new Promise((r) => setTimeout(r, 0));
        if (!timers.immediates.length && !timers.timeouts.length && !timers.pending.size) return;
        continue;
      }
      await Promise.allSettled(work);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  function snapshot(state) {
    const { ctx, sockets } = state;
    const m = ctx.maps;
    const rows = [];
    for (const msg of m.messages.values()) rows.push(["messages", msg.id, msg]);
    for (const u of m.users.values()) rows.push(["users", u.username, u]);
    for (const [name, g] of m.groups.entries()) rows.push(["groups", name, serializeGroup(name, g)]);
    for (const r of m.rooms.values()) rows.push(["rooms", r.id, serializeRoom(r)]);
    for (const p of m.posts.values()) rows.push(["posts", p.id, p]);
    for (const log of m.roomModerationLogs.values()) rows.push(["logs", log.id, log]);
    const scores = ctx.scores || ctx.mod.roomScores || {};
    for (const [k, v] of Object.entries(scores)) rows.push(["scores", k, v]);
    for (const name of KV_KINDS) rows.push(["kv", name, [...ctx.mod[name].entries()]]);
    for (const [ws, client] of m.clients.entries()) {
      if (ws.readyState !== 1 || !sockets.has(ws.cid)) continue;
      rows.push(["client", ws.cid, { seen: ws.seen, state: packClient(client) }]);
    }
    return rows;
  }

  function diff(loaded, current) {
    const before = new Map(loaded.map((r) => [`${r.kind}\u0000${r.id}`, canon(r.data)]));
    const upserts = [];
    const seen = new Set();
    for (const [kind, id, value] of current) {
      if (id === undefined || id === null) continue;
      const key = `${kind}\u0000${id}`;
      seen.add(key);
      const plain = JSON.parse(JSON.stringify(value));
      const c = canon(plain);
      if (before.get(key) !== c) upserts.push({ kind, id: String(id), data: plain });
    }
    const removals = [];
    for (const r of loaded) if (!seen.has(`${r.kind}\u0000${r.id}`)) removals.push({ kind: r.kind, id: r.id });
    return { upserts, removals };
  }

  async function runChain(handlers, req, res) {
    for (const h of handlers) {
      let advanced = false;
      const r = h(req, res, () => { advanced = true; });
      if (r && typeof r.then === "function") await r;
      if (!advanced) return;
    }
  }

  async function parseRequest(request) {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    const at = parts.indexOf("bunchat");
    const route = `/${parts.slice(at >= 0 ? at + 1 : 0).join("/")}`;
    const token = request.headers.get("x-bc-token") || "";
    const groqKey = request.headers.get("x-groq-key") || "";
    const type = request.headers.get("content-type") || "";
    let body = {};
    let files = {};
    if (type.includes("multipart/form-data")) {
      const form = await request.formData();
      for (const [k, v] of form.entries()) {
        if (typeof v === "string") body[k] = v;
        else files[k] = v;
      }
    } else {
      try { body = await request.json(); } catch { body = {}; }
    }
    let cls = {};
    const rawCls = body.__cls !== undefined ? body.__cls : body.cls;
    try { cls = typeof rawCls === "string" ? JSON.parse(rawCls) : (rawCls || {}); } catch {}
    delete body.__cls;
    delete body.cls;
    return { route, token, groqKey, body, files, cls: cls && typeof cls === "object" ? cls : {}, clientId: body.clientId || request.headers.get("x-bc-client") || "" };
  }

  async function handle(request) {
    if (request.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
    const req = await parseRequest(request);
    const user = readToken(req.token);

    let response;
    let fanout = [];
    let uploads = [];
    let deletes = [];

    await env.transact(async (db) => {
      const rows = await db.load();
      const state = boot(rows, req);
      const { ctx, timers, sockets, stale } = state;
      const now = Date.now();

      for (const ws of stale) if (ws.handlers.close) ws.handlers.close();
      for (const fn of timers.intervals) fn();
      timers.intervals.length = 0;

      if (req.route === "/rpc") {
        const op = req.body.op;
        if (op === "open") {
          const id = crypto.randomUUID();
          const ws = new FakeSocket(ctx, id);
          ws.seen = now;
          sockets.set(id, ws);
          ctx.onConnection(ws);
          req.clientId = id;
          response = { status: 200, body: { ok: true, clientId: id, topic: topicFor(id) } };
        } else {
          const ws = sockets.get(req.clientId);
          if (!ws || ws.readyState !== 1) {
            response = { status: 200, body: { ok: false, gone: true } };
          } else {
            ws.seen = now;
            const client = ctx.maps.clients.get(ws);
            if (op === "msg") {
              const msg = req.body.msg && typeof req.body.msg === "object" ? { ...req.body.msg } : null;
              if (msg) {
                if (msg.type !== "auth" && client.username && client.username !== user) {
                  ws.send(JSON.stringify({ type: "error", error: "Session expired, please log in again." }));
                } else {
                  if (msg.type === "auth") msg.username = user || "";
                  if (ws.handlers.message) await ws.handlers.message(JSON.stringify(msg));
                }
              }
            } else if (op === "close") {
              if (ws.handlers.close) ws.handlers.close();
              ws.readyState = 3;
            }
            response = { status: 200, body: { ok: true } };
          }
        }
      } else {
        const handlers = ctx.app.routes.post[req.route];
        if (!handlers) {
          response = { status: 404, body: { ok: false, error: "Not found" } };
        } else {
          const body = { ...req.body };
          delete body.clientId;
          if (!PUBLIC_ROUTES.has(req.route)) {
            if (!user || !ctx.maps.users.has(user)) {
              response = { status: 401, body: { ok: false, error: "Not authenticated" } };
            } else {
              body.username = user;
            }
          }
          if (req.route === "/register" && body.password) body.password = hashPassword(body.password);
          if (req.route === "/login") {
            const existing = ctx.maps.users.get(body.username);
            if (existing && typeof existing.password === "string" && existing.password.startsWith("pbkdf2$")) {
              body.password = hashPassword(body.password || "", existing.password.split("$")[1]);
            }
          }
          if (!response) {
            const res = {
              statusCode: 200,
              payload: undefined,
              status(code) { this.statusCode = code; return this; },
              json(obj) { this.payload = obj; return this; },
              send(obj) { this.payload = obj; return this; },
            };
            await runChain(handlers, { body, __files: req.files, params: {}, query: {} }, res);
            let payload = res.payload === undefined ? { ok: res.statusCode < 400 } : res.payload;
            if (req.route === "/login" && res.statusCode === 200 && payload && payload.ok) {
              payload = { ...payload, token: issueToken(body.username) };
            }
            response = { status: res.statusCode, body: payload };
          }
        }
      }

      await drain(timers);

      if (response.status >= 400) ctx.uploads.length = 0;
      uploads = ctx.uploads.slice();
      deletes = ctx.deletes.slice();
      if (uploads.length) await env.putObjects(uploads);

      const current = snapshot(state);
      const { upserts, removals } = diff(state.loaded, current);
      await db.save(upserts, removals);

      const live = new Set(current.filter((r) => r[0] === "client").map((r) => r[1]));
      const inline = [];
      const grouped = new Map();
      for (const [cid, d] of ctx.outbox) {
        if (!live.has(cid)) continue;
        if (req.route === "/rpc" && cid === req.clientId) { inline.push(d); continue; }
        if (!grouped.has(cid)) grouped.set(cid, []);
        grouped.get(cid).push(d);
      }
      response.body = response.body && typeof response.body === "object" && req.route === "/rpc"
        ? { ...response.body, out: inline }
        : response.body;
      fanout = [...grouped.entries()].map(([cid, list]) => ({ topic: topicFor(cid), list }));
    });

    await Promise.all([
      deletes.length ? env.removeObjects(deletes).catch(() => {}) : null,
      fanout.length ? env.publish(fanout).catch(() => {}) : null,
    ]);
    return json(response.body, response.status);
  }

  return { handle, readToken, issueToken, topicFor };
}
