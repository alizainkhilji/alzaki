// Alzaki package manager (Phase 6) with integrity verification (Phase 4).
//
// Packages live in a local registry directory (ALZAKI_REGISTRY or
// ~/.alzaki/registry), or on a hosted registry server (src/registry-server.js,
// `alzaki registry serve`) via publishRemote/addRemote. Every installed
// package is recorded in
// alzaki.lock with a SHA-256 integrity hash, verified on install and on
// demand; packages may also carry an Ed25519 signature over the hash.
import {
  existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync,
  cpSync, rmSync, statSync,
} from "node:fs";
import { join, resolve, basename, dirname } from "node:path";
import { homedir } from "node:os";
import { fail } from "./errors.js";
import { syncHttpRequest } from "./http-sync.js";
import { integrityOf, signIntegrity, verifyIntegrity, generateSigningKeys } from "./security.js";

export function registryDir() {
  return process.env.ALZAKI_REGISTRY ?? join(homedir(), ".alzaki", "registry");
}

function readJson(path, fallback = null) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return fallback; }
}
function collectFiles(dir, base = dir, out = {}) {
  for (const entry of readdirSync(dir)) {
    if (entry === "alzaki_modules" || entry === ".git") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collectFiles(full, base, out);
    else out[full.slice(base.length + 1)] = readFileSync(full, "utf8");
  }
  return out;
}

