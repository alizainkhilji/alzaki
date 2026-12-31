// Alzaki hosted package registry server (zero dependencies, Node http).
//   GET  /health                         -> { ok, packages }
//   GET  /packages                       -> [{ name, versions }]
//   GET  /packages/:name                 -> { name, versions, latest }
//   GET  /packages/:name/:version       -> package record (files+integrity)
//   PUT  /packages/:name/:version       -> publish (Bearer token required
//                                           when ALZAKI_REGISTRY_TOKEN set)
// Storage is a directory of JSON records (same format as the local
// registry). Integrity is verified on publish and on download by clients.
// Honest scope: single-process reference server, no accounts/billing;
// run it behind HTTPS in production.
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { integrityOf } from "./security.js";

const SAFE = /^[A-Za-z0-9._-]+$/;

export function createRegistryServer(options = {}) {
  const dir = options.dir ?? process.env.ALZAKI_REGISTRY_DIR ?? join(process.cwd(), ".alzaki-registry");
  const token = options.token ?? process.env.ALZAKI_REGISTRY_TOKEN ?? null;
  mkdirSync(dir, { recursive: true });

  const recordPath = (name, version) => join(dir, name, `${version}.json`);
  const versionsOf = name => {
    const d = join(dir, name);
    if (!existsSync(d)) return [];
    return readdirSync(d).filter(f => f.endsWith(".json")).map(f => f.slice(0, -5)).sort();
  };
  const send = (res, status, obj) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(obj));
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (req.method === "GET" && url.pathname === "/health") {
      const names = existsSync(dir) ? readdirSync(dir) : [];
      return send(res, 200, { ok: true, packages: names.length });
    }
    if (parts[0] !== "packages") return send(res, 404, { error: "not found" });
    if (req.method === "GET" && parts.length === 1) {
      const names = readdirSync(dir).filter(n => SAFE.test(n));
      return send(res, 200, names.map(name => ({ name, versions: versionsOf(name) })));
    }
    const [, name, version] = parts;
    if (!SAFE.test(name ?? "") || (version && !SAFE.test(version)))
      return send(res, 400, { error: "invalid package name or version" });
    if (req.method === "GET" && parts.length === 2) {
      const versions = versionsOf(name);
      if (!versions.length) return send(res, 404, { error: `package '${name}' not found` });
      return send(res, 200, { name, versions, latest: versions[versions.length - 1] });
    }
    if (req.method === "GET" && parts.length === 3) {
      const path = recordPath(name, version);
      if (!existsSync(path)) return send(res, 404, { error: `package '${name}@${version}' not found` });
      return send(res, 200, JSON.parse(readFileSync(path, "utf8")));
    }
    if (req.method === "PUT" && parts.length === 3) {
      if (token && req.headers.authorization !== `Bearer ${token}`)
        return send(res, 401, { error: "publish requires a valid registry token" });
      const chunks = []; let size = 0;
      req.on("data", c => { size += c.length; if (size > 16 * 1024 * 1024) req.destroy(); chunks.push(c); });
      req.on("end", () => {
        let record;
        try { record = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
        catch { return send(res, 400, { error: "invalid JSON" }); }
        if (record.name !== name || record.version !== version || !record.files)
          return send(res, 400, { error: "record name/version/files do not match the URL" });
        if (integrityOf(record.files) !== record.integrity)
          return send(res, 400, { error: "integrity check failed" });
        const path = recordPath(name, version);
        if (existsSync(path))
          return send(res, 409, { error: `${name}@${version} already published; versions are immutable` });
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify(record, null, 2));
        return send(res, 201, { name, version, integrity: record.integrity });
      });
      return;
    }
    return send(res, 405, { error: "method not allowed" });
  });
  return { server, dir };
}

export function startRegistryServer(options = {}) {
  const { server, dir } = createRegistryServer(options);
  const port = options.port ?? Number(process.env.PORT ?? 4873);
  return new Promise(resolve => {
    server.listen(port, () => resolve({ server, dir, port: server.address().port }));
  });
}
