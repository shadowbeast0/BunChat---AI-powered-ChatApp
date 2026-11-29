<div align="center">

# 🍔BunChat 

![Node.js](https://img.shields.io/badge/Node.js-43853D?style=flat-square&logo=node.js&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?style=flat-square&logo=python&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)

**AI-Powered Real-Time Chat App**

*BunChat is a real-time chat platform that blends classic messaging with AI moderation, social posting, and community controls. It supports groups, DMs, and public rooms in one interface, plus a built-in safety system that helps keep conversations active without turning them toxic.*

### [🚀 Live Demo](https://shadowbeast0.github.io/BunChat---AI-powered-ChatApp/)

---

### 🎥 Web App Preview

![BunChat Demo](./preview/BunChat_short_gif.gif)

> ⚠️ **Note:** If your local Markdown previewer does not support video playback, **[click here to view the BunChat_Demo.mp4](./preview/BunChat_Demo.mp4)**. (The video player will render automatically once pushed to GitHub).

</div>

---

## ✨ Feature Highlights

### 💬 Real-Time Communication
* **Lightning Fast:** Real-time messaging powered by WebSockets.
* **Versatile Chats:** 1:1 Direct Messages, Group chats with an invite-code join flow, and Public rooms you can create, search, and join.
* **Rich Messaging:** Media support (images + videos) with captions, inline message edits, and message replies.
* **Live Feedback:** Typing indicators for active conversations.
* **Delivery & Read Receipts:** Messages appear instantly while sending, then show ✓ sent and ✓✓ seen in DMs.
* **Stays Signed In:** Your session survives reloads, and signing up logs you straight in.
* **Phone-Ready:** Full-screen chat on phones with a back button, long-press for message actions, and a bottom tab bar.
* **Privacy Controls:** "Delete for me" and "Delete for everyone" options.

### 🛡️ Smart Message Controls
* **Mentions:** Target specific users or use `@here` and `@everyone` (owner/admin only).
* **Content Safety:** Spoiler tags for both text and media.
* **Leak Prevention:** OTP-like content confirmation in groups/rooms.
* **Custom Embellishments:** Inline embed command support: `!embed #RRGGBB <message>`.

### 👑 Community & Moderation System
* **Group Management:** Owner/admin roles, approval-required join modes, and member management (kick/ban/unban). Transfer ownership or customize the group profile and avatar.
* **Room Management:** Advanced moderation including manual mutes (with optional durations), moderation logs (with clear/delete controls), and purge/delete operations.
* **Vibe Checks:** Toggle **Toxic Filter** or **Troll Mode** on a per-room basis.

### 🧠 AI Moderation Engine *(Hybrid Node + Python)*
* **Multi-Model Toxicity Ensemble:** Utilizes `toxic-bert`, `roberta toxicity classifier`, and `martin-ha` models.
* **Smart Scoring:** Room-level moderation scoring (MSS: Mental-State Score) persisted per user.
* **Automated Discipline:** Progressive mute ladder for repeated abuse, repeat toxic paste detection, and room spam slowdown protection.
* **De-escalation:** AI therapist-style DM intervention for heated users.
* **Troll Mode:** Optional *BunBot* troll replies when the room's Troll Mode is activated.
* **System Health:** `/health` endpoint in the moderation service for model readiness checks.

### 📰 Social Feed Integration
* **Built-in Feed:** A posts feed integrated directly into the chat app.
* **Rich Posts:** Create posts with text and optional media.
* **Engagement:** Reaction system (`love`, `like`, `dislike`, `funny`) and comment threads.
* **Ephemeral Content:** Automatic 24-hour post expiry cleanup.

### 👤 Profile & Personalization
* **Identity:** User profiles with bio/about sections, status modes, and avatar upload/delete.
* **Control:** DM block/unblock lists.
* **Tracking:** Mention-aware unread message tracking.

### 🕵️ Hidden & Bonus Features
* **Incognito:** Hidden chats support (hide/unhide groups and DMs).
* **Easter Eggs:** Secret sequence unlock flow for the hidden tab.
* **Konami Code:** Unlocks a typing arena! Test your WPM, accuracy, consistency, and time against a shared leaderboard of every BunChat player.

---

## 🌐 Live Demo

**[shadowbeast0.github.io/BunChat---AI-powered-ChatApp](https://shadowbeast0.github.io/BunChat---AI-powered-ChatApp/)**

Register any username and password, then open a second browser (or a private window) with another account to chat between the two in real time.

* **Toxicity filter:** room messages, captions, posts and comments are scored by `toxic-bert` running in your browser (downloaded once, about 10 seconds), using the same thresholds as the Python service.
* **Groq key (optional):** add your own key from [console.groq.com](https://console.groq.com/keys) under *AI moderation key* on the login screen or in *Settings*. It powers the trolling judge, de-escalation DMs and BunBot roasts. The key stays in your browser and is only sent along with your own requests.

### How the hosted version works

The hosted build runs the same `server.js` and `moderation.js`, on Supabase instead of a Node server:

| Piece | Local | Hosted |
| :--- | :--- | :--- |
| Server logic | Node + Express + `ws` | Supabase Edge Function (`supabase/functions/bunchat`) bundling `server.js` with small adapters in `edge/shims` |
| Database | SQLite | Postgres table `bc_rows` (same JSON rows as `db.js`), locked to the service role |
| Live updates | WebSocket | Supabase Realtime broadcast on a private per-connection channel |
| Uploads | `storage/` folder | Supabase Storage bucket `bunchat` |
| Toxicity models | Python ensemble | `toxic-bert` in the browser + Groq judge in the Edge Function |
| Accounts | Plain passwords | PBKDF2-hashed passwords and signed session tokens, so nobody can act as another user |

### Deploy your own

1. Create a Supabase project and run [`supabase/schema.sql`](supabase/schema.sql) in the SQL editor.
2. Build and deploy the function:
   ```bash
   npm install
   npm run build:edge
   npx supabase functions deploy bunchat --no-verify-jwt --project-ref <your-project-ref>
   ```
3. In the GitHub repo, set the Actions variables `SUPABASE_URL`, `SUPABASE_ANON_KEY` and (optionally) `SUPABASE_FUNCTION_REGION` to your project's region, and enable GitHub Pages with the *GitHub Actions* source. Every push to `main` runs the tests and publishes the site.

---

## 🛠️ Tech Stack

| Domain | Technologies |
| :--- | :--- |
| **Backend** | Node.js, Express, ws (WebSocket), Multer |
| **Frontend** | Vanilla JS, Pug templates, CSS |
| **Database** | SQLite (`better-sqlite3`) with WAL mode enabled |
| **AI Moderation** | Python, Flask, Transformers, Sentence-Transformers, Groq API (Optional) |

> **Note on Data Persistence:** Uses a SQLite-backed system. Features an automatic migration path from legacy JSON files to SQLite on the first run. Persists Users, Messages, Groups, Rooms, Posts, Moderation Scores, and Logs.

---

## 📂 Project Structure

```text
.
├── server.js
├── db.js
├── moderation.js
├── moderation_service.py
├── package.json
├── requirements.txt
├── public/
├── views/
├── storage/
├── edge/                   # adapters + bundler for the Supabase build
├── supabase/
│   ├── schema.sql
│   └── functions/bunchat/  # Edge Function (runtime + bundled server)
├── web/                    # browser transport + GitHub Pages build
└── tests/
```

---

## 🚀 Quick Start

### 1. Install Node dependencies
```bash
npm install
```

### 2. Install Python dependencies
```bash
pip install -r requirements.txt
```

### 3. (Optional) Configure environment
Create a `.env` file for moderation service settings:
```env
GROQ_API_KEY=your_groq_api_key_here
MODERATION_PORT=5050
MODERATION_URL=http://localhost:5050
```
> *Without `GROQ_API_KEY`, core toxicity checks still work; advanced LLM-generated responses will gracefully fall back.*

### 4. Start the Python Moderation Service
```bash
python moderation_service.py
```

### 5. Start the BunChat Server
```bash
npm start
```
*Note: Keep both services running for full AI moderation behavior.*

### 6. Open in your browser
Navigate to `http://localhost:3000`

---

## 📄 License
This project is licensed under the terms in the [LICENSE](LICENSE) file.
