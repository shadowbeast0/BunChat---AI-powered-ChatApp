function basename(p) { return String(p).split(/[\/]/).pop(); }
function extname(p) {
  const b = basename(p);
  const i = b.lastIndexOf(".");
  return i > 0 ? b.slice(i) : "";
}
function join(...parts) { return parts.filter(Boolean).join("/").replace(/\/+/g, "/"); }
module.exports = { basename, extname, join };
