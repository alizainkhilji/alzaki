// Synchronous HTTP(S) without curl: a short-lived Node child process does
// the async socket work with Node's built-in http/https modules and prints
// the body; the parent waits with spawnSync. Redirects are followed only
// to hosts the caller allows, response size and time are bounded.
import { spawnSync } from "node:child_process";

const CHILD = `
const http = require("node:http"), https = require("node:https");
const [method, url, allowedJson, body, headersJson] = process.argv.slice(1);
const allowed = JSON.parse(allowedJson || "[]");
const headers = JSON.parse(headersJson || "{}");
function hostOk(host) {
  return allowed.some(h => h === "*" || h === host ||
    (h.startsWith("*.") && host.endsWith(h.slice(1))));
}
function go(current, redirects) {
  const u = new URL(current);
  if (!["http:", "https:"].includes(u.protocol)) { console.error("bad protocol"); process.exit(3); }
  if (allowed.length && !hostOk(u.hostname)) { console.error("host not allowed: " + u.hostname); process.exit(4); }
  const lib = u.protocol === "https:" ? https : http;
  const req = lib.request(u, { method, headers, timeout: 15000 }, res => {
    if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
      res.resume();
      if (redirects >= 5) { console.error("too many redirects"); process.exit(5); }
      const next = new URL(res.headers.location, u).toString();
      go(next, redirects + 1);
      return;
    }
    const chunks = []; let size = 0;
    res.on("data", c => { size += c.length; if (size > 1048576) { req.destroy(); console.error("response too large"); process.exit(6); } chunks.push(c); });
    res.on("end", () => {
      process.stdout.write(JSON.stringify({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
    });
  });
  req.on("timeout", () => { req.destroy(); console.error("request timed out"); process.exit(7); });
  req.on("error", e => { console.error(e.message); process.exit(8); });
  if (body) req.write(body);
  req.end();
}
go(url, 0);
`;

export function syncHttpRequest(method, url, options = {}) {
  const result = spawnSync(process.execPath,
    ["-e", CHILD, method, url, JSON.stringify(options.allowedHosts ?? []),
     options.body ?? "", JSON.stringify(options.headers ?? {})],
    { encoding: "utf8", timeout: options.timeoutMs ?? 20000, maxBuffer: 4 * 1024 * 1024 });
  if (result.error) throw new Error(result.error.message);
  if (result.status !== 0) {
    throw new Error((result.stderr || "").trim() || `HTTP request failed (${result.status})`);
  }
  return JSON.parse(result.stdout);
}
export function syncHttpGet(url, allowedHosts = []) {
  const { status, body } = syncHttpRequest("GET", url, { allowedHosts });
  if (status >= 400) throw new Error(`HTTP ${status} from ${url}`);
  return body;
}
