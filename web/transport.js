(function () {
  const cfg = window.BUNCHAT_CONFIG;
  const FN = `${cfg.url}/functions/v1/bunchat`;
  const QS = cfg.region ? `?forceFunctionRegion=${encodeURIComponent(cfg.region)}` : "";
  const STORAGE = `${cfg.url}/storage/v1/object/public/bunchat/`;
  const GROQ_KEY = "bunchat:groq-key";
  const TRANSFORMERS = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.1";
  const TOXIC_LABELS = new Set(["toxic", "severe_toxic", "obscene", "insult", "threat", "identity_hate"]);
  const ROUTES = new Set(["/login", "/register", "/logout", "/profile", "/avatar", "/avatar-delete", "/banner", "/banner-delete", "/group-profile", "/group-avatar", "/room-icon", "/create-post", "/upload"]);
  const realFetch = window.fetch.bind(window);
  const sb = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: false } });

  const SESSION = "bunchat:session";
  let token = "";
  try { token = localStorage.getItem(SESSION) || ""; } catch {}
  const keepToken = (value) => {
    token = value || "";
    try {
      if (token) localStorage.setItem(SESSION, token);
      else localStorage.removeItem(SESSION);
    } catch {}
  };

  function readGroqKey() {
    try { return localStorage.getItem(GROQ_KEY) || ""; } catch { return ""; }
  }

  function writeGroqKey(value) {
    try {
      if (value) localStorage.setItem(GROQ_KEY, value);
      else localStorage.removeItem(GROQ_KEY);
    } catch {}
  }

  function rewrite(text) {
    return text.split("\"/storage/").join(`"${STORAGE}`);
  }

  function headers(extra) {
    const h = new Headers(extra || {});
    if (token) h.set("x-bc-token", token);
    const key = readGroqKey();
    if (key) h.set("x-groq-key", key);
    return h;
  }

  let classifier = null;

  function loadClassifier() {
    if (!classifier) {
      classifier = import(TRANSFORMERS)
        .then(async (t) => {
          t.env.allowLocalModels = false;
          const pipe = await t.pipeline("text-classification", "Xenova/toxic-bert", { dtype: "q8" });
          pipe.model.config.problem_type = "multi_label_classification";
          return pipe;
        })
        .catch((err) => {
          classifier = null;
          throw err;
        });
    }
    return classifier;
  }

  function within(promise, ms) {
    return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))]);
  }

  async function toxicity(text) {
    const value = String(text || "").trim();
    if (!value) return null;
    try {
      const pipe = await within(loadClassifier(), 30000);
      const out = await pipe(value, { top_k: null });
      const list = Array.isArray(out[0]) ? out[0] : out;
      let score = 0;
      for (const r of list) if (TOXIC_LABELS.has(String(r.label).toLowerCase())) score = Math.max(score, r.score);
      return score;
    } catch {
      return null;
    }
  }

  async function scoresFor(texts) {
    const out = {};
    for (const t of texts) {
      const value = String(t || "").trim();
      if (!value) continue;
      const score = await toxicity(value);
      if (score !== null) out[value] = score;
    }
    return out;
  }

  function textsForMessage(msg) {
    if (!msg || typeof msg !== "object") return [];
    if (msg.type === "send-text" && msg.scope === "room") return [msg.text];
    if (msg.type === "post-comment") return [msg.text];
    return [];
  }

  function warmIfRoom(msg) {
    if (msg && (msg.type === "join-room" || msg.type === "create-room")) loadClassifier().catch(() => {});
  }

  async function rpc(body, tokenAtSend) {
    const h = new Headers({ "Content-Type": "application/json" });
    const t = tokenAtSend === undefined ? token : tokenAtSend;
    if (t) h.set("x-bc-token", t);
    const key = readGroqKey();
    if (key) h.set("x-groq-key", key);
    const res = await realFetch(`${FN}/rpc${QS}`, { method: "POST", headers: h, body: JSON.stringify(body) });
    const text = await res.text();
    return JSON.parse(text);
  }

  class BunSocket extends EventTarget {
    constructor() {
      super();
      this.readyState = BunSocket.CONNECTING;
      this.queue = Promise.resolve();
      this.channel = null;
      this.beat = null;
      this.connect();
    }

    async connect() {
      try {
        const opened = await rpc({ op: "open" });
        if (!opened.ok) throw new Error("open failed");
        this.clientId = opened.clientId;
        await new Promise((resolve) => {
          let done = false;
          const finish = () => { if (!done) { done = true; resolve(); } };
          this.channel = sb.channel(opened.topic, { config: { broadcast: { self: false } } })
            .on("broadcast", { event: "m" }, ({ payload }) => {
              for (const d of (payload && payload.d) || []) this.deliver(d);
            })
            .subscribe((status) => { if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") finish(); });
          setTimeout(finish, 8000);
        });
        this.readyState = BunSocket.OPEN;
        this.dispatchEvent(new Event("open"));
        for (const d of opened.out || []) this.deliver(d);
        this.beat = setInterval(() => {
          this.queue = this.queue.then(() => this.exchange({ op: "ping", clientId: this.clientId })).catch(() => {});
        }, 20000);
      } catch {
        this.shut();
      }
    }

    deliver(data) {
      if (this.readyState !== BunSocket.OPEN) return;
      this.dispatchEvent(new MessageEvent("message", { data: rewrite(String(data)) }));
    }

    async exchange(body, tokenAtSend) {
      const reply = await rpc(body, tokenAtSend);
      if (reply.gone) return this.shut();
      for (const d of reply.out || []) this.deliver(d);
    }

    send(data) {
      if (this.readyState !== BunSocket.OPEN) return;
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      const tokenAtSend = token;
      warmIfRoom(msg);
      this.queue = this.queue
        .then(async () => {
          const cls = await scoresFor(textsForMessage(msg));
          await this.exchange({ op: "msg", clientId: this.clientId, msg, cls }, tokenAtSend);
        })
        .catch(() => {});
    }

    close() {
      if (this.readyState === BunSocket.OPEN && this.clientId) rpc({ op: "close", clientId: this.clientId }).catch(() => {});
      this.shut();
    }

    shut() {
      if (this.readyState === BunSocket.CLOSED) return;
      this.readyState = BunSocket.CLOSED;
      clearInterval(this.beat);
      if (this.channel) sb.removeChannel(this.channel);
      this.dispatchEvent(new Event("close"));
    }
  }
  BunSocket.CONNECTING = 0;
  BunSocket.OPEN = 1;
  BunSocket.CLOSING = 2;
  BunSocket.CLOSED = 3;

  const sockets = new Set();
  window.BunChatSocket = class extends BunSocket {
    constructor() {
      super();
      sockets.add(this);
    }
  };
  Object.assign(window.BunChatSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });

  window.addEventListener("pagehide", () => {
    for (const s of sockets) {
      if (s.readyState === BunSocket.OPEN && s.clientId) {
        navigator.sendBeacon(`${FN}/rpc${QS}`, new Blob([JSON.stringify({ op: "close", clientId: s.clientId })], { type: "text/plain" }));
      }
    }
  });

  window.fetch = async function (input, init) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    if (!ROUTES.has(url)) return realFetch(input, init);
    const opts = { ...(init || {}) };
    opts.headers = headers(opts.headers);
    if (opts.body instanceof FormData) {
      const texts = [];
      if (url === "/upload" && opts.body.get("scope") === "room") texts.push(opts.body.get("caption"));
      if (url === "/create-post") texts.push(opts.body.get("text"));
      if (texts.length) opts.body.set("__cls", JSON.stringify(await scoresFor(texts)));
    }
    const res = await realFetch(`${FN}${url}${QS}`, opts);
    const text = rewrite(await res.text());
    if (url === "/login") {
      try {
        const data = JSON.parse(text);
        if (data.ok && data.token) keepToken(data.token);
      } catch {}
    }
    if (url === "/logout") keepToken("");
    return new Response(text, { status: res.status, headers: { "Content-Type": "application/json" } });
  };

  function bindKeyInputs() {
    const authInput = document.getElementById("authGroqKeyInput");
    const input = document.getElementById("groqKeyInput");
    const save = document.getElementById("groqKeySave");
    const clear = document.getElementById("groqKeyClear");
    const status = document.getElementById("groqKeyStatus");
    const sync = () => {
      const key = readGroqKey();
      if (authInput) authInput.value = key;
      if (input) input.value = key;
      if (status) status.textContent = key ? "Key saved in this browser." : "No key saved. Toxicity filtering still works without one.";
    };
    if (authInput) authInput.addEventListener("change", () => { writeGroqKey(authInput.value.trim()); sync(); });
    if (save) save.addEventListener("click", () => { writeGroqKey((input.value || "").trim()); sync(); });
    if (clear) clear.addEventListener("click", () => { writeGroqKey(""); sync(); });
    sync();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindKeyInputs);
  else bindKeyInputs();
})();
