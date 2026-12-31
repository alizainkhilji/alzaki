// Alzaki security engine (Phase 4).
//
// Secure by default: filesystem, network and system access are denied until
// the host grants a *scoped* permission — specific directories for files,
// specific hosts for network, specific commands for system. A broad level
// ("read") without a scope is refused, never silently widened.
import {
  readFileSync, writeFileSync, appendFileSync, unlinkSync, readdirSync,
  existsSync, realpathSync, statSync,
} from "node:fs";
import { resolve, sep, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { fail } from "./errors.js";
import { syncHttpGet } from "./http-sync.js";

export const DEFAULT_PERMISSIONS = Object.freeze({
  filesystem: "none", network: "none", system: "none",
});
const LEVELS = ["none", "read", "write", "full"];

export function normalizePermissions(options = {}) {
  const permissions = { ...DEFAULT_PERMISSIONS, ...(options.permissions ?? {}) };
  for (const [key, value] of Object.entries(permissions)) {
    if (!(key in DEFAULT_PERMISSIONS)) {
      fail("A4003", `Unknown permission '${key}'`, {},
        `Known permissions: ${Object.keys(DEFAULT_PERMISSIONS).join(", ")}`);
    }
    if (!LEVELS.includes(value)) {
      fail("A4003", `Invalid permission level '${value}' for ${key}`, {},
        "Use none, read, write or full");
    }
  }
  return {
    permissions,
    allowedDirs: {
      read: [...(options.allowedDirs?.read ?? [])],
      write: [...(options.allowedDirs?.write ?? [])],
    },
    allowedHosts: [...(options.allowedHosts ?? [])],
    allowedCommands: [...(options.allowedCommands ?? [])],
    envAllow: [...(options.envAllow ?? [])],
    baseDir: options.baseDir ?? process.cwd(),
    approveManifest: !!options.approveManifest,
  };
}

// A source-level permission manifest declares what a program needs. It can
// never grant itself access: the host must approve it (approveManifest) or
// grant equivalent scoped permissions. Unapproved requests are refused.
export function applyManifest(security, manifest, node) {
  if (!manifest) return security;
  for (const [cap, req] of Object.entries(manifest)) {
    if (!(cap in DEFAULT_PERMISSIONS)) {
      fail("A6003", `Unknown permission '${cap}' in manifest`, node ?? {});
    }
    if (!LEVELS.includes(req.level)) {
      fail("A6003", `Invalid permission level '${req.level}' for ${cap}`, node ?? {});
    }
    if (req.level === "none") continue;
    if (!security.approveManifest) {
      // Host may already have granted this capability with a scope.
      const granted = security.permissions[cap] !== "none" &&
        (cap !== "filesystem" || security.allowedDirs.read.length ||
         security.allowedDirs.write.length) &&
        (cap !== "network" || security.allowedHosts.length) &&
        (cap !== "system" || security.allowedCommands.length);
      if (!granted) {
        fail("A6003",
          `Program requests ${cap} permission (${req.level}${req.scope ? ` ${req.scope}` : ""}) but the host has not approved it`,
          node ?? {},
          "Approve with --approve-manifest or grant scoped permissions explicitly");
      }
      continue;
    }
    security.permissions[cap] = req.level;
    if (cap === "filesystem" && req.scope) {
      const dir = resolve(security.baseDir, req.scope);
      if (req.level === "read" || req.level === "full") security.allowedDirs.read.push(dir);
      if (req.level === "write" || req.level === "full") security.allowedDirs.write.push(dir);
    }
    if (cap === "network" && req.scope) security.allowedHosts.push(req.scope);
    if (cap === "system" && req.scope) security.allowedCommands.push(req.scope);
  }
  return security;
}

function denied(capability, node) {
  fail("A6001",
    `Permission denied: ${capability} access is not granted to this program`,
    node ?? {},
    `The host must grant a scoped ${capability} permission; Alzaki is secure by default`);
}
function unscoped(capability, level, node, hint) {
  fail("A6002",
    `${capability} access is granted (${level}) but no scope was given, so it is refused`,
    node ?? {}, hint);
}

function resolveInside(dirs, path, baseDir) {
  const target = resolve(baseDir, path);
  for (const dir of dirs) {
    const root = resolve(dir);
    // Resolve symlinks on the existing part so a link cannot escape scope.
    let real = target;
    try { real = realpathSync(target); } catch {
      try { real = resolve(realpathSync(dirname(target)), target.slice(dirname(target).length + 1)); }
      catch { /* keep lexical path */ }
    }
    let realRoot = root;
    try { realRoot = realpathSync(root); } catch { /* keep lexical */ }
    if (real === realRoot || real.startsWith(realRoot + sep)) return target;
  }
  return null;
}

export function secureReadFile(security, path, node) {
  const level = security.permissions.filesystem;
  if (level === "none") denied("filesystem", node);
  if (!security.allowedDirs.read.length) {
    unscoped("filesystem", level, node,
      "Grant allowedDirs.read (CLI: --allow-read=<dir>) so access stays inside one folder");
  }
  const target = resolveInside(security.allowedDirs.read, path, security.baseDir);
  if (!target) {
    fail("A6004", `Permission denied: '${path}' is outside the granted read folder(s)`,
      node ?? {}, "Alzaki programs can only read inside folders the host granted");
  }
  return readFileSync(target, "utf8");
}
export function secureWriteFile(security, path, content, node) {
  const level = security.permissions.filesystem;
  if (level === "none" || level === "read") denied("filesystem", node);
  if (!security.allowedDirs.write.length) {
    unscoped("filesystem", level, node,
      "Grant allowedDirs.write (CLI: --allow-write=<dir>) so access stays inside one folder");
  }
  const target = resolveInside(security.allowedDirs.write, path, security.baseDir);
  if (!target) {
    fail("A6004", `Permission denied: '${path}' is outside the granted write folder(s)`, node ?? {});
  }
  writeFileSync(target, content, "utf8");
  return null;
}
function readTarget(security, path, node) {
  const level = security.permissions.filesystem;
  if (level === "none") denied("filesystem", node);
  if (!security.allowedDirs.read.length) {
    unscoped("filesystem", level, node, "Grant allowedDirs.read (CLI: --allow-read=<dir>)");
  }
  const target = resolveInside(security.allowedDirs.read, path, security.baseDir);
  if (!target) {
    fail("A6004", `Permission denied: '${path}' is outside the granted read folder(s)`,
      node ?? {}, "Alzaki programs can only read inside folders the host granted");
  }
  return target;
}
function writeTarget(security, path, node) {
  const level = security.permissions.filesystem;
  if (level === "none" || level === "read") denied("filesystem", node);
  if (!security.allowedDirs.write.length) {
    unscoped("filesystem", level, node, "Grant allowedDirs.write (CLI: --allow-write=<dir>)");
  }
  const target = resolveInside(security.allowedDirs.write, path, security.baseDir);
  if (!target) {
    fail("A6004", `Permission denied: '${path}' is outside the granted write folder(s)`, node ?? {});
  }
  return target;
}
export function secureFileExists(security, path, node) {
  return existsSync(readTarget(security, path, node));
}
export function secureAppendFile(security, path, content, node) {
  appendFileSync(writeTarget(security, path, node), content, "utf8");
  return null;
}
export function secureDeleteFile(security, path, node) {
  const target = writeTarget(security, path, node);
  if (!statSync(target).isFile()) {
    fail("A6004", `Permission denied: '${path}' is not a file`, node ?? {},
      "deleteFile only removes files inside the granted write folder");
  }
  unlinkSync(target);
  return null;
}
export function secureListDir(security, path, node) {
  const level = security.permissions.filesystem;
  if (level === "none") denied("filesystem", node);
  if (!security.allowedDirs.read.length) {
    unscoped("filesystem", level, node, "Grant allowedDirs.read (CLI: --allow-read=<dir>)");
  }
  const target = resolveInside(security.allowedDirs.read, path, security.baseDir);
  if (!target) fail("A6004", `Permission denied: '${path}' is outside the granted read folder(s)`, node ?? {});
  return readdirSync(target).sort();
}

export function secureHttpGet(security, url, node) {
  const level = security.permissions.network;
  if (level === "none") denied("network", node);
  let parsed;
  try { parsed = new URL(url); } catch {
    fail("A6005", `Invalid URL '${url}'`, node ?? {});
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    fail("A6005", `Only http/https URLs are allowed, got '${parsed.protocol}'`, node ?? {});
  }
  if (!security.allowedHosts.length) {
    unscoped("network", level, node,
      "Grant allowedHosts (CLI: --allow-net=<host>) so access stays scoped");
  }
  const hostOk = security.allowedHosts.some(h =>
    h === "*" || h === parsed.hostname ||
    (h.startsWith("*.") && parsed.hostname.endsWith(h.slice(1))));
  if (!hostOk) {
    fail("A6004", `Permission denied: host '${parsed.hostname}' is not in the granted list`,
      node ?? {}, `Granted hosts: ${security.allowedHosts.join(", ")}`);
  }
  // Curl-free: Node built-in http/https in a bounded child process.
  // Redirects are re-checked against the granted hosts inside the helper.
  try {
    return syncHttpGet(url, security.allowedHosts);
  } catch (e) {
    fail("A6006", `Network request failed: ${e.message}`, node ?? {});
  }
}

export function secureExec(security, commandLine, node) {
  const level = security.permissions.system;
  if (level === "none") denied("system", node);
  if (!security.allowedCommands.length) {
    unscoped("system", level, node,
      "Grant allowedCommands (CLI: --allow-command=<name>) with exact command names");
  }
  const parts = commandLine.match(/"([^"]*)"|'([^']*)'|(\S+)/g) ?? [];
  const argv = parts.map(p => p.replace(/^["']|["']$/g, ""));
  const [command, ...args] = argv;
  if (!command || !security.allowedCommands.includes(command)) {
    fail("A6004",
      `Permission denied: command '${command ?? ""}' is not in the granted list`,
      node ?? {}, `Granted commands: ${security.allowedCommands.join(", ")}`);
  }
  if (args.some(a => /[;&|`$><\n]/.test(a))) {
    fail("A6004", "Permission denied: shell metacharacters are not allowed", node ?? {});
  }
  const result = spawnSync(command, args,
    { encoding: "utf8", timeout: 15000, maxBuffer: 1024 * 1024, shell: false });
  if (result.error) fail("A6006", `Command failed: ${result.error.message}`, node ?? {});
  if (result.status !== 0) {
    fail("A6006", `Command '${command}' exited ${result.status}: ${(result.stderr || "").trim()}`, node ?? {});
  }
  return result.stdout;
}

export function secureEnv(security, name, node) {
  if (security.permissions.system === "none") denied("system", node);
  if (!security.envAllow.includes(name)) {
    fail("A6004", `Permission denied: environment variable '${name}' is not granted`, node ?? {},
      "The host grants specific variables with envAllow");
  }
  return process.env[name] ?? null;
}

// ---- Package verification (Phase 4/6) ----
export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}
export function integrityOf(files) {
  // files: {relativePath: content} -> stable hash over sorted entries
  const hash = createHash("sha256");
  for (const name of Object.keys(files).sort()) {
    hash.update(name); hash.update("\0"); hash.update(files[name]); hash.update("\0");
  }
  return `sha256-${hash.digest("hex")}`;
}
export function generateSigningKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKey: publicKey.export({ type: "spki", format: "pem" }),
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}
export function signIntegrity(integrity, privateKeyPem) {
  return sign(null, Buffer.from(integrity), privateKeyPem).toString("base64");
}
export function verifyIntegrity(integrity, signatureB64, publicKeyPem) {
  try {
    return verify(null, Buffer.from(integrity), publicKeyPem,
      Buffer.from(signatureB64, "base64"));
  } catch { return false; }
}
export { existsSync, statSync };
