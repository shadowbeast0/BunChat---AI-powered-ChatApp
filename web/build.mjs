import pug from "pug";
import { cp, mkdir, rm, writeFile, copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist");
const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const region = process.env.SUPABASE_FUNCTION_REGION || "";
if (!url || !anonKey) {
  console.error("SUPABASE_URL and SUPABASE_ANON_KEY are required");
  process.exit(1);
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(path.join(root, "public"), out, { recursive: true });
await copyFile(path.join(root, "web", "transport.js"), path.join(out, "transport.js"));

const appPath = path.join(out, "app.js");
const appSource = await readFile(appPath, "utf8");
const socketCall = 'new WebSocket(location.origin.replace(/^http/, "ws"))';
if (!appSource.includes(socketCall)) throw new Error("socket constructor not found in app.js");
await writeFile(appPath, appSource.replace(socketCall, "new BunChatSocket()"));

const stamp = Date.now().toString(36);

let html = pug.renderFile(path.join(root, "views", "index.pug"), { hosted: true });
html = html
  .replace('href="/style.css"', `href="style.css?v=${stamp}"`)
  .replace('href="/refresh.css"', `href="refresh.css?v=${stamp}"`)
  .split('"/favicon.svg"').join('"favicon.svg"')
  .replace(
    '<script src="/app.js"></script>',
    [
      `<script>window.BUNCHAT_CONFIG = ${JSON.stringify({ url, anonKey, region })};</script>`,
      '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.min.js"></script>',
      `<script src="transport.js?v=${stamp}"></script>`,
      `<script src="app.js?v=${stamp}"></script>`,
    ].join(""),
  );
if (!html.includes("transport.js")) throw new Error("app.js script tag not found");
await writeFile(path.join(out, "index.html"), html);
await writeFile(path.join(out, ".nojekyll"), "");
console.log("dist ready");
