export function createCore(__ctx, setTimeout, setInterval, setImmediate, fetch, process, __dirname) {
var __bunchat = (() => {
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __commonJS = (cb, mod) => function __require() {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  };

  // edge/shims/express.js
  var require_express = __commonJS({
    "edge/shims/express.js"(exports, module) {
      function express2() {
        const routes = { get: {}, post: {} };
        const app2 = {
          routes,
          set() {
          },
          use() {
          },
          get(path2, ...handlers) {
            routes.get[path2] = handlers;
          },
          post(path2, ...handlers) {
            routes.post[path2] = handlers;
          }
        };
        __ctx.app = app2;
        return app2;
      }
      express2.json = () => null;
      express2.static = () => null;
      module.exports = express2;
    }
  });

  // edge/shims/http.js
  var require_http = __commonJS({
    "edge/shims/http.js"(exports, module) {
      module.exports = { createServer: () => ({ listen() {
      } }) };
    }
  });

  // edge/shims/path.js
  var require_path = __commonJS({
    "edge/shims/path.js"(exports, module) {
      function basename(p) {
        return String(p).split(/[\/]/).pop();
      }
      function extname(p) {
        const b = basename(p);
        const i = b.lastIndexOf(".");
        return i > 0 ? b.slice(i) : "";
      }
      function join(...parts) {
        return parts.filter(Boolean).join("/").replace(/\/+/g, "/");
      }
      module.exports = { basename, extname, join };
    }
  });

  // edge/shims/fs.js
  var require_fs = __commonJS({
    "edge/shims/fs.js"(exports, module) {
      var base = (p) => String(p).split(/[\/]/).pop();
      module.exports = {
        existsSync: () => true,
        mkdirSync: () => {
        },
        unlinkSync: (p) => {
          __ctx.deletes.push(base(p));
        }
      };
    }
  });

  // edge/shims/multer.js
  var require_multer = __commonJS({
    "edge/shims/multer.js"(exports, module) {
      function multer2(options) {
        const storage = options && options.storage || {};
        return {
          single: (field) => (req, _res, next) => {
            const file = req.__files && req.__files[field];
            if (!file) return next();
            const info = { originalname: file.name || "upload", mimetype: file.type || "" };
            const finish = (_err, filename) => {
              req.file = { ...info, filename, size: file.size };
              __ctx.uploads.push({ filename, file });
              next();
            };
            if (typeof storage.filename === "function") storage.filename(req, info, finish);
            else finish(null, info.originalname);
          }
        };
      }
      multer2.diskStorage = (opts) => opts;
      module.exports = multer2;
    }
  });

  // edge/shims/ws.js
  var require_ws = __commonJS({
    "edge/shims/ws.js"(exports, module) {
      var WebSocketServer2 = class {
        on(event, handler) {
          if (event === "connection") __ctx.onConnection = handler;
        }
      };
      module.exports = { WebSocketServer: WebSocketServer2 };
    }
  });

  // edge/shims/crypto.js
  var require_crypto = __commonJS({
    "edge/shims/crypto.js"(exports, module) {
      module.exports = __ctx.crypto;
    }
  });

  // edge/shims/db.js
  var require_db = __commonJS({
    "edge/shims/db.js"(exports, module) {
      var pick = (name) => () => __ctx.data[name];
      module.exports = {
        getDB() {
        },
        loadMessages: pick("messages"),
        loadUsers: pick("users"),
        loadGroups: pick("groups"),
        loadRooms: pick("rooms"),
        loadPosts: pick("posts"),
        loadModerationScores: () => ({ ...__ctx.data.scores }),
        loadRoomModerationLogs: pick("logs"),
        syncMessages() {
        },
        syncUsers() {
        },
        syncGroups() {
        },
        syncRooms() {
        },
        syncPosts() {
        },
        syncModerationScores(scores) {
          __ctx.scores = scores;
        },
        syncRoomModerationLogs() {
        }
      };
    }
  });

  // moderation.js
  var require_moderation = __commonJS({
    "moderation.js"(exports, module) {
      var crypto = require_crypto();
      var db2 = require_db();
      var PYTHON_URL = process.env.MODERATION_URL || "http://localhost:5050";
      var MSS_DEFAULT = 100;
      var MSS_MINOR = -5;
      var MSS_MAJOR = -20;
      var MSS_REDEMPTION = 15;
      var MSS_RECOVERY_PER_MSG = 1;
      var MSS_IRRITATION = 80;
      var MSS_MUTE = 40;
      var RATE_LIMIT_MSGS = 5;
      var RATE_LIMIT_WINDOW_MS = 1e4;
      var CONTEXT_WINDOW = 5;
      var MUTE_DURATIONS = [
        5 * 6e4,
        // 1st mute: 5 minutes
        60 * 6e4,
        // 2nd mute: 1 hour
        6 * 60 * 6e4,
        // 3rd mute: 6 hours
        24 * 60 * 6e4
        // 4th+: 24 hours
      ];
      var REPEAT_WINDOW_MS = 5 * 6e4;
      var REPEAT_MAX = 2;
      var roomScores = {};
      function _loadScores() {
        try {
          roomScores = db2.loadModerationScores();
        } catch (e) {
          console.error("[Moderation] Failed to load scores:", e.message);
          roomScores = {};
        }
      }
      var _savePending = false;
      function _saveScores() {
        if (_savePending) return;
        _savePending = true;
        setImmediate(() => {
          _savePending = false;
          try {
            db2.syncModerationScores(roomScores);
          } catch (e) {
            console.error("[Moderation] Failed to save scores:", e.message);
          }
        });
      }
      _loadScores();
      function _key(roomId, username) {
        return `${roomId}::${username}`;
      }
      function getRecord(roomId, username) {
        const k = _key(roomId, username);
        if (!roomScores[k]) {
          roomScores[k] = {
            score: MSS_DEFAULT,
            lastCleanTs: Date.now(),
            muteCount: 0,
            muteUntil: null,
            manualMute: false,
            manualMuteUntil: null,
            toxicHashes: []
          };
        } else {
          if (typeof roomScores[k].manualMute !== "boolean") roomScores[k].manualMute = false;
          if (typeof roomScores[k].manualMuteUntil !== "number") roomScores[k].manualMuteUntil = null;
          if (!Array.isArray(roomScores[k].toxicHashes)) roomScores[k].toxicHashes = [];
          if (typeof roomScores[k].muteCount !== "number") roomScores[k].muteCount = 0;
          if (typeof roomScores[k].score !== "number") roomScores[k].score = MSS_DEFAULT;
        }
        return roomScores[k];
      }
      function getMSS(roomId, username) {
        const rec = getRecord(roomId, username);
        return rec;
      }
      function getMSSGlobal(username) {
        let lowest = MSS_DEFAULT;
        for (const k of Object.keys(roomScores)) {
          if (k.endsWith(`::${username}`)) {
            lowest = Math.min(lowest, roomScores[k].score);
          }
        }
        return { score: lowest };
      }
      function applyMSS(roomId, username, delta) {
        const rec = getRecord(roomId, username);
        rec.score = Math.max(0, Math.min(MSS_DEFAULT, rec.score + delta));
        rec.lastCleanTs = Date.now();
        _saveScores();
        return rec.score;
      }
      function isMuted(roomId, username) {
        const rec = getRecord(roomId, username);
        if (rec.manualMute) {
          if (!rec.manualMuteUntil) return true;
          if (Date.now() < rec.manualMuteUntil) return true;
          rec.manualMute = false;
          rec.manualMuteUntil = null;
          _saveScores();
        }
        if (rec.muteUntil && Date.now() < rec.muteUntil) return true;
        if (rec.muteUntil && Date.now() >= rec.muteUntil) {
          rec.muteUntil = null;
          rec.score = Math.max(rec.score, MSS_MUTE + 5);
          _saveScores();
        }
        return rec.score < MSS_MUTE;
      }
      function isManuallyMuted(roomId, username) {
        const rec = getRecord(roomId, username);
        if (rec.manualMute && rec.manualMuteUntil && Date.now() >= rec.manualMuteUntil) {
          rec.manualMute = false;
          rec.manualMuteUntil = null;
          _saveScores();
        }
        return !!rec.manualMute;
      }
      function isUserMutedInAnyRoom(username) {
        for (const k of Object.keys(roomScores)) {
          if (k.endsWith(`::${username}`)) {
            const rec = roomScores[k];
            if (rec.muteUntil && Date.now() < rec.muteUntil) return true;
            if (rec.score < MSS_MUTE) return true;
          }
        }
        return false;
      }
      function canRemoveRoom(roomId, username) {
        if (isManuallyMuted(roomId, username)) return true;
        return !isMuted(roomId, username);
      }
      function muteUserManual(roomId, username, durationMs) {
        const rec = getRecord(roomId, username);
        rec.manualMute = true;
        rec.manualMuteUntil = Number.isFinite(durationMs) && durationMs > 0 ? Date.now() + durationMs : null;
        _saveScores();
        return {
          score: rec.score,
          muteUntil: rec.manualMuteUntil,
          forever: !rec.manualMuteUntil
        };
      }
      function unmuteUser(roomId, username) {
        const rec = getRecord(roomId, username);
        rec.manualMute = false;
        rec.manualMuteUntil = null;
        rec.muteUntil = null;
        rec.score = Math.max(rec.score, MSS_MUTE + 10);
        _saveScores();
        return rec.score;
      }
      function applyProgressiveMute(roomId, username) {
        const rec = getRecord(roomId, username);
        const idx = Math.min(rec.muteCount, MUTE_DURATIONS.length - 1);
        const duration = MUTE_DURATIONS[idx];
        rec.muteUntil = Date.now() + duration;
        rec.muteCount++;
        _saveScores();
        const mins = Math.round(duration / 6e4);
        const label = mins >= 60 ? `${Math.round(mins / 60)} hour(s)` : `${mins} minute(s)`;
        return { duration, label };
      }
      function _textHash(text) {
        return crypto.createHash("md5").update(text.trim().toLowerCase()).digest("hex");
      }
      function checkRepeatToxic(roomId, username, text) {
        const rec = getRecord(roomId, username);
        const hash = _textHash(text);
        const now = Date.now();
        rec.toxicHashes = (rec.toxicHashes || []).filter((h) => now - h.ts < REPEAT_WINDOW_MS);
        const sameCount = rec.toxicHashes.filter((h) => h.hash === hash).length;
        rec.toxicHashes.push({ hash, ts: now });
        _saveScores();
        return sameCount >= REPEAT_MAX;
      }
      var rateBuckets = /* @__PURE__ */ new Map();
      function checkRateLimit(username) {
        const now = Date.now();
        if (!rateBuckets.has(username)) rateBuckets.set(username, []);
        const bucket = rateBuckets.get(username);
        while (bucket.length && bucket[0] < now - RATE_LIMIT_WINDOW_MS) bucket.shift();
        bucket.push(now);
        return bucket.length > RATE_LIMIT_MSGS;
      }
      var therapistSentTs = /* @__PURE__ */ new Map();
      async function pyClassify(text) {
        try {
          const resp = await fetch(`${PYTHON_URL}/classify`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text })
          });
          return await resp.json();
        } catch (e) {
          console.error("[Moderation] Python /classify error:", e.message);
          return { label: "error", score: 0, verdict: "safe" };
        }
      }
      async function pyJudge(text, context, username) {
        try {
          const resp = await fetch(`${PYTHON_URL}/judge`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text, context, username })
          });
          const data = await resp.json();
          return data.verdict || "fun";
        } catch (e) {
          console.error("[Moderation] Python /judge error:", e.message);
          return "fun";
        }
      }
      async function pyTherapist(username, toxicMsg, context) {
        try {
          const resp = await fetch(`${PYTHON_URL}/therapist`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, toxicMsg, context })
          });
          const data = await resp.json();
          return data.dm || null;
        } catch (e) {
          console.error("[Moderation] Python /therapist error:", e.message);
          return null;
        }
      }
      async function pyTroll(trollMsg, trollerName, targetName, context) {
        try {
          const resp = await fetch(`${PYTHON_URL}/troll`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ trollMsg, trollerName, targetName, context })
          });
          const data = await resp.json();
          return data.reply || null;
        } catch (e) {
          console.error("[Moderation] Python /troll error:", e.message);
          return null;
        }
      }
      var trollCounters = /* @__PURE__ */ new Map();
      async function moderate(opts) {
        const {
          username,
          text,
          roomId,
          isAdminOrOwner,
          roomMode,
          roomMembers,
          getRecentMsgs,
          sendToSender,
          sendTherapistDM: sendTherapistDM2,
          onModerationAction
        } = opts;
        const toxicFilter = roomMode ? roomMode.toxicFilter : true;
        const trollMode = roomMode ? roomMode.trollMode : false;
        if (!toxicFilter && !trollMode) {
          const rec = getRecord(roomId, username);
          return { action: "pass", mss: rec.score };
        }
        if (isAdminOrOwner) {
          const rec = getRecord(roomId, username);
          return { action: "pass", mss: rec.score };
        }
        if (trollMode) {
          const rec = getRecord(roomId, username);
          const l12 = await pyClassify(text);
          let isTrolling = l12.verdict === "block";
          if (l12.verdict === "suspicious") {
            const contextTexts = getRecentMsgs().slice(-CONTEXT_WINDOW);
            const verdict = await pyJudge(text, contextTexts, username);
            isTrolling = verdict === "trolling";
          }
          if (isTrolling) {
            const count = (trollCounters.get(roomId) || 0) + 1;
            trollCounters.set(roomId, count);
            if (count % 3 === 0) {
              let targetName = "";
              if (roomMembers && roomMembers.length) {
                const lower = text.toLowerCase();
                for (const member of roomMembers) {
                  if (member !== username && lower.includes(member.toLowerCase())) {
                    targetName = member;
                    break;
                  }
                }
              }
              const contextTexts = getRecentMsgs().slice(-CONTEXT_WINDOW);
              const trollReply = await pyTroll(text, username, targetName, contextTexts);
              return { action: "pass", mss: rec.score, trollReply: trollReply || null };
            }
          }
          return { action: "pass", mss: rec.score };
        }
        if (isMuted(roomId, username)) {
          const rec = getRecord(roomId, username);
          const remaining = rec.muteUntil ? Math.max(0, rec.muteUntil - Date.now()) : 0;
          const mins = Math.ceil(remaining / 6e4);
          return {
            action: "muted",
            mss: rec.score,
            muteLabel: remaining > 0 ? `${mins} minute(s) remaining` : "score too low"
          };
        }
        const spamming = checkRateLimit(username);
        const l1 = await pyClassify(text);
        if (l1.verdict === "block") {
          const repeatAutoMute = checkRepeatToxic(roomId, username, text);
          const newScore = applyMSS(roomId, username, MSS_MAJOR);
          const blockReason = "Your message was not delivered because it was flagged as harmful content.";
          sendToSender({
            type: "moderation-block",
            reason: blockReason,
            mss: newScore,
            roomId
          });
          if (typeof onModerationAction === "function") {
            onModerationAction({ action: "blocked", reason: blockReason });
          }
          if (newScore < MSS_MUTE || repeatAutoMute) {
            const muteInfo = applyProgressiveMute(roomId, username);
            sendToSender({
              type: "moderation-muted",
              mss: newScore,
              roomId,
              message: repeatAutoMute ? `You have been muted for ${muteInfo.label} for repeatedly sending toxic messages.` : `You have been muted for ${muteInfo.label}. Please take a break.`
            });
          }
          if (newScore < MSS_IRRITATION) {
            triggerTherapist(username, text, getRecentMsgs(), sendTherapistDM2);
          }
          return { action: "block", mss: newScore };
        }
        if (l1.verdict === "safe" && !spamming) {
          const rec = getRecord(roomId, username);
          if (rec.score < MSS_DEFAULT) {
            applyMSS(roomId, username, MSS_RECOVERY_PER_MSG);
          }
          rec.lastCleanTs = Date.now();
          return { action: "pass", mss: rec.score };
        }
        const mss = getRecord(roomId, username).score;
        setImmediate(async () => {
          try {
            const contextTexts = getRecentMsgs().slice(-CONTEXT_WINDOW);
            const verdict = await pyJudge(text, contextTexts, username);
            if (verdict === "trolling") {
              const repeatAutoMute = checkRepeatToxic(roomId, username, text);
              const newScore = applyMSS(roomId, username, MSS_MINOR);
              const flagReason = "Your message was flagged for trolling or abusive intent by the moderation bot.";
              sendToSender({
                type: "moderation-flag",
                messageText: text,
                reason: flagReason,
                mss: newScore,
                roomId
              });
              if (typeof onModerationAction === "function") {
                onModerationAction({ action: "flagged", reason: flagReason });
              }
              if (newScore < MSS_MUTE || repeatAutoMute) {
                const muteInfo = applyProgressiveMute(roomId, username);
                sendToSender({
                  type: "moderation-muted",
                  mss: newScore,
                  roomId,
                  message: repeatAutoMute ? `You have been muted for ${muteInfo.label} for repeatedly sending toxic messages.` : `You have been muted for ${muteInfo.label}. Cool down and try again later.`
                });
              }
              if (newScore < MSS_IRRITATION) {
                triggerTherapist(username, text, contextTexts, sendTherapistDM2);
              }
            } else {
              const rec = getRecord(roomId, username);
              if (rec.score < MSS_DEFAULT) {
                applyMSS(roomId, username, MSS_RECOVERY_PER_MSG);
              }
              rec.lastCleanTs = Date.now();
            }
          } catch (e) {
            console.error("[Moderation] Layer-2 async error:", e.message);
          }
        });
        return { action: "pass", mss };
      }
      async function triggerTherapist(username, toxicMsg, contextTexts, sendTherapistDM2) {
        const now = Date.now();
        const last = therapistSentTs.get(username) || 0;
        if (now - last < 6e4) return;
        therapistSentTs.set(username, now);
        const fallback = `Hey ${username}, things seem a bit intense. Take a quick break and come back refreshed! \u{1F642}`;
        try {
          const dm = await pyTherapist(username, toxicMsg, contextTexts);
          sendTherapistDM2(username, dm || fallback);
        } catch (e) {
          console.error("[Moderation] Therapist error:", e.message);
          sendTherapistDM2(username, fallback);
        }
      }
      function checkRedemption(roomId, username) {
        const last = therapistSentTs.get(username) || 0;
        if (!last) return;
        if (Date.now() - last < 5 * 6e4) {
          applyMSS(roomId, username, MSS_REDEMPTION);
          therapistSentTs.delete(username);
          return true;
        }
        return false;
      }
      function getAllRoomMSS(username) {
        const out = {};
        for (const k of Object.keys(roomScores)) {
          if (k.endsWith(`::${username}`)) {
            const roomId = k.slice(0, k.indexOf("::"));
            out[roomId] = {
              score: roomScores[k].score,
              muted: isMuted(roomId, username),
              muteUntil: roomScores[k].manualMuteUntil || roomScores[k].muteUntil || null
            };
          }
        }
        return out;
      }
      async function classifyOnly(text) {
        if (!text || !text.trim()) return null;
        try {
          const l1 = await pyClassify(text);
          if (l1.verdict === "block" || l1.verdict === "toxic" || l1.verdict === "hate") {
            return { blocked: true, flagged: false, reason: "Your message was blocked for containing toxic or hateful content." };
          }
          if (l1.verdict === "suspicious" || l1.verdict === "offensive" || l1.verdict === "flag") {
            return { blocked: false, flagged: true, reason: "Your message may contain inappropriate content. Please keep it respectful." };
          }
          return null;
        } catch (e) {
          return null;
        }
      }
      module.exports = {
        moderate,
        classifyOnly,
        getMSS,
        getMSSGlobal,
        getAllRoomMSS,
        applyMSS,
        isMuted,
        isManuallyMuted,
        isUserMutedInAnyRoom,
        canRemoveRoom,
        muteUserManual,
        unmuteUser,
        checkRedemption,
        checkRateLimit,
        MSS_DEFAULT,
        MSS_IRRITATION,
        MSS_MUTE
      };
      __ctx.mod = { get roomScores() {
        return roomScores;
      }, rateBuckets, therapistSentTs, trollCounters };
    }
  });

  // server.js
  var express = require_express();
  var http = require_http();
  var path = require_path();
  var fs = require_fs();
  var multer = require_multer();
  var { WebSocketServer } = require_ws();
  var { randomUUID } = require_crypto();
  var moderation = require_moderation();
  var db = require_db();
  var app = express();
  var server = http.createServer(app);
  var wss = new WebSocketServer({ server });
  app.set("view engine", "pug");
  app.set("views", path.join(__dirname, "views"));
  app.use(express.json());
  app.use(express.static(path.join(__dirname, "public")));
  app.use("/storage", express.static(path.join(__dirname, "storage")));
  var storageDir = path.join(__dirname, "storage");
  if (!fs.existsSync(storageDir)) fs.mkdirSync(storageDir, { recursive: true });
  var upload = multer({
    storage: multer.diskStorage({
      destination: storageDir,
      filename: (_req, file, cb) => cb(null, `${randomUUID()}${path.extname(file.originalname) || ".jpg"}`)
    })
  });
  var clients = /* @__PURE__ */ new Map();
  var messages = /* @__PURE__ */ new Map();
  var users = /* @__PURE__ */ new Map();
  var groups = /* @__PURE__ */ new Map();
  var rooms = /* @__PURE__ */ new Map();
  var posts = /* @__PURE__ */ new Map();
  var roomModerationLogs = /* @__PURE__ */ new Map();
  var ROOM_IDLE_MS = 10 * 60 * 1e3;
  var OTP_REGEX = /\b(?:\d{4}|\d{6})\b/;
  var ROOM_SPAM_WINDOW_MS = 60 * 1e3;
  var ROOM_SPAM_THRESHOLD = 30;
  var ROOM_SLOWDOWN_MS = 10 * 1e3;
  var ROOM_SLOWDOWN_DURATION_MS = 10 * 60 * 1e3;
  var POST_TTL_MS = 24 * 60 * 60 * 1e3;
  var roomSpamState = /* @__PURE__ */ new Map();
  function isPostExpired(post, nowTs) {
    const now = Number(nowTs) || Date.now();
    const ts = Number(post && post.ts) || 0;
    return !ts || now - ts >= POST_TTL_MS;
  }
  function removePostMediaFile(post) {
    if (!post || !post.photoUrl) return;
    const fp = path.join(storageDir, path.basename(post.photoUrl));
    try {
      fs.unlinkSync(fp);
    } catch {
    }
  }
  function purgeExpiredPosts(options) {
    const opts = options || {};
    const shouldBroadcast = opts.broadcast !== false;
    const now = Date.now();
    const deletedIds = [];
    for (const [postId, post] of posts.entries()) {
      if (!isPostExpired(post, now)) continue;
      removePostMediaFile(post);
      posts.delete(postId);
      deletedIds.push(postId);
    }
    if (!deletedIds.length) return [];
    savePosts();
    if (shouldBroadcast) {
      deletedIds.forEach(function(postId) {
        broadcast({ type: "post-deleted", postId });
      });
    }
    return deletedIds;
  }
  function roomSpamKey(roomId, username) {
    return `${roomId}::${username}`;
  }
  function checkRoomSpam(roomId, username, immune) {
    if (immune) return { ok: true, justActivated: false };
    const now = Date.now();
    const key = roomSpamKey(roomId, username);
    const state = roomSpamState.get(key) || { hits: [], slowUntil: 0, lastSentAt: 0 };
    state.hits = state.hits.filter((ts) => now - ts <= ROOM_SPAM_WINDOW_MS);
    if (state.slowUntil > now) {
      const nextAllowedAt = state.lastSentAt + ROOM_SLOWDOWN_MS;
      if (now < nextAllowedAt) {
        roomSpamState.set(key, state);
        return {
          ok: false,
          justActivated: false,
          waitMs: Math.max(0, nextAllowedAt - now),
          slowRemainingMs: state.slowUntil - now
        };
      }
      state.lastSentAt = now;
      state.hits.push(now);
      roomSpamState.set(key, state);
      return { ok: true, justActivated: false };
    }
    state.hits.push(now);
    let justActivated = false;
    if (state.hits.length > ROOM_SPAM_THRESHOLD) {
      state.slowUntil = now + ROOM_SLOWDOWN_DURATION_MS;
      state.lastSentAt = now;
      justActivated = true;
    }
    roomSpamState.set(key, state);
    return { ok: true, justActivated };
  }
  function load() {
    try {
      for (const m of db.loadMessages())
        if (m?.id) messages.set(m.id, m);
    } catch {
    }
    try {
      for (const u of db.loadUsers())
        if (u?.username) users.set(u.username, {
          ...u,
          dmBlocks: u.dmBlocks && typeof u.dmBlocks === "object" ? u.dmBlocks : {},
          roomList: Array.isArray(u.roomList) ? u.roomList : [],
          lastSeen: u.lastSeen || 0,
          lastLogout: u.lastLogout || 0
        });
    } catch {
    }
    try {
      for (const g of db.loadGroups())
        if (g?.name)
          groups.set(g.name, {
            code: g.code,
            owner: g.owner,
            admins: new Set(g.admins || []),
            members: new Set(g.members || []),
            banned: new Set(g.banned || []),
            pendingRequests: new Set(g.pendingRequests || []),
            requireApproval: g.requireApproval || false,
            description: g.description || "",
            pfpUrl: g.pfpUrl || ""
          });
    } catch {
    }
    try {
      for (const r of db.loadRooms())
        if (r?.id || r?.name) {
          const owner = r.owner || r.createdBy || "";
          const rid = r.id || makeRoomId(r.name || "Room", owner || "user");
          rooms.set(rid, {
            id: rid,
            name: r.name || "Room",
            owner,
            admins: new Set(r.admins || []),
            members: new Set(r.members || []),
            banned: new Set(r.banned || []),
            description: r.description || "",
            iconUrl: r.iconUrl || "",
            toxicFilter: r.toxicFilter !== void 0 ? r.toxicFilter : true,
            trollMode: r.trollMode || false,
            ts: r.ts || Date.now()
          });
        }
    } catch {
    }
    try {
      for (const p of db.loadPosts())
        if (p?.id) posts.set(p.id, p);
    } catch {
    }
    try {
      for (const log of db.loadRoomModerationLogs()) {
        if (!log?.id || !log?.roomId) continue;
        roomModerationLogs.set(log.id, {
          id: log.id,
          roomId: log.roomId,
          username: log.username || "",
          text: log.text || "",
          action: log.action === "blocked" ? "blocked" : "flagged",
          reason: log.reason || "Flagged by moderation",
          ts: Number(log.ts) || Date.now()
        });
      }
    } catch {
    }
  }
  var saveMessages = () => db.syncMessages(messages);
  var saveUsers = () => db.syncUsers(users);
  var saveGroups = () => db.syncGroups(groups);
  var saveRooms = () => db.syncRooms(rooms);
  var savePosts = () => db.syncPosts(posts);
  var saveRoomModerationLogs = () => db.syncRoomModerationLogs(roomModerationLogs);
  load();
  purgeExpiredPosts({ broadcast: false });
  var send = (ws, obj) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
  };
  var broadcast = (obj) => {
    const d = JSON.stringify(obj);
    for (const ws of clients.keys()) if (ws.readyState === ws.OPEN) ws.send(d);
  };
  var sendToGroup = (gName, obj) => {
    const grp = groups.get(gName);
    if (!grp) return;
    const d = JSON.stringify(obj);
    for (const [ws, c] of clients.entries())
      if (c.username && grp.members.has(c.username) && ws.readyState === ws.OPEN) ws.send(d);
  };
  var sendToUser = (username, obj) => {
    const d = JSON.stringify(obj);
    for (const [ws, c] of clients.entries())
      if (c.username === username && ws.readyState === ws.OPEN) ws.send(d);
  };
  var emitGroupSystemMsg = (groupName, text) => {
    const id = randomUUID();
    const entry = {
      id,
      kind: "system",
      from: "__system__",
      text,
      scope: "group",
      group: groupName,
      dm: null,
      recipient: null,
      room: null,
      roomName: null,
      replyTo: null,
      ts: Date.now()
    };
    messages.set(id, entry);
    saveMessages();
    sendToGroup(groupName, { type: "new-message", message: entry });
  };
  var sendToRoom = (roomId, obj) => {
    const d = JSON.stringify(obj);
    for (const [ws, c] of clients.entries())
      if (c.username && c.joinedRooms && c.joinedRooms.has(roomId) && ws.readyState === ws.OPEN) ws.send(d);
  };
  var onlineUsers = () => {
    const s = /* @__PURE__ */ new Set();
    for (const c of clients.values()) if (c.username) s.add(c.username);
    return [...s];
  };
  var allUsernames = () => [...users.keys()];
  function normalizeMentionToken(value) {
    return String(value || "").trim().toLowerCase();
  }
  function parseMentionTokens(text) {
    const content = String(text || "");
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    const re = /(^|\s)@([a-zA-Z0-9._-]+)/g;
    let m;
    while ((m = re.exec(content)) !== null) {
      const token = normalizeMentionToken(m[2]);
      if (!token || seen.has(token)) continue;
      seen.add(token);
      out.push(token);
    }
    return out;
  }
  function hasGroupOrRoomAdminRole(scope, scopeId, username) {
    if (scope === "group") {
      const grp = groups.get(scopeId);
      return !!(grp && (grp.owner === username || grp.admins && grp.admins.has(username)));
    }
    if (scope === "room") {
      const room = rooms.get(scopeId);
      return !!(room && isRoomOwnerOrAdmin(room, username));
    }
    return false;
  }
  function resolveMentionUsersForScope({ text, scope, groupName, roomId, sender }) {
    const tokens = parseMentionTokens(text);
    const mentionUsers = /* @__PURE__ */ new Set();
    let mentionHere = false;
    let mentionEveryone = false;
    if (scope === "group") {
      const grp = groups.get(groupName);
      if (!grp) return { mentionUsers: [], mentionHere: false, mentionEveryone: false, requiresSpecialRole: false };
      const memberMap = /* @__PURE__ */ new Map();
      for (const u of grp.members || []) memberMap.set(normalizeMentionToken(u), u);
      for (const tk of tokens) {
        if (tk === "everyone") mentionEveryone = true;
        else if (tk === "here") mentionHere = true;
        else if (memberMap.has(tk)) mentionUsers.add(memberMap.get(tk));
      }
      if (mentionEveryone) {
        for (const u of grp.members || []) if (u !== sender) mentionUsers.add(u);
      }
      if (mentionHere) {
        const online = new Set(onlineUsers());
        for (const u of grp.members || []) {
          if (u !== sender && online.has(u)) mentionUsers.add(u);
        }
      }
      return {
        mentionUsers: [...mentionUsers],
        mentionHere,
        mentionEveryone,
        requiresSpecialRole: mentionHere || mentionEveryone
      };
    }
    if (scope === "room") {
      const room = rooms.get(roomId);
      if (!room) return { mentionUsers: [], mentionHere: false, mentionEveryone: false, requiresSpecialRole: false };
      const memberMap = /* @__PURE__ */ new Map();
      for (const u of room.members || []) memberMap.set(normalizeMentionToken(u), u);
      for (const tk of tokens) {
        if (tk === "here") mentionHere = true;
        else if (tk === "everyone") {
        } else if (memberMap.has(tk)) mentionUsers.add(memberMap.get(tk));
      }
      if (mentionHere) {
        const online = new Set(roomOnlineUsers(roomId));
        for (const u of online) if (u !== sender) mentionUsers.add(u);
      }
      return {
        mentionUsers: [...mentionUsers],
        mentionHere,
        mentionEveryone: false,
        requiresSpecialRole: mentionHere
      };
    }
    if (scope === "dm") {
      return {
        mentionUsers: [],
        mentionHere: false,
        mentionEveryone: false,
        requiresSpecialRole: false
      };
    }
    return { mentionUsers: [], mentionHere: false, mentionEveryone: false, requiresSpecialRole: false };
  }
  function isDmBlockedBy(blockerUsername, targetUsername) {
    const blocker = users.get(blockerUsername);
    if (!blocker || !blocker.dmBlocks || typeof blocker.dmBlocks !== "object") return false;
    return !!blocker.dmBlocks[targetUsername];
  }
  var userProfile = (u) => ({
    username: u.username,
    avatarColor: u.avatarColor || "#2d88ff",
    pfpUrl: u.pfpUrl || "",
    about: u.about || "",
    status: u.status || "online",
    lastSeen: u.lastSeen || 0,
    lastLogout: u.lastLogout || 0,
    accentColor: u.accentColor || "",
    accentColor2: u.accentColor2 || "",
    bannerColor: u.bannerColor || "",
    bannerUrl: u.bannerUrl || "",
    bannerPosition: u.bannerPosition != null ? u.bannerPosition : 50,
    profileDecoration: u.profileDecoration || "",
    githubUsername: u.githubUsername || ""
  });
  var allUserProfiles = () => [...users.values()].map(userProfile);
  var groupSummaries = () => [...groups.entries()].map(([name, g]) => ({
    name,
    owner: g.owner,
    admins: [...g.admins || []],
    memberCount: g.members.size,
    description: g.description || "",
    pfpUrl: g.pfpUrl || ""
  }));
  var roomOnlineCount = (roomId) => {
    let n = 0;
    for (const c of clients.values()) {
      if (c.username && c.joinedRooms && c.joinedRooms.has(roomId)) n += 1;
    }
    return n;
  };
  var roomOnlineUsers = (roomId) => {
    const names = /* @__PURE__ */ new Set();
    for (const c of clients.values()) {
      if (c.username && c.joinedRooms && c.joinedRooms.has(roomId)) names.add(c.username);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  };
  var roomCatalog = () => [...rooms.values()].map((r) => ({
    id: r.id,
    name: r.name,
    owner: r.owner,
    admins: [...r.admins || []],
    members: [...r.members || []],
    banned: [...r.banned || []],
    description: r.description || "",
    iconUrl: r.iconUrl || "",
    ts: r.ts || Date.now(),
    onlineCount: roomOnlineCount(r.id)
  })).sort((a, b) => (b.members.length || 0) - (a.members.length || 0));
  function ensureUserRoomList(username) {
    const user = users.get(username);
    if (!user) return [];
    if (!Array.isArray(user.roomList)) user.roomList = [];
    return user.roomList;
  }
  function addRoomToUserList(username, roomId) {
    const list = ensureUserRoomList(username);
    if (!list.includes(roomId)) {
      list.push(roomId);
      saveUsers();
    }
  }
  function makeRoomId(name, owner) {
    const safeName = (name || "room").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "room";
    const safeOwner = (owner || "user").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "user";
    return `${safeName}_${safeOwner}_${randomUUID().slice(0, 8)}`;
  }
  function isRoomOwnerOrAdmin(room, username) {
    return room && (room.owner === username || room.admins && room.admins.has(username));
  }
  function roomDetail(roomId) {
    const r = rooms.get(roomId);
    if (!r) return null;
    const mutedUsers = [];
    for (const m of r.members || []) {
      if (moderation.isMuted(roomId, m)) {
        const rec = moderation.getMSS(roomId, m);
        mutedUsers.push({ username: m, muteUntil: rec.manualMuteUntil || rec.muteUntil || null, score: rec.score, manual: !!moderation.isManuallyMuted(roomId, m) });
      }
    }
    const online = roomOnlineUsers(roomId);
    const onlineSet = new Set(online);
    const offlineUsers = [];
    for (const u of users.values()) {
      if (!Array.isArray(u.roomList)) continue;
      if (!u.roomList.includes(roomId)) continue;
      if (onlineSet.has(u.username)) continue;
      offlineUsers.push(u.username);
    }
    offlineUsers.sort((a, b) => a.localeCompare(b));
    return {
      id: r.id,
      name: r.name,
      owner: r.owner,
      admins: [...r.admins || []],
      members: [...r.members || []],
      banned: [...r.banned || []],
      description: r.description || "",
      iconUrl: r.iconUrl || "",
      onlineCount: roomOnlineCount(r.id),
      onlineUsers: online,
      offlineUsers,
      mutedUsers,
      toxicFilter: r.toxicFilter !== void 0 ? r.toxicFilter : true,
      trollMode: r.trollMode || false,
      ts: r.ts || Date.now()
    };
  }
  function roomListForUser(username) {
    const list = ensureUserRoomList(username);
    const out = [];
    for (const roomId of list) {
      const detail = roomDetail(roomId);
      if (detail) out.push(detail);
    }
    return out;
  }
  function getRoomModerationLogs(roomId) {
    return [...roomModerationLogs.values()].filter((log) => log.roomId === roomId).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  }
  function addRoomModerationLog(entry) {
    if (!entry?.roomId || !entry?.username) return;
    const id = randomUUID();
    roomModerationLogs.set(id, {
      id,
      roomId: String(entry.roomId),
      username: String(entry.username),
      text: String(entry.text || "").slice(0, 2e3),
      action: entry.action === "blocked" ? "blocked" : "flagged",
      reason: String(entry.reason || "Flagged by moderation").slice(0, 500),
      ts: Date.now()
    });
    saveRoomModerationLogs();
  }
  var broadcastOnline = () => broadcast({ type: "online-users", users: onlineUsers() });
  var broadcastGroups = () => broadcast({ type: "groups-list", groups: groupSummaries() });
  var broadcastUsers = () => broadcast({ type: "users-list", users: allUsernames() });
  var dmReadByFor = (username) => {
    const out = {};
    for (const u of users.values()) {
      const ts = u.dmRead && u.dmRead[username];
      if (ts) out[u.username] = ts;
    }
    return out;
  };
  var typingLeaderboard = () => [...users.values()].filter((u) => u.typingBest && u.typingBest.wpm > 0).map((u) => ({ user: u.username, wpm: u.typingBest.wpm, accuracy: u.typingBest.acc, ts: u.typingBest.ts })).sort((a, b) => b.wpm - a.wpm || b.accuracy - a.accuracy || a.ts - b.ts).slice(0, 10);
  var broadcastRooms = () => {
    for (const [ws, c] of clients.entries()) {
      if (!c.username || ws.readyState !== ws.OPEN) continue;
      send(ws, {
        type: "rooms-list",
        rooms: roomListForUser(c.username),
        roomCatalog: roomCatalog(),
        joinedRoomIds: [...c.joinedRooms || []]
      });
    }
  };
  function isOwnerOrAdmin(grp, username) {
    return grp.owner === username || grp.admins && grp.admins.has(username);
  }
  function dmKey(a, b) {
    return [a, b].sort().join("::");
  }
  function hasOtpLikeContent(text) {
    return OTP_REGEX.test(String(text || ""));
  }
  function parseSpoilerSyntax(rawText, mediaName) {
    let text = String(rawText || "");
    let spoilerText = false;
    let spoilerMedia = false;
    const targetMedia = String(mediaName || "").trim().toLowerCase();
    text = text.replace(/\/\*([\s\S]*?)\*\//g, (_full, inner) => {
      const body = String(inner || "").trim();
      if (!body) return "";
      if (targetMedia && body.toLowerCase() === targetMedia) {
        spoilerMedia = true;
        return "";
      }
      spoilerText = true;
      return `||${body}||`;
    });
    return {
      text: text.replace(/[ \t]{3,}/g, "  ").trimEnd(),
      spoilerText,
      spoilerMedia
    };
  }
  function parseEmbedCommand(rawText) {
    const src = String(rawText || "").trim();
    if (!src.toLowerCase().startsWith("!embed")) return { embed: null, text: src, error: null };
    const match = src.match(/^!embed\s+(#[0-9a-fA-F]{6})(?:\s+|\n)([\s\S]+)$/);
    if (!match) {
      return {
        embed: null,
        text: src,
        error: "Embed format: !embed #RRGGBB <message>"
      };
    }
    return {
      embed: {
        color: match[1].toLowerCase(),
        text: String(match[2] || "").trim()
      },
      text: String(match[2] || "").trim(),
      error: null
    };
  }
  function getRecentMessagesForScope(scope, scopeId, limit) {
    limit = limit || 5;
    const all = [...messages.values()].filter((m) => {
      if (scope === "group") return m.scope === "group" && m.group === scopeId && m.kind === "text" && m.text;
      if (scope === "room") return m.scope === "room" && m.room === scopeId && m.kind === "text" && m.text;
      return false;
    }).sort((a, b) => b.ts - a.ts).slice(0, limit).reverse();
    return all.map((m) => `${m.from}: ${m.text}`);
  }
  function sendTherapistDM(username, dmText) {
    const warningText = [
      "Warning: Your recent message violated room conduct rules.",
      "Further violations may result in temporary mute.",
      "If you believe this is a mistake, DM the room admin or owner."
    ].join(" ");
    sendToUser(username, {
      type: "moderation-warning",
      message: warningText
    });
  }
  function sendTrollBotMessage(roomId, trollText) {
    const room = rooms.get(roomId);
    if (!room) return;
    const id = randomUUID();
    const entry = {
      id,
      kind: "text",
      from: "BunBot",
      avatarColor: "#e74c3c",
      text: trollText,
      scope: "room",
      group: null,
      dm: null,
      recipient: null,
      room: roomId,
      roomName: room.name || "Room",
      replyTo: null,
      ts: Date.now(),
      isTrollBot: true
    };
    messages.set(id, entry);
    saveMessages();
    sendToRoom(roomId, { type: "new-message", message: entry });
  }
  function sendGroupDetail(ws, name) {
    const g = groups.get(name);
    if (!g) return;
    send(ws, { type: "group-detail", group: {
      name,
      code: g.code,
      owner: g.owner,
      admins: [...g.admins || []],
      members: [...g.members],
      banned: [...g.banned || []],
      pendingRequests: [...g.pendingRequests || []],
      requireApproval: g.requireApproval || false,
      description: g.description || "",
      pfpUrl: g.pfpUrl || ""
    } });
  }
  app.get("/", (_req, res) => res.render("index"));
  app.post("/register", (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ ok: false, error: "Both fields required" });
    if (users.has(username)) return res.status(400).json({ ok: false, error: "Username taken" });
    const avatarColor = "#" + Math.floor(Math.random() * 16777215).toString(16).padStart(6, "0");
    users.set(username, { username, password, groups: [], roomList: [], dmBlocks: {}, avatarColor, about: "", status: "online", pfpUrl: "", lastSeen: 0, lastLogout: 0, accentColor: "", accentColor2: "", bannerColor: "", bannerUrl: "", bannerPosition: 50, profileDecoration: "", githubUsername: "" });
    saveUsers();
    broadcastUsers();
    broadcast({ type: "user-profile-updated", profile: userProfile(users.get(username)) });
    res.json({ ok: true });
  });
  app.post("/login", (req, res) => {
    const { username, password } = req.body;
    const user = users.get(username);
    if (!user || user.password !== password)
      return res.status(401).json({ ok: false, error: "Invalid credentials" });
    res.json({ ok: true });
  });
  app.post("/logout", (req, res) => {
    const username = (req.body && req.body.username ? String(req.body.username) : "").trim();
    if (!username || !users.has(username)) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const user = users.get(username);
    const now = Date.now();
    user.lastSeen = now;
    user.lastLogout = now;
    saveUsers();
    broadcast({ type: "user-profile-updated", profile: userProfile(user) });
    res.json({ ok: true, ts: now });
  });
  app.post("/profile", (req, res) => {
    const { username, about, status, accentColor, accentColor2, bannerColor, bannerPosition, profileDecoration, githubUsername } = req.body || {};
    if (!username || !users.has(username))
      return res.status(401).json({ ok: false, error: "Not authenticated" });
    const user = users.get(username);
    if (typeof about === "string") user.about = about.slice(0, 280);
    if (["online", "idle", "dnd", "offline"].includes(status)) user.status = status;
    if (typeof accentColor === "string") user.accentColor = accentColor.slice(0, 7);
    if (typeof accentColor2 === "string") user.accentColor2 = accentColor2.slice(0, 7);
    if (typeof bannerColor === "string") user.bannerColor = bannerColor.slice(0, 7);
    if (bannerPosition != null) user.bannerPosition = Math.max(0, Math.min(100, isNaN(Number(bannerPosition)) ? 50 : Number(bannerPosition)));
    if (typeof profileDecoration === "string") user.profileDecoration = profileDecoration.slice(0, 60);
    if (typeof githubUsername === "string") user.githubUsername = githubUsername.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 39);
    saveUsers();
    const profile = userProfile(user);
    broadcast({ type: "user-profile-updated", profile });
    res.json({ ok: true, profile });
  });
  app.post("/avatar", upload.single("avatar"), (req, res) => {
    if (!req.file) return res.status(400).json({ ok: false, error: "No file" });
    const username = req.body.username;
    if (!username || !users.has(username)) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const user = users.get(username);
    if (user.pfpUrl) {
      const fp = path.join(storageDir, path.basename(user.pfpUrl));
      try {
        fs.unlinkSync(fp);
      } catch {
      }
    }
    user.pfpUrl = `/storage/${req.file.filename}`;
    saveUsers();
    const profile = userProfile(user);
    broadcast({ type: "user-profile-updated", profile });
    res.json({ ok: true, profile });
  });
  app.post("/avatar-delete", (req, res) => {
    const username = req.body && req.body.username || "";
    if (!username || !users.has(username)) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const user = users.get(username);
    if (user.pfpUrl) {
      const fp = path.join(storageDir, path.basename(user.pfpUrl));
      try {
        fs.unlinkSync(fp);
      } catch {
      }
      user.pfpUrl = "";
    }
    saveUsers();
    const profile = userProfile(user);
    broadcast({ type: "user-profile-updated", profile });
    res.json({ ok: true, profile });
  });
  app.post("/banner", upload.single("banner"), (req, res) => {
    if (!req.file) return res.status(400).json({ ok: false, error: "No file" });
    const username = req.body.username;
    if (!username || !users.has(username)) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const user = users.get(username);
    if (user.bannerUrl) {
      const fp = path.join(storageDir, path.basename(user.bannerUrl));
      try {
        fs.unlinkSync(fp);
      } catch {
      }
    }
    user.bannerUrl = `/storage/${req.file.filename}`;
    saveUsers();
    const profile = userProfile(user);
    broadcast({ type: "user-profile-updated", profile });
    res.json({ ok: true, profile });
  });
  app.post("/banner-delete", (req, res) => {
    const username = req.body && req.body.username || "";
    if (!username || !users.has(username)) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const user = users.get(username);
    if (user.bannerUrl) {
      const fp = path.join(storageDir, path.basename(user.bannerUrl));
      try {
        fs.unlinkSync(fp);
      } catch {
      }
      user.bannerUrl = "";
    }
    saveUsers();
    const profile = userProfile(user);
    broadcast({ type: "user-profile-updated", profile });
    res.json({ ok: true, profile });
  });
  app.post("/group-profile", (req, res) => {
    const { username, group, description } = req.body || {};
    if (!username || !users.has(username))
      return res.status(401).json({ ok: false, error: "Not authenticated" });
    if (!group || !groups.has(group))
      return res.status(404).json({ ok: false, error: "Group not found" });
    const g = groups.get(group);
    if (!isOwnerOrAdmin(g, username)) return res.status(403).json({ ok: false, error: "Not allowed" });
    if (typeof description === "string") g.description = description.slice(0, 200);
    saveGroups();
    const summary = { name: group, owner: g.owner, admins: [...g.admins || []], memberCount: g.members.size, description: g.description || "", pfpUrl: g.pfpUrl || "" };
    broadcast({ type: "group-profile-updated", group: summary });
    res.json({ ok: true, group: summary });
  });
  app.post("/group-avatar", upload.single("avatar"), (req, res) => {
    if (!req.file) return res.status(400).json({ ok: false, error: "No file" });
    const username = req.body.username;
    const groupName = req.body.group;
    if (!username || !users.has(username)) return res.status(401).json({ ok: false, error: "Not authenticated" });
    if (!groupName || !groups.has(groupName)) return res.status(404).json({ ok: false, error: "Group not found" });
    const g = groups.get(groupName);
    if (!isOwnerOrAdmin(g, username)) return res.status(403).json({ ok: false, error: "Not allowed" });
    g.pfpUrl = `/storage/${req.file.filename}`;
    saveGroups();
    const summary = { name: groupName, owner: g.owner, admins: [...g.admins || []], memberCount: g.members.size, description: g.description || "", pfpUrl: g.pfpUrl || "" };
    broadcast({ type: "group-profile-updated", group: summary });
    res.json({ ok: true, group: summary });
  });
  app.post("/room-icon", upload.single("avatar"), (req, res) => {
    if (!req.file) return res.status(400).json({ ok: false, error: "No file" });
    const username = req.body.username;
    const roomId = req.body.roomId || req.body.room;
    if (!username || !users.has(username)) return res.status(401).json({ ok: false, error: "Not authenticated" });
    if (!roomId || !rooms.has(roomId)) return res.status(404).json({ ok: false, error: "Room not found" });
    const room = rooms.get(roomId);
    if (room.owner !== username) return res.status(403).json({ ok: false, error: "Only owner can change room icon" });
    if (room.iconUrl) {
      const fpOld = path.join(storageDir, path.basename(room.iconUrl));
      try {
        fs.unlinkSync(fpOld);
      } catch {
      }
    }
    room.iconUrl = `/storage/${req.file.filename}`;
    saveRooms();
    broadcastRooms();
    res.json({ ok: true, room: roomDetail(roomId) });
  });
  app.post("/create-post", upload.single("photo"), async (req, res) => {
    purgeExpiredPosts({ broadcast: true });
    const username = req.body.username;
    if (!username || !users.has(username)) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const text = (req.body.text || "").trim();
    const spoilerText = String(req.body.spoilerText || "") === "1" || req.body.spoilerText === true;
    const spoilerMedia = String(req.body.spoilerMedia || "") === "1" || req.body.spoilerMedia === true;
    if (!text && !req.file) return res.status(400).json({ ok: false, error: "Post must have text or a photo" });
    if (text) {
      try {
        const classifyResult = await moderation.classifyOnly(text);
        if (classifyResult && classifyResult.blocked) {
          return res.status(403).json({ ok: false, error: classifyResult.reason || "Post blocked for toxic content." });
        }
      } catch (e) {
      }
    }
    const user = users.get(username);
    const id = randomUUID();
    const post = {
      id,
      from: username,
      avatarColor: user.avatarColor || "#2d88ff",
      text,
      photoUrl: req.file ? `/storage/${req.file.filename}` : null,
      spoilerText,
      spoilerMedia,
      reactions: { love: [], like: [], dislike: [], funny: [] },
      comments: [],
      ts: Date.now()
    };
    posts.set(id, post);
    savePosts();
    broadcast({ type: "new-post", post });
    res.json({ ok: true, id });
  });
  app.post("/upload", upload.single("media"), async (req, res) => {
    if (!req.file) return res.status(400).json({ ok: false, error: "No file" });
    const username = req.body.username;
    if (!username || !users.has(username)) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const scope = req.body.scope;
    const groupName = req.body.group || "";
    const recipient = req.body.recipient || "";
    const roomId = req.body.room || "";
    let roomForSpam = null;
    let roomAdminOrOwner = false;
    if (scope === "group") {
      const grp = groups.get(groupName);
      if (!grp || !grp.members.has(username))
        return res.status(403).json({ ok: false, error: "Not a member of this group" });
    }
    if (scope === "dm" && !recipient)
      return res.status(400).json({ ok: false, error: "No recipient" });
    if (scope === "dm" && isDmBlockedBy(username, recipient))
      return res.status(403).json({ ok: false, error: "You blocked this DM. Unblock before sending messages." });
    if (scope === "room") {
      roomForSpam = rooms.get(roomId);
      if (!roomId || !roomForSpam)
        return res.status(404).json({ ok: false, error: "Room not found" });
      let joined = false;
      for (const c of clients.values()) {
        if (c.username === username && c.joinedRooms && c.joinedRooms.has(roomId)) {
          joined = true;
          break;
        }
      }
      if (!joined) return res.status(403).json({ ok: false, error: "Join this room first" });
      roomAdminOrOwner = isRoomOwnerOrAdmin(roomForSpam, username);
      if (!roomAdminOrOwner && moderation.isManuallyMuted(roomId, username)) {
        return res.status(403).json({
          ok: false,
          error: "You are manually muted by a room admin and cannot send media in this room."
        });
      }
      const spamCheck = checkRoomSpam(roomId, username, !!roomAdminOrOwner);
      if (!spamCheck.ok) {
        const waitSec = Math.ceil((spamCheck.waitMs || 0) / 1e3);
        const minsLeft = Math.ceil((spamCheck.slowRemainingMs || 0) / 6e4);
        return res.status(429).json({
          ok: false,
          error: `Slow mode is active due to spam. Send 1 message every 10 seconds. Try again in ${waitSec}s (about ${minsLeft} min left).`
        });
      }
    }
    const caption = req.body.caption || "";
    const spoilerParsed = parseSpoilerSyntax(caption, req.file.originalname || "");
    const normalizedCaption = spoilerParsed.text;
    const confirmSensitive = String(req.body.confirmSensitive || "") === "1" || req.body.confirmSensitive === true;
    const spoilerText = String(req.body.spoilerText || "") === "1" || req.body.spoilerText === true || spoilerParsed.spoilerText;
    const spoilerMedia = String(req.body.spoilerMedia || "") === "1" || req.body.spoilerMedia === true || spoilerParsed.spoilerMedia;
    const mentionInfo = resolveMentionUsersForScope({
      text: normalizedCaption,
      scope,
      groupName,
      roomId,
      sender: username
    });
    if (mentionInfo.requiresSpecialRole) {
      const scopeId = scope === "group" ? groupName : roomId;
      if (!hasGroupOrRoomAdminRole(scope, scopeId, username)) {
        return res.status(403).json({ ok: false, error: "Only owner/admin can use @here or @everyone." });
      }
    }
    if ((scope === "group" || scope === "room") && hasOtpLikeContent(normalizedCaption) && !confirmSensitive) {
      return res.status(409).json({
        ok: false,
        error: "OTP_CONFIRM_REQUIRED",
        message: "This message looks like an OTP (4 or 6 digits). Confirm before sending to group/room."
      });
    }
    if (scope === "room" && normalizedCaption.trim()) {
      const room = roomForSpam || rooms.get(roomId);
      const isAdminOrOwner = roomAdminOrOwner || room && isRoomOwnerOrAdmin(room, username);
      const senderWs = [...clients.entries()].find(([, c]) => c.username === username)?.[0];
      const roomMode = room ? { toxicFilter: room.toxicFilter !== false, trollMode: !!room.trollMode } : { toxicFilter: true, trollMode: false };
      const roomMembers = room ? room.members : [];
      const modResult = await moderation.moderate({
        username,
        text: normalizedCaption,
        roomId,
        isAdminOrOwner,
        roomMode,
        roomMembers,
        getRecentMsgs: () => getRecentMessagesForScope("room", roomId, 5),
        sendToSender: (payload2) => {
          if (senderWs) send(senderWs, payload2);
        },
        sendTherapistDM,
        onModerationAction: (action) => {
          if (!action) return;
          addRoomModerationLog({
            roomId,
            username,
            text: normalizedCaption,
            action: action.action,
            reason: action.reason
          });
        }
      });
      if (senderWs) send(senderWs, { type: "mss-update", mss: modResult.mss, roomId });
      if (modResult.action === "muted") {
        return res.status(403).json({ ok: false, error: modResult.muteLabel ? `You are muted (${modResult.muteLabel}). Take a break.` : "You are in read-only mode. Take a break." });
      }
      if (modResult.action === "block") {
        return res.status(403).json({ ok: false, error: "Your message was blocked by moderation." });
      }
      moderation.checkRedemption(roomId, username);
    }
    const user = users.get(username);
    const id = randomUUID();
    const isVideo = !!(req.file.mimetype || "").startsWith("video/");
    let replyTo = null;
    try {
      const parsed = req.body.replyTo ? JSON.parse(req.body.replyTo) : null;
      if (parsed && typeof parsed === "object") {
        const from = String(parsed.from || "").trim().slice(0, 40);
        const text = String(parsed.text || "").trim().slice(0, 180);
        const rid = String(parsed.id || "").trim().slice(0, 80);
        if (from || text) replyTo = { id: rid || null, from, text };
      }
    } catch {
    }
    const msg = {
      id,
      kind: isVideo ? "video" : "photo",
      from: username,
      avatarColor: user.avatarColor || "#2d88ff",
      photoUrl: isVideo ? null : `/storage/${req.file.filename}`,
      videoUrl: isVideo ? `/storage/${req.file.filename}` : null,
      spoilerMedia,
      mediaName: req.file.originalname,
      text: normalizedCaption,
      spoilerText,
      scope,
      group: scope === "group" ? groupName : null,
      dm: scope === "dm" ? dmKey(username, recipient) : null,
      recipient: scope === "dm" ? recipient : null,
      room: scope === "room" ? roomId : null,
      roomName: scope === "room" ? rooms.get(roomId)?.name || "Room" : null,
      mentionUsers: mentionInfo.mentionUsers,
      mentionHere: mentionInfo.mentionHere,
      mentionEveryone: mentionInfo.mentionEveryone,
      replyTo,
      ts: Date.now()
    };
    if (scope === "dm" && isDmBlockedBy(recipient, username)) {
      msg.hiddenFor = [recipient];
    }
    messages.set(id, msg);
    saveMessages();
    const payload = { type: "new-message", message: msg };
    if (scope === "group") sendToGroup(groupName, payload);
    else if (scope === "dm") {
      sendToUser(username, payload);
      if (recipient !== username && !(msg.hiddenFor && msg.hiddenFor.includes(recipient))) sendToUser(recipient, payload);
    } else if (scope === "room") {
      sendToRoom(roomId, payload);
    }
    res.json({ ok: true, id });
  });
  wss.on("connection", (ws) => {
    const id = randomUUID();
    clients.set(ws, { id, username: null, userGroups: /* @__PURE__ */ new Set(), joinedRooms: /* @__PURE__ */ new Set(), roomActivity: /* @__PURE__ */ new Map() });
    send(ws, { type: "welcome", id });
    ws.on("message", async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const client = clients.get(ws);
      if (!client) return;
      if (msg.type === "auth") {
        const username = (msg.username || "").trim();
        if (!username || !users.has(username))
          return send(ws, { type: "error", error: "Unknown user" });
        client.username = username;
        const user = users.get(username);
        if (!user.dmBlocks || typeof user.dmBlocks !== "object") user.dmBlocks = {};
        client.userGroups = new Set(user.groups || []);
        const userRooms = new Set(Array.isArray(user.roomList) ? user.roomList : []);
        const visible = [...messages.values()].filter((m) => {
          if (m.deletedFor && m.deletedFor.includes(username)) return false;
          if (m.hiddenFor && m.hiddenFor.includes(username)) return false;
          if (m.scope === "group" && m.group && client.userGroups.has(m.group)) return true;
          if (m.scope === "dm" && (m.from === username || m.recipient === username)) return true;
          if (m.scope === "room" && m.room && userRooms.has(m.room)) return true;
          return false;
        }).sort((a, b) => a.ts - b.ts);
        const dmPartners = /* @__PURE__ */ new Set();
        for (const m of visible)
          if (m.scope === "dm") dmPartners.add(m.from === username ? m.recipient : m.from);
        const mssInfo = moderation.getMSSGlobal(username);
        const roomMSS = moderation.getAllRoomMSS(username);
        send(ws, {
          type: "auth-ok",
          username,
          avatarColor: user.avatarColor || "#2d88ff",
          groups: user.groups || [],
          allGroups: groupSummaries(),
          onlineUsers: onlineUsers(),
          allUsers: allUsernames(),
          dmPartners: [...dmPartners],
          dmBlockedUsers: Object.keys(user.dmBlocks || {}),
          profiles: allUserProfiles(),
          myProfile: userProfile(user),
          rooms: roomListForUser(username),
          roomCatalog: roomCatalog(),
          joinedRoomIds: [...client.joinedRooms],
          lastLogout: user.lastLogout || 0,
          mss: mssInfo.score,
          roomMSS,
          dmReadBy: dmReadByFor(username),
          dmReadMine: { ...user.dmRead || {} }
        });
        send(ws, { type: "history", messages: visible });
        purgeExpiredPosts({ broadcast: false });
        send(ws, { type: "posts-list", posts: [...posts.values()].sort((a, b) => b.ts - a.ts) });
        broadcastOnline();
        broadcastRooms();
        return;
      }
      if (!client.username) return;
      if (msg.type === "logout") {
        const user = users.get(client.username);
        if (user) {
          const now = Date.now();
          user.lastSeen = now;
          user.lastLogout = now;
          saveUsers();
          broadcast({ type: "user-profile-updated", profile: userProfile(user) });
        }
        return;
      }
      if (msg.type === "dm-block-user") {
        const target = (msg.target || "").trim();
        if (!target || target === client.username || !users.has(target)) return;
        const user = users.get(client.username);
        if (!user.dmBlocks || typeof user.dmBlocks !== "object") user.dmBlocks = {};
        user.dmBlocks[target] = { blockedAt: Date.now() };
        saveUsers();
        send(ws, { type: "dm-blocks-updated", blockedUsers: Object.keys(user.dmBlocks || {}) });
        return;
      }
      if (msg.type === "dm-unblock-user") {
        const target = (msg.target || "").trim();
        if (!target || target === client.username) return;
        const user = users.get(client.username);
        if (!user.dmBlocks || typeof user.dmBlocks !== "object") user.dmBlocks = {};
        delete user.dmBlocks[target];
        saveUsers();
        send(ws, { type: "dm-blocks-updated", blockedUsers: Object.keys(user.dmBlocks || {}) });
        return;
      }
      if (msg.type === "typing") {
        const isTyping = !!msg.isTyping;
        const scope = msg.scope;
        const groupName = (msg.group || "").trim();
        const recipient = (msg.recipient || "").trim();
        const roomId = (msg.room || "").trim();
        const payload = { type: "typing", from: client.username, scope, group: groupName || null, recipient: recipient || null, room: roomId || null, isTyping };
        if (scope === "group") {
          if (!groupName || !client.userGroups.has(groupName)) return;
          sendToGroup(groupName, payload);
        } else if (scope === "dm") {
          if (!recipient) return;
          sendToUser(recipient, payload);
        } else if (scope === "room") {
          if (!roomId || !client.joinedRooms.has(roomId)) return;
          client.roomActivity.set(roomId, Date.now());
          sendToRoom(roomId, payload);
        }
        return;
      }
      if (msg.type === "send-text") {
        const parsedSpoiler = parseSpoilerSyntax(msg.text || "", "");
        const spoilerText = !!msg.spoilerText || parsedSpoiler.spoilerText;
        const parsedEmbed = parseEmbedCommand(parsedSpoiler.text);
        if (parsedEmbed.error) return send(ws, { type: "error", error: parsedEmbed.error });
        const embed = parsedEmbed.embed;
        const text = parsedEmbed.text;
        if (!text) return;
        const scope = msg.scope;
        const groupName = (msg.group || "").trim();
        const recipient = (msg.recipient || "").trim();
        const roomId = (msg.room || "").trim();
        const confirmSensitive = !!msg.confirmSensitive;
        let roomForSpam = null;
        let roomAdminOrOwner = false;
        if (scope === "group") {
          if (!groupName || !client.userGroups.has(groupName)) return;
        } else if (scope === "dm") {
          if (!recipient) return;
          if (isDmBlockedBy(client.username, recipient)) {
            return send(ws, { type: "error", error: "You blocked this DM. Unblock before sending messages." });
          }
        } else if (scope === "room") {
          if (!roomId || !client.joinedRooms.has(roomId)) return;
          client.roomActivity.set(roomId, Date.now());
          roomForSpam = rooms.get(roomId);
          roomAdminOrOwner = roomForSpam && isRoomOwnerOrAdmin(roomForSpam, client.username);
          const spamCheck = checkRoomSpam(roomId, client.username, !!roomAdminOrOwner);
          if (!spamCheck.ok) {
            const waitSec = Math.ceil((spamCheck.waitMs || 0) / 1e3);
            const minsLeft = Math.ceil((spamCheck.slowRemainingMs || 0) / 6e4);
            send(ws, {
              type: "moderation-warning",
              message: `Slow mode is active due to spam. Send 1 message every 10 seconds. Try again in ${waitSec}s (about ${minsLeft} min left).`
            });
            return;
          }
          if (spamCheck.justActivated) {
            send(ws, {
              type: "moderation-warning",
              message: "Spam detected: slow mode enabled for 10 minutes (1 message every 10 seconds)."
            });
          }
        } else return;
        if ((scope === "group" || scope === "room") && hasOtpLikeContent(text) && !confirmSensitive) {
          send(ws, {
            type: "otp-confirmation-required",
            action: "send-text",
            payload: {
              scope,
              group: scope === "group" ? groupName : void 0,
              room: scope === "room" ? roomId : void 0,
              recipient: scope === "dm" ? recipient : void 0,
              text,
              spoilerText,
              replyTo: msg.replyTo && typeof msg.replyTo === "object" ? msg.replyTo : void 0
            }
          });
          return;
        }
        const mentionInfo = resolveMentionUsersForScope({
          text,
          scope,
          groupName,
          roomId,
          sender: client.username
        });
        if (mentionInfo.requiresSpecialRole) {
          const scopeId = scope === "group" ? groupName : roomId;
          if (!hasGroupOrRoomAdminRole(scope, scopeId, client.username)) {
            return send(ws, { type: "error", error: "Only owner/admin can use @here or @everyone." });
          }
        }
        if (scope === "room") {
          const room = roomForSpam || rooms.get(roomId);
          const isAdminOrOwner = roomAdminOrOwner || room && isRoomOwnerOrAdmin(room, client.username);
          if (!isAdminOrOwner && moderation.isManuallyMuted(roomId, client.username)) {
            send(ws, {
              type: "moderation-muted",
              roomId,
              message: "You are manually muted by a room admin. You can read messages but cannot send until unmuted."
            });
            return;
          }
          const roomMode = room ? { toxicFilter: room.toxicFilter !== false, trollMode: !!room.trollMode } : { toxicFilter: true, trollMode: false };
          const roomMembers = room ? room.members : [];
          const modResult = await moderation.moderate({
            username: client.username,
            text,
            roomId,
            isAdminOrOwner,
            roomMode,
            roomMembers,
            getRecentMsgs: () => getRecentMessagesForScope("room", roomId, 5),
            sendToSender: (payload2) => send(ws, payload2),
            sendTherapistDM,
            onModerationAction: (action) => {
              if (!action) return;
              addRoomModerationLog({
                roomId,
                username: client.username,
                text,
                action: action.action,
                reason: action.reason
              });
            }
          });
          send(ws, { type: "mss-update", mss: modResult.mss, roomId });
          if (modResult.action === "muted") {
            send(ws, {
              type: "moderation-muted",
              mss: modResult.mss,
              roomId,
              message: modResult.muteLabel ? `You are muted (${modResult.muteLabel}). Please take a break.` : "You are in read-only mode. Please take a break and come back when you feel calmer."
            });
            return;
          }
          if (modResult.action === "block") {
            return;
          }
          if (modResult.trollReply) {
            setTimeout(() => {
              sendTrollBotMessage(roomId, modResult.trollReply);
            }, 800);
          }
          moderation.checkRedemption(roomId, client.username);
        }
        const user = users.get(client.username);
        const id2 = randomUUID();
        let replyTo = null;
        if (msg.replyTo && typeof msg.replyTo === "object") {
          const from = String(msg.replyTo.from || "").trim().slice(0, 40);
          const text2 = String(msg.replyTo.text || "").trim().slice(0, 180);
          const rid = String(msg.replyTo.id || "").trim().slice(0, 80);
          if (from || text2) replyTo = { id: rid || null, from, text: text2 };
        }
        const entry = {
          id: id2,
          kind: "text",
          from: client.username,
          avatarColor: user.avatarColor || "#2d88ff",
          text,
          scope,
          spoilerText,
          embed: embed ? { color: embed.color, text: embed.text } : null,
          group: scope === "group" ? groupName : null,
          dm: scope === "dm" ? dmKey(client.username, recipient) : null,
          recipient: scope === "dm" ? recipient : null,
          room: scope === "room" ? roomId : null,
          roomName: scope === "room" ? rooms.get(roomId)?.name || "Room" : null,
          mentionUsers: mentionInfo.mentionUsers,
          mentionHere: mentionInfo.mentionHere,
          mentionEveryone: mentionInfo.mentionEveryone,
          replyTo,
          ts: Date.now()
        };
        if (scope === "dm" && isDmBlockedBy(recipient, client.username)) {
          entry.hiddenFor = [recipient];
        }
        messages.set(id2, entry);
        saveMessages();
        const payload = { type: "new-message", message: entry };
        if (scope === "group") sendToGroup(groupName, payload);
        else if (scope === "dm") {
          sendToUser(client.username, payload);
          if (recipient !== client.username && !(entry.hiddenFor && entry.hiddenFor.includes(recipient))) sendToUser(recipient, payload);
        } else if (scope === "room") {
          sendToRoom(roomId, payload);
        }
        return;
      }
      if (msg.type === "create-room") {
        const name = (msg.name || "").trim();
        if (!name) return;
        const id2 = makeRoomId(name, client.username);
        rooms.set(id2, {
          id: id2,
          name,
          owner: client.username,
          admins: /* @__PURE__ */ new Set(),
          members: /* @__PURE__ */ new Set([client.username]),
          banned: /* @__PURE__ */ new Set(),
          description: "",
          iconUrl: "",
          toxicFilter: true,
          trollMode: false,
          ts: Date.now()
        });
        addRoomToUserList(client.username, id2);
        client.joinedRooms.add(id2);
        client.roomActivity.set(id2, Date.now());
        saveRooms();
        broadcastRooms();
        send(ws, { type: "room-created", room: roomDetail(id2) });
        return;
      }
      if (msg.type === "users-refresh") {
        send(ws, { type: "users-list", users: allUsernames() });
        send(ws, { type: "online-users", users: onlineUsers() });
        return;
      }
      if (msg.type === "dm-read") {
        const partner = String(msg.with || "").trim();
        const me = users.get(client.username);
        if (!me || !partner || !users.has(partner) || partner === client.username) return;
        const ts = Math.min(Number(msg.ts) || Date.now(), Date.now());
        if (!me.dmRead || typeof me.dmRead !== "object") me.dmRead = {};
        if ((me.dmRead[partner] || 0) >= ts) return;
        me.dmRead[partner] = ts;
        saveUsers();
        sendToUser(partner, { type: "dm-read", by: client.username, ts });
        sendToUser(client.username, { type: "dm-read-self", with: partner, ts });
        return;
      }
      if (msg.type === "typing-score") {
        const me = users.get(client.username);
        const wpm = Math.round(Number(msg.wpm));
        const acc = Math.round(Number(msg.acc));
        if (!me || !Number.isFinite(wpm) || !Number.isFinite(acc) || wpm < 0 || wpm > 300 || acc < 0 || acc > 100) return;
        const best = me.typingBest;
        if (!best || wpm > best.wpm || wpm === best.wpm && acc > best.acc) {
          me.typingBest = { wpm, acc, chars: Math.max(0, Math.round(Number(msg.chars) || 0)), ts: Date.now() };
          saveUsers();
          broadcast({ type: "typing-leaderboard", rows: typingLeaderboard() });
        } else {
          send(ws, { type: "typing-leaderboard", rows: typingLeaderboard() });
        }
        return;
      }
      if (msg.type === "typing-leaderboard") {
        send(ws, { type: "typing-leaderboard", rows: typingLeaderboard() });
        return;
      }
      if (msg.type === "search-rooms") {
        const q = (msg.query || "").trim().toLowerCase();
        const results = roomCatalog().filter((r) => !q || r.name.toLowerCase().includes(q));
        send(ws, { type: "room-search-results", query: q, rooms: results.slice(0, 100) });
        return;
      }
      if (msg.type === "join-room") {
        const roomId = (msg.roomId || msg.id || msg.room || "").trim();
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return send(ws, { type: "error", error: "Room not found" });
        if (room.banned && room.banned.has(client.username)) return send(ws, { type: "error", error: "You are banned from this room" });
        if (client.joinedRooms.has(roomId)) {
          send(ws, { type: "room-joined", room: roomDetail(roomId) });
          return;
        }
        client.joinedRooms.add(roomId);
        client.roomActivity.set(roomId, Date.now());
        if (!room.members) room.members = /* @__PURE__ */ new Set();
        room.members.add(client.username);
        addRoomToUserList(client.username, roomId);
        saveRooms();
        send(ws, { type: "room-joined", room: roomDetail(roomId) });
        const old = [...messages.values()].filter((m) => m.scope === "room" && m.room === roomId && !(m.deletedFor || []).includes(client.username)).sort((a, b) => a.ts - b.ts);
        if (old.length) send(ws, { type: "history", messages: old, append: true });
        broadcastRooms();
        return;
      }
      if (msg.type === "leave-room") {
        const roomId = (msg.roomId || msg.id || msg.room || "").trim();
        if (!roomId) return;
        if (!moderation.canRemoveRoom(roomId, client.username)) {
          return send(ws, { type: "error", error: "You cannot leave a room while muted. Wait for your mute to expire." });
        }
        client.joinedRooms.delete(roomId);
        client.roomActivity.delete(roomId);
        send(ws, { type: "room-left", roomId });
        broadcastRooms();
        return;
      }
      if (msg.type === "room-activity") {
        const roomId = (msg.roomId || msg.room || "").trim();
        if (!roomId || !client.joinedRooms.has(roomId)) return;
        client.roomActivity.set(roomId, Date.now());
        return;
      }
      if (msg.type === "room-detail") {
        const roomId = (msg.roomId || msg.id || msg.room || "").trim();
        const detail = roomDetail(roomId);
        if (!detail) return;
        send(ws, { type: "room-detail", room: detail });
        return;
      }
      if (msg.type === "room-profile") {
        const roomId = (msg.roomId || msg.room || "").trim();
        if (!roomId || !rooms.has(roomId)) return;
        const room = rooms.get(roomId);
        if (!isRoomOwnerOrAdmin(room, client.username)) {
          return send(ws, { type: "error", error: "Only room owner/admin can update room profile" });
        }
        if (typeof msg.description === "string") room.description = msg.description.slice(0, 200);
        saveRooms();
        broadcastRooms();
        send(ws, { type: "room-detail", room: roomDetail(roomId) });
        return;
      }
      if (msg.type === "room-logs-get") {
        const roomId = (msg.roomId || msg.room || "").trim();
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (!isRoomOwnerOrAdmin(room, client.username)) {
          return send(ws, { type: "error", error: "Only room owner/admin can access moderation logs" });
        }
        send(ws, {
          type: "room-logs",
          roomId,
          logs: getRoomModerationLogs(roomId)
        });
        return;
      }
      if (msg.type === "room-log-delete") {
        const roomId = (msg.roomId || msg.room || "").trim();
        const logId = (msg.logId || "").trim();
        if (!roomId || !logId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (!isRoomOwnerOrAdmin(room, client.username)) {
          return send(ws, { type: "error", error: "Only room owner/admin can manage moderation logs" });
        }
        const log = roomModerationLogs.get(logId);
        if (!log || log.roomId !== roomId) return;
        roomModerationLogs.delete(logId);
        saveRoomModerationLogs();
        send(ws, {
          type: "room-logs",
          roomId,
          logs: getRoomModerationLogs(roomId)
        });
        return;
      }
      if (msg.type === "room-logs-clear") {
        const roomId = (msg.roomId || msg.room || "").trim();
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (!isRoomOwnerOrAdmin(room, client.username)) {
          return send(ws, { type: "error", error: "Only room owner/admin can manage moderation logs" });
        }
        for (const [logId, entry] of roomModerationLogs.entries()) {
          if (entry.roomId === roomId) roomModerationLogs.delete(logId);
        }
        saveRoomModerationLogs();
        send(ws, {
          type: "room-logs",
          roomId,
          logs: []
        });
        return;
      }
      if (msg.type === "room-remove-from-list") {
        const roomId = (msg.roomId || "").trim();
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (room.owner === client.username) return send(ws, { type: "error", error: "Owner cannot remove own room from list" });
        if (!moderation.canRemoveRoom(roomId, client.username)) {
          return send(ws, { type: "error", error: "You cannot leave a room while muted. Wait for your mute to expire." });
        }
        const list = ensureUserRoomList(client.username);
        const next = list.filter((id2) => id2 !== roomId);
        users.get(client.username).roomList = next;
        if (room.members) room.members.delete(client.username);
        if (room.admins) room.admins.delete(client.username);
        if (client.joinedRooms && client.joinedRooms.has(roomId)) {
          client.joinedRooms.delete(roomId);
          client.roomActivity?.delete(roomId);
          send(ws, { type: "room-left", roomId, reason: "removed-list" });
        }
        saveUsers();
        saveRooms();
        broadcastRooms();
        return;
      }
      if (msg.type === "room-promote-admin") {
        const roomId = (msg.roomId || "").trim();
        const target = (msg.target || "").trim();
        if (!roomId || !target) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (room.owner !== client.username) return send(ws, { type: "error", error: "Only owner can promote admins" });
        if (target === room.owner) return send(ws, { type: "error", error: "Cannot change owner role" });
        if (!room.members || !room.members.has(target)) return send(ws, { type: "error", error: "User not in room member list" });
        if (!room.admins) room.admins = /* @__PURE__ */ new Set();
        room.admins.add(target);
        saveRooms();
        broadcastRooms();
        send(ws, { type: "room-detail", room: roomDetail(roomId) });
        return;
      }
      if (msg.type === "room-demote-admin") {
        const roomId = (msg.roomId || "").trim();
        const target = (msg.target || "").trim();
        if (!roomId || !target) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (room.owner !== client.username) return send(ws, { type: "error", error: "Only owner can demote admins" });
        if (room.admins) room.admins.delete(target);
        saveRooms();
        broadcastRooms();
        send(ws, { type: "room-detail", room: roomDetail(roomId) });
        return;
      }
      if (msg.type === "room-mute-member") {
        const roomId = (msg.roomId || "").trim();
        const target = (msg.target || "").trim();
        if (!roomId || !target) return;
        const rawDuration = msg.durationMinutes;
        const durationMinutes = rawDuration === null || rawDuration === void 0 || rawDuration === "" ? null : Number(rawDuration);
        const room = rooms.get(roomId);
        if (!room) return;
        if (!isRoomOwnerOrAdmin(room, client.username)) {
          return send(ws, { type: "error", error: "Only room admins or owner can mute users" });
        }
        if (target === room.owner) {
          return send(ws, { type: "error", error: "Cannot mute the room owner" });
        }
        if (target === client.username) {
          return send(ws, { type: "error", error: "Cannot mute yourself" });
        }
        if (room.admins && room.admins.has(target) && room.owner !== client.username) {
          return send(ws, { type: "error", error: "Only owner can mute admins" });
        }
        if (durationMinutes !== null && (!Number.isFinite(durationMinutes) || durationMinutes < 1 || durationMinutes > 43200)) {
          return send(ws, { type: "error", error: "Invalid mute duration selected" });
        }
        const durationMs = durationMinutes === null ? null : Math.round(durationMinutes * 6e4);
        const muteInfo = moderation.muteUserManual(roomId, target, durationMs);
        const rec = moderation.getMSS(roomId, target);
        sendToUser(target, { type: "mss-update", mss: rec.score, roomId });
        const muteLabel = muteInfo.forever ? "forever" : `${Math.max(1, Math.ceil((muteInfo.muteUntil - Date.now()) / 6e4))} minute(s)`;
        sendToUser(target, {
          type: "moderation-muted",
          mss: rec.score,
          roomId,
          message: `You were muted in #${room.name} by ${client.username} for ${muteLabel}.`
        });
        for (const [cws, c] of clients.entries()) {
          if (c.username && isRoomOwnerOrAdmin(room, c.username)) {
            send(cws, { type: "room-detail", room: roomDetail(roomId) });
          }
        }
        return;
      }
      if (msg.type === "room-unmute") {
        const roomId = (msg.roomId || "").trim();
        const target = (msg.target || "").trim();
        if (!roomId || !target) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (!isRoomOwnerOrAdmin(room, client.username)) {
          return send(ws, { type: "error", error: "Only room admins or owner can unmute users" });
        }
        const newScore = moderation.unmuteUser(roomId, target);
        sendToUser(target, { type: "mss-update", mss: newScore, roomId });
        sendToUser(target, { type: "moderation-unmuted", roomId, message: "An admin has unmuted you. Please be respectful." });
        for (const [cws, c] of clients.entries()) {
          if (c.username && isRoomOwnerOrAdmin(room, c.username)) {
            send(cws, { type: "room-detail", room: roomDetail(roomId) });
          }
        }
        return;
      }
      if (msg.type === "room-toggle-toxic-filter") {
        const roomId = (msg.roomId || "").trim();
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (room.owner !== client.username) return send(ws, { type: "error", error: "Only the room owner can toggle moderation modes" });
        const val = !!msg.value;
        room.toxicFilter = val;
        if (val) room.trollMode = false;
        saveRooms();
        broadcastRooms();
        sendToRoom(roomId, { type: "room-mode-update", roomId, toxicFilter: room.toxicFilter, trollMode: room.trollMode });
        send(ws, { type: "room-detail", room: roomDetail(roomId) });
        return;
      }
      if (msg.type === "room-toggle-troll-mode") {
        const roomId = (msg.roomId || "").trim();
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (room.owner !== client.username) return send(ws, { type: "error", error: "Only the room owner can toggle moderation modes" });
        const val = !!msg.value;
        room.trollMode = val;
        if (val) room.toxicFilter = false;
        saveRooms();
        broadcastRooms();
        sendToRoom(roomId, { type: "room-mode-update", roomId, toxicFilter: room.toxicFilter, trollMode: room.trollMode });
        send(ws, { type: "room-detail", room: roomDetail(roomId) });
        return;
      }
      if (msg.type === "room-kick-member") {
        const roomId = (msg.roomId || "").trim();
        const target = (msg.target || "").trim();
        if (!roomId || !target) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (!isRoomOwnerOrAdmin(room, client.username)) return send(ws, { type: "error", error: "Not allowed" });
        if (target === room.owner) return send(ws, { type: "error", error: "Cannot kick the owner" });
        if (room.admins && room.admins.has(target) && room.owner !== client.username)
          return send(ws, { type: "error", error: "Only owner can kick admins" });
        if (room.members) room.members.delete(target);
        if (room.admins) room.admins.delete(target);
        saveRooms();
        for (const [cws, c] of clients.entries()) {
          if (c.username === target) {
            c.joinedRooms.delete(roomId);
            c.roomActivity?.delete(roomId);
            send(cws, { type: "room-left", roomId, reason: "kicked" });
          }
        }
        broadcastRooms();
        send(ws, { type: "room-detail", room: roomDetail(roomId) });
        return;
      }
      if (msg.type === "room-ban-member") {
        const roomId = (msg.roomId || "").trim();
        const target = (msg.target || "").trim();
        if (!roomId || !target) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (!isRoomOwnerOrAdmin(room, client.username)) return send(ws, { type: "error", error: "Not allowed" });
        if (target === room.owner) return send(ws, { type: "error", error: "Cannot ban the owner" });
        if (room.admins && room.admins.has(target) && room.owner !== client.username)
          return send(ws, { type: "error", error: "Only owner can ban admins" });
        if (!room.banned) room.banned = /* @__PURE__ */ new Set();
        room.banned.add(target);
        if (room.members) room.members.delete(target);
        if (room.admins) room.admins.delete(target);
        for (const [cws, c] of clients.entries()) {
          if (c.username === target) {
            c.joinedRooms.delete(roomId);
            c.roomActivity?.delete(roomId);
            send(cws, { type: "room-left", roomId, reason: "banned" });
          }
        }
        saveRooms();
        broadcastRooms();
        send(ws, { type: "room-detail", room: roomDetail(roomId) });
        return;
      }
      if (msg.type === "room-unban-member") {
        const roomId = (msg.roomId || "").trim();
        const target = (msg.target || "").trim();
        if (!roomId || !target) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (!isRoomOwnerOrAdmin(room, client.username)) return send(ws, { type: "error", error: "Not allowed" });
        if (room.banned) room.banned.delete(target);
        saveRooms();
        broadcastRooms();
        send(ws, { type: "room-detail", room: roomDetail(roomId) });
        return;
      }
      if (msg.type === "room-delete") {
        const roomId = (msg.roomId || "").trim();
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (room.owner !== client.username) return send(ws, { type: "error", error: "Only owner can delete room" });
        for (const [id2, entry] of messages) {
          if (entry.scope === "room" && entry.room === roomId) {
            if (entry.kind === "photo" && entry.photoUrl || entry.kind === "video" && entry.videoUrl) {
              const mediaUrl = entry.kind === "video" ? entry.videoUrl : entry.photoUrl;
              const fp = path.join(storageDir, path.basename(mediaUrl));
              try {
                fs.unlinkSync(fp);
              } catch {
              }
            }
            messages.delete(id2);
          }
        }
        if (room.iconUrl) {
          const fpIcon = path.join(storageDir, path.basename(room.iconUrl));
          try {
            fs.unlinkSync(fpIcon);
          } catch {
          }
        }
        for (const [cws, c] of clients.entries()) {
          if (c.joinedRooms && c.joinedRooms.has(roomId)) {
            c.joinedRooms.delete(roomId);
            c.roomActivity?.delete(roomId);
            send(cws, { type: "room-left", roomId, reason: "deleted" });
          }
        }
        for (const u of users.values()) {
          if (!Array.isArray(u.roomList)) continue;
          u.roomList = u.roomList.filter((id2) => id2 !== roomId);
        }
        for (const [logId, entry] of roomModerationLogs.entries()) {
          if (entry.roomId === roomId) roomModerationLogs.delete(logId);
        }
        rooms.delete(roomId);
        saveMessages();
        saveRooms();
        saveUsers();
        saveRoomModerationLogs();
        broadcast({ type: "room-deleted", roomId });
        broadcastRooms();
        return;
      }
      if (msg.type === "room-icon-delete") {
        const roomId = (msg.roomId || "").trim();
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (room.owner !== client.username) return send(ws, { type: "error", error: "Only owner can manage room icon" });
        if (room.iconUrl) {
          const fp = path.join(storageDir, path.basename(room.iconUrl));
          try {
            fs.unlinkSync(fp);
          } catch {
          }
        }
        room.iconUrl = "";
        saveRooms();
        broadcastRooms();
        send(ws, { type: "room-detail", room: roomDetail(roomId) });
        return;
      }
      if (msg.type === "room-purge") {
        const roomId = (msg.roomId || "").trim();
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (!isRoomOwnerOrAdmin(room, client.username)) return send(ws, { type: "error", error: "Not allowed" });
        for (const [id2, entry] of messages) {
          if (entry.scope === "room" && entry.room === roomId) {
            if (entry.kind === "photo" && entry.photoUrl || entry.kind === "video" && entry.videoUrl) {
              const mediaUrl = entry.kind === "video" ? entry.videoUrl : entry.photoUrl;
              const fp = path.join(storageDir, path.basename(mediaUrl));
              try {
                fs.unlinkSync(fp);
              } catch {
              }
            }
            messages.delete(id2);
          }
        }
        saveMessages();
        sendToRoom(roomId, { type: "room-purged", roomId, by: client.username });
        broadcastRooms();
        return;
      }
      if (msg.type === "create-group") {
        const name = (msg.name || "").trim();
        if (!name) return;
        if (groups.has(name)) return send(ws, { type: "error", error: "Group name taken" });
        const code = randomUUID().slice(0, 8);
        groups.set(name, {
          code,
          owner: client.username,
          admins: /* @__PURE__ */ new Set(),
          members: /* @__PURE__ */ new Set([client.username]),
          banned: /* @__PURE__ */ new Set(),
          pendingRequests: /* @__PURE__ */ new Set(),
          requireApproval: false,
          description: "",
          pfpUrl: ""
        });
        client.userGroups.add(name);
        const user = users.get(client.username);
        if (!user.groups) user.groups = [];
        if (!user.groups.includes(name)) user.groups.push(name);
        saveUsers();
        saveGroups();
        send(ws, { type: "group-created", name, code });
        broadcastGroups();
        return;
      }
      if (msg.type === "join-group") {
        const name = (msg.name || "").trim();
        const code = (msg.code || "").trim();
        if (!name || !code) return;
        const grp = groups.get(name);
        if (!grp) return send(ws, { type: "error", error: "Group not found" });
        if (grp.code !== code) return send(ws, { type: "error", error: "Wrong code" });
        if (grp.banned && grp.banned.has(client.username))
          return send(ws, { type: "error", error: "You are banned from this group" });
        if (grp.members.has(client.username))
          return send(ws, { type: "error", error: "Already a member" });
        if (grp.requireApproval) {
          if (!grp.pendingRequests) grp.pendingRequests = /* @__PURE__ */ new Set();
          grp.pendingRequests.add(client.username);
          saveGroups();
          send(ws, { type: "error", error: "Join request sent. Waiting for approval." });
          return;
        }
        grp.members.add(client.username);
        client.userGroups.add(name);
        const user = users.get(client.username);
        if (!user.groups) user.groups = [];
        if (!user.groups.includes(name)) user.groups.push(name);
        saveUsers();
        saveGroups();
        send(ws, { type: "group-joined", name });
        broadcastGroups();
        const old = [...messages.values()].filter((m) => m.scope === "group" && m.group === name).sort((a, b) => a.ts - b.ts);
        if (old.length) send(ws, { type: "history", messages: old, append: true });
        emitGroupSystemMsg(name, client.username + " joined the group");
        return;
      }
      if (msg.type === "leave-group") {
        const name = (msg.group || msg.name || "").trim();
        if (!name) return;
        const grp = groups.get(name);
        let ownerLeaveHandled = false;
        let newOwnerName = null;
        if (grp) {
          grp.members.delete(client.username);
          if (grp.admins) grp.admins.delete(client.username);
          if (grp.owner === client.username) {
            const isUserOnline = (u) => {
              for (const c of clients.values()) if (c.username === u) return true;
              return false;
            };
            const getLastSeen = (u) => {
              const ud = users.get(u);
              return ud ? ud.lastSeen || 0 : 0;
            };
            const pickBestCandidate = (candidates) => {
              const onlineCandidates = [...candidates].filter(isUserOnline);
              if (onlineCandidates.length) return onlineCandidates.sort((a, b) => a.localeCompare(b))[0];
              const sorted = [...candidates].sort((a, b) => getLastSeen(b) - getLastSeen(a));
              return sorted.length ? sorted[0] : null;
            };
            if (grp.admins && grp.admins.size > 0) {
              const newOwner = pickBestCandidate(grp.admins);
              if (newOwner) {
                grp.owner = newOwner;
                grp.admins.delete(newOwner);
                ownerLeaveHandled = true;
                newOwnerName = newOwner;
              }
            } else if (grp.members.size > 0) {
              const newOwner = pickBestCandidate(grp.members);
              if (newOwner) {
                grp.owner = newOwner;
                ownerLeaveHandled = true;
                newOwnerName = newOwner;
              }
            } else {
              for (const [id2, entry] of messages) {
                if (entry.scope === "group" && entry.group === name) {
                  if (entry.kind === "photo" && entry.photoUrl || entry.kind === "video" && entry.videoUrl) {
                    const mediaUrl = entry.kind === "video" ? entry.videoUrl : entry.photoUrl;
                    const fp = path.join(storageDir, path.basename(mediaUrl));
                    try {
                      fs.unlinkSync(fp);
                    } catch {
                    }
                  }
                  messages.delete(id2);
                }
              }
              saveMessages();
              if (grp.pfpUrl) {
                const fp = path.join(storageDir, path.basename(grp.pfpUrl));
                try {
                  fs.unlinkSync(fp);
                } catch {
                }
              }
              groups.delete(name);
            }
          }
          saveGroups();
        }
        client.userGroups.delete(name);
        const user = users.get(client.username);
        if (user?.groups) user.groups = user.groups.filter((g) => g !== name);
        saveUsers();
        if (groups.has(name) && !ownerLeaveHandled) {
          emitGroupSystemMsg(name, client.username + " left the group");
        } else if (groups.has(name) && ownerLeaveHandled && newOwnerName) {
          emitGroupSystemMsg(name, client.username + " left the group");
          emitGroupSystemMsg(name, newOwnerName + " is now the group owner");
        }
        send(ws, { type: "group-left", name });
        broadcastGroups();
        return;
      }
      if (msg.type === "promote-admin") {
        const name = (msg.group || "").trim();
        const target = (msg.target || "").trim();
        if (!name || !target) return;
        const grp = groups.get(name);
        if (!grp) return;
        if (!isOwnerOrAdmin(grp, client.username))
          return send(ws, { type: "error", error: "Not allowed" });
        if (target === grp.owner) return send(ws, { type: "error", error: "Cannot change owner role" });
        if (!grp.members.has(target)) return send(ws, { type: "error", error: "User not in group" });
        if (!grp.admins) grp.admins = /* @__PURE__ */ new Set();
        grp.admins.add(target);
        saveGroups();
        emitGroupSystemMsg(name, target + " was promoted to admin");
        broadcastGroups();
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "demote-admin") {
        const name = (msg.group || "").trim();
        const target = (msg.target || "").trim();
        if (!name || !target) return;
        const grp = groups.get(name);
        if (!grp) return;
        if (grp.owner !== client.username)
          return send(ws, { type: "error", error: "Only the owner can demote admins" });
        if (grp.admins) grp.admins.delete(target);
        saveGroups();
        emitGroupSystemMsg(name, target + " was demoted from admin");
        broadcastGroups();
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "kick-member") {
        const name = (msg.group || "").trim();
        const target = (msg.target || "").trim();
        if (!name || !target) return;
        const grp = groups.get(name);
        if (!grp) return;
        if (!isOwnerOrAdmin(grp, client.username))
          return send(ws, { type: "error", error: "Not allowed" });
        if (target === grp.owner) return send(ws, { type: "error", error: "Cannot kick the owner" });
        if (grp.admins && grp.admins.has(target) && grp.owner !== client.username)
          return send(ws, { type: "error", error: "Only owner can kick admins" });
        emitGroupSystemMsg(name, target + " was kicked from the group");
        grp.members.delete(target);
        if (grp.admins) grp.admins.delete(target);
        saveGroups();
        const tUser = users.get(target);
        if (tUser?.groups) {
          tUser.groups = tUser.groups.filter((g) => g !== name);
          saveUsers();
        }
        sendToUser(target, { type: "group-left", name });
        for (const [cws, c] of clients.entries()) {
          if (c.username === target) c.userGroups.delete(name);
        }
        broadcastGroups();
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "ban-member") {
        const name = (msg.group || "").trim();
        const target = (msg.target || "").trim();
        if (!name || !target) return;
        const grp = groups.get(name);
        if (!grp) return;
        if (!isOwnerOrAdmin(grp, client.username))
          return send(ws, { type: "error", error: "Not allowed" });
        if (target === grp.owner) return send(ws, { type: "error", error: "Cannot ban the owner" });
        if (grp.admins && grp.admins.has(target) && grp.owner !== client.username)
          return send(ws, { type: "error", error: "Only owner can ban admins" });
        grp.members.delete(target);
        if (grp.admins) grp.admins.delete(target);
        if (!grp.banned) grp.banned = /* @__PURE__ */ new Set();
        grp.banned.add(target);
        saveGroups();
        emitGroupSystemMsg(name, target + " was banned from the group");
        const tUser = users.get(target);
        if (tUser?.groups) {
          tUser.groups = tUser.groups.filter((g) => g !== name);
          saveUsers();
        }
        sendToUser(target, { type: "group-left", name });
        for (const [cws, c] of clients.entries()) {
          if (c.username === target) c.userGroups.delete(name);
        }
        broadcastGroups();
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "unban-member") {
        const name = (msg.group || "").trim();
        const target = (msg.target || "").trim();
        if (!name || !target) return;
        const grp = groups.get(name);
        if (!grp) return;
        if (!isOwnerOrAdmin(grp, client.username))
          return send(ws, { type: "error", error: "Not allowed" });
        if (grp.banned) grp.banned.delete(target);
        saveGroups();
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "approve-request") {
        const name = (msg.group || "").trim();
        const target = (msg.target || "").trim();
        if (!name || !target) return;
        const grp = groups.get(name);
        if (!grp) return;
        if (!isOwnerOrAdmin(grp, client.username))
          return send(ws, { type: "error", error: "Not allowed" });
        if (!grp.pendingRequests) return;
        grp.pendingRequests.delete(target);
        grp.members.add(target);
        saveGroups();
        const tUser = users.get(target);
        if (tUser) {
          if (!tUser.groups) tUser.groups = [];
          if (!tUser.groups.includes(name)) tUser.groups.push(name);
          saveUsers();
        }
        for (const [cws, c] of clients.entries()) {
          if (c.username === target) {
            c.userGroups.add(name);
            send(cws, { type: "group-joined", name });
            const old = [...messages.values()].filter((m) => m.scope === "group" && m.group === name).sort((a, b) => a.ts - b.ts);
            if (old.length) send(cws, { type: "history", messages: old, append: true });
          }
        }
        emitGroupSystemMsg(name, target + " joined the group");
        broadcastGroups();
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "reject-request") {
        const name = (msg.group || "").trim();
        const target = (msg.target || "").trim();
        if (!name || !target) return;
        const grp = groups.get(name);
        if (!grp) return;
        if (!isOwnerOrAdmin(grp, client.username))
          return send(ws, { type: "error", error: "Not allowed" });
        if (grp.pendingRequests) grp.pendingRequests.delete(target);
        saveGroups();
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "toggle-approval") {
        const name = (msg.group || "").trim();
        if (!name) return;
        const grp = groups.get(name);
        if (!grp) return;
        if (!isOwnerOrAdmin(grp, client.username))
          return send(ws, { type: "error", error: "Not allowed" });
        grp.requireApproval = !!msg.requireApproval;
        saveGroups();
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "delete-for-me") {
        const id2 = msg.id;
        const entry = messages.get(id2);
        if (!entry) return;
        if (entry.scope === "room") return;
        if (!entry.deletedFor) entry.deletedFor = [];
        if (!entry.deletedFor.includes(client.username)) entry.deletedFor.push(client.username);
        let allDeleted = false;
        if (entry.scope === "group" && entry.group) {
          const grp = groups.get(entry.group);
          if (grp) allDeleted = [...grp.members].every((u) => (entry.deletedFor || []).includes(u));
        } else if (entry.scope === "dm") {
          allDeleted = (entry.deletedFor || []).includes(entry.from) && (entry.deletedFor || []).includes(entry.recipient);
        }
        if (allDeleted || entry.deletedForEveryone) {
          if (entry.kind === "photo" && entry.photoUrl || entry.kind === "video" && entry.videoUrl) {
            const mediaUrl = entry.kind === "video" ? entry.videoUrl : entry.photoUrl;
            const fp = path.join(storageDir, path.basename(mediaUrl));
            try {
              fs.unlinkSync(fp);
            } catch {
            }
          }
          messages.delete(id2);
        }
        saveMessages();
        send(ws, { type: "message-deleted", id: id2 });
        return;
      }
      if (msg.type === "delete-for-everyone") {
        const id2 = msg.id;
        const entry = messages.get(id2);
        if (!entry) return;
        let allowed = entry.from === client.username;
        if (!allowed && entry.scope === "group" && entry.group) {
          const grp = groups.get(entry.group);
          if (grp && isOwnerOrAdmin(grp, client.username)) {
            if (entry.from === grp.owner && client.username !== grp.owner) allowed = false;
            else allowed = true;
          }
        }
        if (!allowed && entry.scope === "room" && entry.room) {
          const room = rooms.get(entry.room);
          if (room && isRoomOwnerOrAdmin(room, client.username)) {
            if (entry.from === room.owner && client.username !== room.owner) allowed = false;
            else allowed = true;
          }
        }
        if (!allowed) return;
        if (entry.kind === "photo" && entry.photoUrl || entry.kind === "video" && entry.videoUrl) {
          const mediaUrl = entry.kind === "video" ? entry.videoUrl : entry.photoUrl;
          const filename = path.basename(mediaUrl);
          const fp = path.join(storageDir, filename);
          try {
            fs.unlinkSync(fp);
          } catch {
          }
        }
        entry.deletedForEveryone = true;
        entry.deletedBy = client.username;
        entry.kind = "text";
        entry.photoUrl = null;
        entry.videoUrl = null;
        entry.mediaName = null;
        entry.text = "";
        saveMessages();
        const payload = { type: "message-deleted-for-all", id: id2, deletedBy: client.username };
        if (entry.scope === "group") sendToGroup(entry.group, payload);
        else if (entry.scope === "dm") {
          sendToUser(entry.from, payload);
          if (entry.recipient !== entry.from) sendToUser(entry.recipient, payload);
        } else if (entry.scope === "room") {
          sendToRoom(entry.room, payload);
        }
        return;
      }
      if (msg.type === "edit-message") {
        const id2 = (msg.id || "").trim();
        const text = (msg.text || "").trim();
        if (!id2) return;
        const entry = messages.get(id2);
        if (!entry || entry.deletedForEveryone) return;
        if (entry.from !== client.username) return;
        if (Date.now() - entry.ts > 36e5) {
          return send(ws, { type: "error", error: "Cannot edit messages older than 1 hour" });
        }
        entry.text = text.slice(0, 4e3);
        entry.editedAt = Date.now();
        saveMessages();
        const payload = { type: "message-edited", id: entry.id, text: entry.text, editedAt: entry.editedAt };
        if (entry.scope === "group") sendToGroup(entry.group, payload);
        else if (entry.scope === "dm") {
          sendToUser(entry.from, payload);
          if (entry.recipient !== entry.from) sendToUser(entry.recipient, payload);
        } else if (entry.scope === "room") {
          sendToRoom(entry.room, payload);
        }
        return;
      }
      if (msg.type === "clear-chat") {
        const convType = msg.convType;
        const convName = msg.convName;
        if (convType === "room") {
          const room = rooms.get(convName);
          if (!room) return send(ws, { type: "error", error: "Room not found" });
          if (!isRoomOwnerOrAdmin(room, client.username)) return send(ws, { type: "error", error: "Only room owner/admin can purge" });
          for (const [id2, entry] of messages) {
            if (entry.scope === "room" && entry.room === convName) {
              if (entry.kind === "photo" && entry.photoUrl || entry.kind === "video" && entry.videoUrl) {
                const mediaUrl = entry.kind === "video" ? entry.videoUrl : entry.photoUrl;
                const fp = path.join(storageDir, path.basename(mediaUrl));
                try {
                  fs.unlinkSync(fp);
                } catch {
                }
              }
              messages.delete(id2);
            }
          }
          saveMessages();
          sendToRoom(convName, { type: "room-purged", roomId: convName, by: client.username });
          return;
        }
        const cleared = [];
        for (const [id2, entry] of messages) {
          let match = false;
          if (convType === "group" && entry.scope === "group" && entry.group === convName) match = true;
          if (convType === "dm" && entry.scope === "dm" && entry.dm === dmKey(client.username, convName)) match = true;
          if (convType === "room" && entry.scope === "room" && entry.room === convName) match = true;
          if (match) {
            if (!entry.deletedFor) entry.deletedFor = [];
            if (!entry.deletedFor.includes(client.username)) entry.deletedFor.push(client.username);
            cleared.push(id2);
          }
        }
        if (cleared.length) {
          for (const id2 of cleared) {
            const entry = messages.get(id2);
            if (!entry) continue;
            let allDeleted = false;
            if (entry.scope === "group" && entry.group) {
              const grp = groups.get(entry.group);
              if (grp) allDeleted = [...grp.members].every((u) => (entry.deletedFor || []).includes(u));
            } else if (entry.scope === "dm") {
              allDeleted = (entry.deletedFor || []).includes(entry.from) && (entry.deletedFor || []).includes(entry.recipient);
            } else if (entry.scope === "room") {
              allDeleted = false;
            }
            if (allDeleted || entry.deletedForEveryone) {
              if (entry.kind === "photo" && entry.photoUrl || entry.kind === "video" && entry.videoUrl) {
                const mediaUrl = entry.kind === "video" ? entry.videoUrl : entry.photoUrl;
                const fp = path.join(storageDir, path.basename(mediaUrl));
                try {
                  fs.unlinkSync(fp);
                } catch {
                }
              }
              messages.delete(id2);
            }
          }
          saveMessages();
        }
        send(ws, { type: "chat-cleared", convType, convName, ids: cleared });
        return;
      }
      if (msg.type === "group-profile") {
        const name = (msg.group || "").trim();
        if (!name || !groups.has(name)) return;
        const grp = groups.get(name);
        if (!isOwnerOrAdmin(grp, client.username))
          return send(ws, { type: "error", error: "Not allowed" });
        if (typeof msg.description === "string") grp.description = msg.description.slice(0, 200);
        saveGroups();
        const summary = { name, owner: grp.owner, admins: [...grp.admins || []], memberCount: grp.members.size, description: grp.description || "", pfpUrl: grp.pfpUrl || "" };
        broadcast({ type: "group-profile-updated", group: summary });
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "rename-group") {
        const oldName = (msg.group || "").trim();
        const newName = (msg.newName || "").trim();
        if (!oldName || !newName || oldName === newName) return;
        if (!groups.has(oldName)) return;
        if (groups.has(newName)) return send(ws, { type: "error", error: "Group name taken" });
        const grp = groups.get(oldName);
        if (!isOwnerOrAdmin(grp, client.username)) return send(ws, { type: "error", error: "Not allowed" });
        groups.delete(oldName);
        groups.set(newName, grp);
        for (const user of users.values()) {
          if (!Array.isArray(user.groups)) continue;
          if (user.groups.includes(oldName)) {
            user.groups = user.groups.map((g) => g === oldName ? newName : g);
          }
        }
        for (const c of clients.values()) {
          if (c.userGroups && c.userGroups.has(oldName)) {
            c.userGroups.delete(oldName);
            c.userGroups.add(newName);
          }
        }
        for (const entry of messages.values()) {
          if (entry.scope === "group" && entry.group === oldName) entry.group = newName;
        }
        saveUsers();
        saveGroups();
        saveMessages();
        broadcast({ type: "group-renamed", oldName, newName });
        broadcastGroups();
        sendGroupDetail(ws, newName);
        return;
      }
      if (msg.type === "group-avatar") {
        const name = (msg.group || "").trim();
        if (!name || !groups.has(name)) return;
        const grp = groups.get(name);
        if (!isOwnerOrAdmin(grp, client.username))
          return send(ws, { type: "error", error: "Not allowed" });
        if (msg.avatar) grp.pfpUrl = msg.avatar;
        saveGroups();
        const summary = { name, owner: grp.owner, admins: [...grp.admins || []], memberCount: grp.members.size, description: grp.description || "", pfpUrl: grp.pfpUrl || "" };
        broadcast({ type: "group-profile-updated", group: summary });
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "group-avatar-delete") {
        const name = (msg.group || "").trim();
        if (!name || !groups.has(name)) return;
        const grp = groups.get(name);
        if (!isOwnerOrAdmin(grp, client.username))
          return send(ws, { type: "error", error: "Not allowed" });
        if (grp.pfpUrl) {
          const fp = path.join(storageDir, path.basename(grp.pfpUrl));
          try {
            fs.unlinkSync(fp);
          } catch {
          }
          grp.pfpUrl = "";
        }
        saveGroups();
        const summary = { name, owner: grp.owner, admins: [...grp.admins || []], memberCount: grp.members.size, description: grp.description || "", pfpUrl: "" };
        broadcast({ type: "group-profile-updated", group: summary });
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "group-detail") {
        const name = (msg.group || msg.name || "").trim();
        sendGroupDetail(ws, name);
        return;
      }
      if (msg.type === "post-react") {
        purgeExpiredPosts({ broadcast: true });
        const postId = (msg.postId || "").trim();
        const reaction = msg.reaction;
        if (!postId || !["love", "like", "dislike", "funny"].includes(reaction)) return;
        const post = posts.get(postId);
        if (!post) return;
        if (!post.reactions) post.reactions = { love: [], like: [], dislike: [], funny: [] };
        if (!post.reactions[reaction]) post.reactions[reaction] = [];
        const idx = post.reactions[reaction].indexOf(client.username);
        if (idx === -1) post.reactions[reaction].push(client.username);
        else post.reactions[reaction].splice(idx, 1);
        savePosts();
        broadcast({ type: "post-updated", post });
        return;
      }
      if (msg.type === "post-comment") {
        purgeExpiredPosts({ broadcast: true });
        const postId = (msg.postId || "").trim();
        const text = (msg.text || "").trim();
        const spoilerText = !!msg.spoilerText;
        if (!postId || !text) return;
        const post = posts.get(postId);
        if (!post) return;
        if (!post.comments) post.comments = [];
        try {
          const classifyResult = await moderation.classifyOnly(text);
          if (classifyResult && classifyResult.blocked) {
            send(ws, { type: "moderation-warning", message: classifyResult.reason || "Your comment was blocked for being toxic." });
            return;
          }
          if (classifyResult && classifyResult.flagged) {
            send(ws, { type: "moderation-warning", message: classifyResult.reason || "Your comment was flagged. Please keep it respectful." });
          }
        } catch (e) {
        }
        const user = users.get(client.username);
        post.comments.push({
          id: randomUUID(),
          from: client.username,
          avatarColor: user.avatarColor || "#2d88ff",
          text,
          spoilerText,
          ts: Date.now()
        });
        savePosts();
        broadcast({ type: "post-updated", post });
        return;
      }
      if (msg.type === "delete-comment") {
        purgeExpiredPosts({ broadcast: true });
        const postId = (msg.postId || "").trim();
        const commentId = (msg.commentId || "").trim();
        if (!postId || !commentId) return;
        const post = posts.get(postId);
        if (!post || !post.comments) return;
        const cidx = post.comments.findIndex((c) => c.id === commentId);
        if (cidx === -1) return;
        if (post.comments[cidx].from !== client.username) return;
        post.comments.splice(cidx, 1);
        savePosts();
        broadcast({ type: "post-updated", post });
        return;
      }
      if (msg.type === "transfer-group-ownership") {
        const name = (msg.group || "").trim();
        const target = (msg.target || "").trim();
        if (!name || !target) return;
        const grp = groups.get(name);
        if (!grp) return;
        if (grp.owner !== client.username) return send(ws, { type: "error", error: "Only the owner can transfer ownership" });
        if (!grp.members.has(target)) return send(ws, { type: "error", error: "Target is not a group member" });
        if (!(grp.admins && grp.admins.has(target))) return send(ws, { type: "error", error: "Target must be an admin to receive ownership" });
        grp.admins.delete(target);
        grp.admins.add(client.username);
        grp.owner = target;
        saveGroups();
        emitGroupSystemMsg(name, client.username + " transferred ownership to " + target);
        broadcastGroups();
        sendGroupDetail(ws, name);
        for (const [cws, c] of clients.entries()) {
          if (c.username && grp.members.has(c.username)) sendGroupDetail(cws, name);
        }
        return;
      }
      if (msg.type === "transfer-room-ownership") {
        const roomId = (msg.roomId || "").trim();
        const target = (msg.target || "").trim();
        if (!roomId || !target) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (room.owner !== client.username) return send(ws, { type: "error", error: "Only the owner can transfer ownership" });
        if (!room.admins || !room.admins.has(target)) return send(ws, { type: "error", error: "Target must be an admin" });
        room.admins.delete(target);
        room.admins.add(client.username);
        room.owner = target;
        saveRooms();
        broadcastRooms();
        send(ws, { type: "room-detail", room: roomDetail(roomId) });
        return;
      }
      if (msg.type === "delete-group") {
        const name = (msg.group || "").trim();
        if (!name) return;
        const grp = groups.get(name);
        if (!grp) return;
        if (grp.owner !== client.username) return send(ws, { type: "error", error: "Only the owner can delete the group" });
        for (const [id2, entry] of messages) {
          if (entry.scope === "group" && entry.group === name) {
            if (entry.kind === "photo" && entry.photoUrl || entry.kind === "video" && entry.videoUrl) {
              const mediaUrl = entry.kind === "video" ? entry.videoUrl : entry.photoUrl;
              const fp = path.join(storageDir, path.basename(mediaUrl));
              try {
                fs.unlinkSync(fp);
              } catch {
              }
            }
            messages.delete(id2);
          }
        }
        saveMessages();
        if (grp.pfpUrl) {
          const fp = path.join(storageDir, path.basename(grp.pfpUrl));
          try {
            fs.unlinkSync(fp);
          } catch {
          }
        }
        for (const u of users.values()) {
          if (Array.isArray(u.groups)) u.groups = u.groups.filter((g) => g !== name);
        }
        saveUsers();
        for (const [cws, c] of clients.entries()) {
          if (c.username && grp.members.has(c.username)) {
            c.userGroups.delete(name);
            send(cws, { type: "group-left", name });
          }
        }
        groups.delete(name);
        saveGroups();
        broadcastGroups();
        return;
      }
      if (msg.type === "delete-post") {
        purgeExpiredPosts({ broadcast: true });
        const postId = (msg.postId || "").trim();
        if (!postId) return;
        const post = posts.get(postId);
        if (!post) return;
        if (post.from !== client.username) return;
        if (post.photoUrl) {
          const fp = path.join(storageDir, path.basename(post.photoUrl));
          try {
            fs.unlinkSync(fp);
          } catch {
          }
        }
        posts.delete(postId);
        savePosts();
        broadcast({ type: "post-deleted", postId });
        return;
      }
    });
    ws.on("close", () => {
      const c = clients.get(ws);
      if (c && c.username) {
        const user = users.get(c.username);
        if (user) {
          user.lastSeen = Date.now();
          saveUsers();
          broadcast({ type: "user-profile-updated", profile: userProfile(user) });
        }
      }
      const hadRooms = !!(c && c.joinedRooms && c.joinedRooms.size);
      clients.delete(ws);
      broadcastOnline();
      if (hadRooms) broadcastRooms();
    });
  });
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [ws, c] of clients.entries()) {
      if (!c.username || !c.joinedRooms || !c.joinedRooms.size) continue;
      for (const roomId of [...c.joinedRooms]) {
        const last = c.roomActivity?.get(roomId) || 0;
        if (now - last < ROOM_IDLE_MS) continue;
        c.joinedRooms.delete(roomId);
        c.roomActivity?.delete(roomId);
        send(ws, { type: "room-left", roomId, reason: "afk" });
        changed = true;
      }
    }
    if (changed) broadcastRooms();
  }, 60 * 1e3);
  setInterval(() => {
    purgeExpiredPosts({ broadcast: true });
  }, 30 * 1e3);
  var PORT = process.env.PORT || 3e3;
  server.listen(PORT, () => console.log(`BunChat -> http://localhost:${PORT}`));
  __ctx.maps = { messages, users, groups, rooms, posts, roomModerationLogs, clients };
})();

}