export function initProject(dir, name) {
  mkdirSync(dir, { recursive: true });
  const manifestPath = join(dir, "alzaki.json");
  if (existsSync(manifestPath)) fail("A8001", `alzaki.json already exists in ${dir}`, {});
  const manifest = {
    name: name ?? basename(resolve(dir)), version: "0.1.0",
    main: "main.alz", dependencies: {},
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  const mainPath = join(dir, "main.alz");
  if (!existsSync(mainPath)) {
    writeFileSync(mainPath,
      `// ${manifest.name} — Alzaki program\nprint("Assalam-o-Alaikum from ${manifest.name}");\n`);
  }
  return manifest;
}

export function publishPackage(dir, options = {}) {
  const manifest = readJson(join(dir, "alzaki.json"));
  if (!manifest?.name || !manifest?.version) {
    fail("A8002", "alzaki.json with name and version is required to publish", {});
  }
  const files = collectFiles(dir);
  const integrity = integrityOf(files);
  const record = { name: manifest.name, version: manifest.version, integrity, files };
  if (options.privateKey) {
    record.signature = signIntegrity(integrity, options.privateKey);
    record.publicKey = options.publicKey ?? null;
  }
  const target = join(registryDir(), manifest.name, `${manifest.version}.json`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(record, null, 2));
  return { name: manifest.name, version: manifest.version, integrity, registry: registryDir() };
}

function findInRegistry(name, version) {
  const dir = join(registryDir(), name);
  if (!existsSync(dir)) return null;
  const versions = readdirSync(dir).filter(f => f.endsWith(".json"))
    .map(f => f.slice(0, -5)).sort();
  const chosen = version ?? versions[versions.length - 1];
  if (!chosen) return null;
  return readJson(join(dir, `${chosen}.json`));
}

export function addPackage(projectDir, spec) {
  const manifestPath = join(projectDir, "alzaki.json");
  const manifest = readJson(manifestPath);
  if (!manifest) fail("A8003", "No alzaki.json here — run: alzaki init", {});
  let record;
  if (existsSync(spec) && statSync(spec).isDirectory()) {
    // Local path dependency: publish-then-add through the same verification.
    const published = publishPackage(spec);
    record = findInRegistry(published.name, published.version);
  } else {
    const [name, version] = spec.split("@");
    record = findInRegistry(name, version);
    if (!record) {
      fail("A8004", `Package '${spec}' not found in the local registry (${registryDir()})`, {},
        "Publish locally, add a folder path, or use a hosted registry: alzaki add <name> --registry <url>");
    }
  }
  installRecord(projectDir, record);
  manifest.dependencies[record.name] = record.version;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  return record;
}

function installRecord(projectDir, record) {
  const actual = integrityOf(record.files);
  if (actual !== record.integrity) {
    fail("A8005",
      `Integrity check failed for ${record.name}@${record.version} — package was tampered with`, {});
  }
  if (record.signature && record.publicKey &&
      !verifyIntegrity(record.integrity, record.signature, record.publicKey)) {
    fail("A8006", `Signature check failed for ${record.name}@${record.version}`, {});
  }
  const target = join(projectDir, "alzaki_modules", record.name);
  rmSync(target, { recursive: true, force: true });
  for (const [rel, content] of Object.entries(record.files)) {
    const full = join(target, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  const lockPath = join(projectDir, "alzaki.lock");
  const lock = readJson(lockPath, { packages: {} });
  lock.packages[record.name] = {
    version: record.version, integrity: record.integrity,
    signature: record.signature ?? null, publicKey: record.publicKey ?? null,
  };
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
}

export function installAll(projectDir) {
  const manifest = readJson(join(projectDir, "alzaki.json"));
  if (!manifest) fail("A8003", "No alzaki.json here — run: alzaki init", {});
  const installed = [];
  for (const [name, version] of Object.entries(manifest.dependencies ?? {})) {
    const record = findInRegistry(name, version);
    if (!record) fail("A8004", `Package '${name}@${version}' not found in the local registry`, {});
    installRecord(projectDir, record);
    installed.push(`${name}@${version}`);
  }
  return installed;
}

export function verifyInstalled(projectDir) {
  const lock = readJson(join(projectDir, "alzaki.lock"), { packages: {} });
  const results = [];
  for (const [name, entry] of Object.entries(lock.packages)) {
    const dir = join(projectDir, "alzaki_modules", name);
    if (!existsSync(dir)) {
      results.push({ name, ok: false, reason: "missing" });
      continue;
    }
    const actual = integrityOf(collectFiles(dir));
    let ok = actual === entry.integrity;
    let reason = ok ? "integrity ok" : "integrity mismatch — files changed after install";
    if (ok && entry.signature && entry.publicKey) {
      ok = verifyIntegrity(entry.integrity, entry.signature, entry.publicKey);
      reason = ok ? "integrity + signature ok" : "signature mismatch";
    }
    results.push({ name, version: entry.version, ok, reason });
  }
  return results;
}

export { generateSigningKeys };


// ---- Hosted registry client (sync HTTP, curl-free) ----
function registryRequest(method, registryUrl, path, body) {
  const headers = { "content-type": "application/json" };
  if (process.env.ALZAKI_REGISTRY_TOKEN)
    headers.authorization = `Bearer ${process.env.ALZAKI_REGISTRY_TOKEN}`;
  const host = new URL(registryUrl).hostname;
  let result;
  try {
    result = syncHttpRequest(method, `${registryUrl.replace(/\/$/, "")}${path}`,
      { allowedHosts: [host], body: body ? JSON.stringify(body) : "", headers });
  } catch (e) {
    fail("A8007", `Registry request failed: ${e.message}`, {});
  }
  let parsed = null;
  try { parsed = JSON.parse(result.body); } catch { /* keep null */ }
  if (result.status >= 400)
    fail("A8007", `Registry error ${result.status}: ${parsed?.error ?? result.body}`, {});
  return parsed;
}

export function publishRemote(dir, registryUrl, options = {}) {
  const manifest = readJson(join(dir, "alzaki.json"));
  if (!manifest?.name || !manifest?.version) {
    fail("A8002", "alzaki.json with name and version is required to publish", {});
  }
  const files = collectFiles(dir);
  const integrity = integrityOf(files);
  const record = { name: manifest.name, version: manifest.version, integrity, files };
  if (options.privateKey) {
    record.signature = signIntegrity(integrity, options.privateKey);
    record.publicKey = options.publicKey ?? null;
  }
  const result = registryRequest("PUT", registryUrl,
    `/packages/${encodeURIComponent(record.name)}/${encodeURIComponent(record.version)}`, record);
  return { ...result, registry: registryUrl };
}

export function addRemote(projectDir, spec, registryUrl) {
  const manifestPath = join(projectDir, "alzaki.json");
  const manifest = readJson(manifestPath);
  if (!manifest) fail("A8003", "No alzaki.json here — run: alzaki init", {});
  const [name, requested] = spec.split("@");
  let version = requested;
  if (!version) {
    const info = registryRequest("GET", registryUrl, `/packages/${encodeURIComponent(name)}`);
    version = info.latest;
  }
  const record = registryRequest("GET", registryUrl,
    `/packages/${encodeURIComponent(name)}/${encodeURIComponent(version)}`);
  installRecord(projectDir, record); // integrity + signature verified here
  manifest.dependencies[record.name] = record.version;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  return record;
}
