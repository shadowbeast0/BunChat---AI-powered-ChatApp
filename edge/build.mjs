import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const shims = ["express", "http", "ws", "multer", "fs", "path", "crypto"];

const exposeServer = "\n__ctx.maps = { messages, users, groups, rooms, posts, roomModerationLogs, clients };\n";
const exposeModeration = "\n__ctx.mod = { get roomScores() { return roomScores; }, rateBuckets, therapistSentTs, trollCounters };\n";

const result = await build({
  entryPoints: [path.join(root, "server.js")],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "__bunchat",
  platform: "neutral",
  target: "es2022",
  plugins: [{
    name: "bunchat-edge",
    setup(b) {
      b.onResolve({ filter: new RegExp(`^(${shims.join("|")})$`) }, (args) => ({ path: path.join(here, "shims", `${args.path}.js`) }));
      b.onResolve({ filter: /^\.\/db$/ }, () => ({ path: path.join(here, "shims", "db.js") }));
      b.onLoad({ filter: /server\.js$/ }, async (args) => ({ contents: (await readFile(args.path, "utf8")) + exposeServer, loader: "js" }));
      b.onLoad({ filter: /moderation\.js$/ }, async (args) => ({ contents: (await readFile(args.path, "utf8")) + exposeModeration, loader: "js" }));
    },
  }],
});

const code = result.outputFiles[0].text;
const out = `export function createCore(__ctx, setTimeout, setInterval, setImmediate, fetch, process, __dirname) {\n${code}\n}\n`;
await writeFile(path.join(root, "supabase", "functions", "bunchat", "core.js"), out);
console.log(`core.js ${(out.length / 1024).toFixed(1)} KB`);
