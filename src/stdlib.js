// Alzaki standard library (Phase 5) + core builtins.
// Every capability that touches the outside world goes through the security
// engine; everything else is pure computation inside the sandbox.
import { fail } from "./errors.js";
import { runtimeType, display, deepEqual } from "./types.js";
import {
  secureReadFile, secureWriteFile, secureAppendFile, secureDeleteFile,
  secureFileExists, secureListDir, secureHttpGet, secureExec, secureEnv,
} from "./security.js";
import { runInThreadSync } from "./parallel.js";

export const some = value => ({ __option: true, some: true, value });
export const none = () => ({ __option: true, some: false, value: null });
export const ok = value => ({ __result: true, ok: true, value });
export const err = value => ({ __result: true, ok: false, value });

// helpers: { callValue(fn, args, node), guardString, guardArray, output }
export function createBuiltins(ctx, helpers) {
  const needNumber = (v, name) => {
    if (typeof v !== "number") fail("A4004", `${name} expects Number, got ${runtimeType(v)}`, {});
    return v;
  };
  const needString = (v, name) => {
    if (typeof v !== "string") fail("A4004", `${name} expects String, got ${runtimeType(v)}`, {});
    return v;
  };
  const needArray = (v, name) => {
    if (!Array.isArray(v)) fail("A4004", `${name} expects Array, got ${runtimeType(v)}`, {});
    return v;
  };
  const wrapResult = fn => (...args) => {
    try { return ok(fn(...args)); }
    catch (e) {
      if (e.code?.startsWith("A6")) throw e; // permission errors stay loud
      return err(e.message);
    }
  };

  const builtins = {
    len: a => {
      if (!Array.isArray(a) && typeof a !== "string" &&
          !(a && typeof a === "object")) {
        fail("A4004", `len expects Array, String or Map, got ${runtimeType(a)}`, {});
      }
      return Array.isArray(a) || typeof a === "string" ? a.length : Object.keys(a).length;
    },
    push: (a, v) => { needArray(a, "push").push(v); return helpers.guardArray(a); },
    pop: a => {
      needArray(a, "pop");
      return a.length ? some(a.pop()) : none();
    },
    str: v => helpers.guardString(display(v)),
    num: v => {
      const n = Number(v);
      if (Number.isNaN(n)) fail("A4004", `num cannot convert ${runtimeType(v)} '${v}' to Number`, {});
      return n;
    },
    abs: v => Math.abs(needNumber(v, "abs")),
    floor: v => Math.floor(needNumber(v, "floor")),
    ceil: v => Math.ceil(needNumber(v, "ceil")),
    round: v => Math.round(needNumber(v, "round")),
    sqrt: v => Math.sqrt(needNumber(v, "sqrt")),
    pow: (a, b) => Math.pow(needNumber(a, "pow"), needNumber(b, "pow")),
    min: (...a) => Math.min(...a.map(v => needNumber(v, "min"))),
    max: (...a) => Math.max(...a.map(v => needNumber(v, "max"))),
    type: v => runtimeType(v),
    range: (...a) => {
      const [start, end, step] = a.length === 1 ? [0, a[0], 1]
        : a.length === 2 ? [a[0], a[1], 1] : a;
      [start, end, step].forEach(v => needNumber(v, "range"));
      if (step === 0) fail("A4004", "range step cannot be 0", {});
      const out = [];
      if (step > 0) for (let i = start; i < end; i += step) out.push(i);
      else for (let i = start; i > end; i += step) out.push(i);
      return helpers.guardArray(out);
    },
    map: (a, fn) => needArray(a, "map").map(v => helpers.callValue(fn, [v], null)),
    filter: (a, fn) => needArray(a, "filter")
      .filter(v => helpers.truthy(helpers.callValue(fn, [v], null))),
    reduce: (a, fn, init) => needArray(a, "reduce")
      .reduce((acc, v) => helpers.callValue(fn, [acc, v], null), init),
    sort: a => [...needArray(a, "sort")].sort((x, y) =>
      typeof x === "number" && typeof y === "number" ? x - y
        : String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0),
    reverse: a => [...needArray(a, "reverse")].reverse(),
    join: (a, sep) => needArray(a, "join").map(display).join(needString(sep, "join")),
    split: (s, sep) => needString(s, "split").split(needString(sep, "split")),
    upper: s => needString(s, "upper").toUpperCase(),
    lower: s => needString(s, "lower").toLowerCase(),
    trim: s => needString(s, "trim").trim(),
    contains: (a, v) => Array.isArray(a) ? a.some(x => deepEqual(x, v))
      : needString(a, "contains").includes(needString(v, "contains")),
    startsWith: (s, p) => needString(s, "startsWith").startsWith(needString(p, "startsWith")),
    endsWith: (s, p) => needString(s, "endsWith").endsWith(needString(p, "endsWith")),
    replace: (s, from, to) => needString(s, "replace")
      .split(needString(from, "replace")).join(needString(to, "replace")),
    keys: m => Object.keys(m ?? {}),
    values: m => Object.values(m ?? {}),
    has: (m, k) => !!m && Object.prototype.hasOwnProperty.call(m, k),

    // ---- Expansion (v0.9): strings ----
    repeat: (s, n) => {
      needString(s, "repeat"); needNumber(n, "repeat");
      if (!Number.isInteger(n) || n < 0) fail("A4004", "repeat count must be a whole number >= 0", {});
      return helpers.guardString(s.repeat(n));
    },
    padStart: (s, n, pad) => helpers.guardString(
      needString(s, "padStart").padStart(needNumber(n, "padStart"),
        pad === undefined ? " " : needString(pad, "padStart"))),
    padEnd: (s, n, pad) => helpers.guardString(
      needString(s, "padEnd").padEnd(needNumber(n, "padEnd"),
        pad === undefined ? " " : needString(pad, "padEnd"))),
    substring: (s, start, end) => needString(s, "substring")
      .slice(needNumber(start, "substring"),
        end === undefined ? undefined : needNumber(end, "substring")),
    charAt: (s, i) => {
      needString(s, "charAt"); needNumber(i, "charAt");
      return i >= 0 && i < s.length ? some(s[i]) : none();
    },
    indexOf: (a, v) => {
      if (typeof a === "string") return a.indexOf(needString(v, "indexOf"));
      return needArray(a, "indexOf").findIndex(x => deepEqual(x, v));
    },
    capitalize: s => {
      needString(s, "capitalize");
      return s.length ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s;
    },
    titleCase: s => needString(s, "titleCase").toLowerCase()
      .replace(/(^|\s)(\S)/g, (_, p, c) => p + c.toUpperCase()),
    trimStart: s => needString(s, "trimStart").trimStart(),
    trimEnd: s => needString(s, "trimEnd").trimEnd(),
    replaceFirst: (s, from, to) => needString(s, "replaceFirst")
      .replace(needString(from, "replaceFirst"), needString(to, "replaceFirst")),
    lines: s => helpers.guardArray(needString(s, "lines").split(/\r?\n/)),
    words: s => helpers.guardArray(
      needString(s, "words").trim().split(/\s+/).filter(w => w.length)),
    isBlank: s => needString(s, "isBlank").trim().length === 0,
    countOccurrences: (s, part) => {
      needString(s, "countOccurrences"); needString(part, "countOccurrences");
      if (!part.length) fail("A4004", "countOccurrences part cannot be empty", {});
      return s.split(part).length - 1;
    },

    // ---- Expansion (v0.9): arrays ----
    sum: a => needArray(a, "sum").reduce((t, v) => t + needNumber(v, "sum"), 0),
    avg: a => {
      needArray(a, "avg");
      if (!a.length) fail("A4004", "avg of an empty array", {},
        "Check len(items) before averaging");
      return a.reduce((t, v) => t + needNumber(v, "avg"), 0) / a.length;
    },
    first: a => { needArray(a, "first"); return a.length ? some(a[0]) : none(); },
    last: a => { needArray(a, "last"); return a.length ? some(a[a.length - 1]) : none(); },
    slice: (a, start, end) => helpers.guardArray(
      (Array.isArray(a) ? a : needString(a, "slice"))
        .slice(needNumber(start, "slice"),
          end === undefined ? undefined : needNumber(end, "slice"))),
    concat: (a, b) => helpers.guardArray(
      [...needArray(a, "concat"), ...needArray(b, "concat")]),
    unique: a => helpers.guardArray(needArray(a, "unique")
      .filter((v, i) => a.findIndex(x => deepEqual(x, v)) === i)),
    flatten: a => helpers.guardArray(needArray(a, "flatten")
      .flatMap(v => Array.isArray(v) ? v : [v])),
    zip: (a, b) => helpers.guardArray(
      needArray(a, "zip").slice(0, needArray(b, "zip").length)
        .map((v, i) => [v, b[i]])),
    enumerate: a => helpers.guardArray(needArray(a, "enumerate").map((v, i) => [i, v])),
    count: (a, v) => needArray(a, "count").filter(x => deepEqual(x, v)).length,
    find: (a, fn) => {
      const hit = needArray(a, "find")
        .find(v => helpers.truthy(helpers.callValue(fn, [v], null)));
      return hit === undefined ? none() : some(hit);
    },
    any: (a, fn) => needArray(a, "any")
      .some(v => helpers.truthy(helpers.callValue(fn, [v], null))),
    all: (a, fn) => needArray(a, "all")
      .every(v => helpers.truthy(helpers.callValue(fn, [v], null))),
    take: (a, n) => helpers.guardArray(
      needArray(a, "take").slice(0, Math.max(0, needNumber(n, "take")))),
    drop: (a, n) => helpers.guardArray(
      needArray(a, "drop").slice(Math.max(0, needNumber(n, "drop")))),
    chunk: (a, size) => {
      needArray(a, "chunk"); needNumber(size, "chunk");
      if (!Number.isInteger(size) || size < 1) {
        fail("A4004", "chunk size must be a whole number >= 1", {});
      }
      const out = [];
      for (let i = 0; i < a.length; i += size) out.push(a.slice(i, i + size));
      return helpers.guardArray(out);
    },
    sortBy: (a, fn) => helpers.guardArray([...needArray(a, "sortBy")]
      .map(v => [helpers.callValue(fn, [v], null), v])
      .sort((x, y) => typeof x[0] === "number" && typeof y[0] === "number"
        ? x[0] - y[0]
        : String(x[0]) < String(y[0]) ? -1 : String(x[0]) > String(y[0]) ? 1 : 0)
      .map(pair => pair[1])),
    groupBy: (a, fn) => {
      const out = {};
      for (const v of needArray(a, "groupBy")) {
        const key = String(helpers.callValue(fn, [v], null));
        (out[key] ??= []).push(v);
      }
      return out;
    },

    // ---- Expansion (v0.9): math ----
    clamp: (v, lo, hi) => Math.min(needNumber(hi, "clamp"),
      Math.max(needNumber(lo, "clamp"), needNumber(v, "clamp"))),
    sign: v => Math.sign(needNumber(v, "sign")),
    trunc: v => Math.trunc(needNumber(v, "trunc")),
    ln: v => Math.log(needNumber(v, "ln")),
    log10: v => Math.log10(needNumber(v, "log10")),
    exp: v => Math.exp(needNumber(v, "exp")),
    sin: v => Math.sin(needNumber(v, "sin")),
    cos: v => Math.cos(needNumber(v, "cos")),
    tan: v => Math.tan(needNumber(v, "tan")),
    pi: () => Math.PI,
    tau: () => Math.PI * 2,
    euler: () => Math.E,
    gcd: (a, b) => {
      let x = Math.abs(Math.trunc(needNumber(a, "gcd")));
      let y = Math.abs(Math.trunc(needNumber(b, "gcd")));
      while (y) { [x, y] = [y, x % y]; }
      return x;
    },
    lcm: (a, b) => {
      const x = Math.trunc(needNumber(a, "lcm")), y = Math.trunc(needNumber(b, "lcm"));
      if (!x || !y) return 0;
      let p = Math.abs(x), q = Math.abs(y);
      while (q) { [p, q] = [q, p % q]; }
      return Math.abs(x * y) / p;
    },
    isEven: v => Number.isInteger(needNumber(v, "isEven")) && v % 2 === 0,
    isOdd: v => Number.isInteger(needNumber(v, "isOdd")) && Math.abs(v % 2) === 1,
    factorial: v => {
      needNumber(v, "factorial");
      if (!Number.isInteger(v) || v < 0 || v > 170) {
        fail("A4004", "factorial expects a whole number from 0 to 170", {});
      }
      let out = 1;
      for (let i = 2; i <= v; i++) out *= i;
      return out;
    },
    percent: (part, whole) => {
      needNumber(part, "percent"); needNumber(whole, "percent");
      if (!whole) fail("A4004", "percent whole cannot be 0", {});
      return part / whole * 100;
    },
    // Deterministic seeded random so programs and tests stay reproducible.
    seededRandom: seed => {
      let state = Math.trunc(needNumber(seed, "seededRandom")) >>> 0 || 1;
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 4294967296;
    },

    // ---- Expansion (v0.9): maps + JSON ----
    entries: m => helpers.guardArray(Object.entries(m ?? {}).map(([k, v]) => [k, v])),
    merge: (a, b) => ({ ...(a ?? {}), ...(b ?? {}) }),
    getOr: (m, k, fallback) =>
      m && Object.prototype.hasOwnProperty.call(m, k) ? m[k] : fallback,
    removeKey: (m, k) => {
      const out = { ...(m ?? {}) };
      delete out[k];
      return out;
    },
    jsonPretty: v => helpers.guardString(JSON.stringify(toPlain(v), null, 2)),
    jsonGet: (v, key) => {
      const plain = toPlain(v);
      if (plain && typeof plain === "object" &&
          Object.prototype.hasOwnProperty.call(plain, key)) return some(plain[key]);
      return none();
    },

    Some: v => some(v),
    Ok: v => ok(v),
    Err: v => err(v),
    unwrap: v => {
      if (v?.__option) {
        if (!v.some) fail("A4015", "unwrap called on None", {},
          "Match on the Option or use unwrapOr with a fallback");
        return v.value;
      }
      if (v?.__result) {
        if (!v.ok) fail("A4015", `unwrap called on Err(${display(v.value)})`, {});
        return v.value;
      }
      fail("A4004", `unwrap expects Option or Result, got ${runtimeType(v)}`, {});
    },
    unwrapOr: (v, fallback) => {
      if (v?.__option) return v.some ? v.value : fallback;
      if (v?.__result) return v.ok ? v.value : fallback;
      fail("A4004", `unwrapOr expects Option or Result, got ${runtimeType(v)}`, {});
    },
    isSome: v => !!v?.__option && v.some,
    isNone: v => !!v?.__option && !v.some,
    isOk: v => !!v?.__result && v.ok,
    isErr: v => !!v?.__result && !v.ok,

    // JSON / date / regex / logging / testing
    jsonParse: s => {
      try { return ok(JSON.parse(needString(s, "jsonParse"))); }
      catch (e) { return err(`Invalid JSON: ${e.message}`); }
    },
    jsonStringify: v => helpers.guardString(JSON.stringify(toPlain(v))),
    now: () => Date.now(),
    dateParts: ms => {
      const d = new Date(needNumber(ms, "dateParts"));
      return {
        year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
        hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(),
        weekday: d.getUTCDay(),
      };
    },
    formatDate: ms => new Date(needNumber(ms, "formatDate")).toISOString(),
    regexTest: (pattern, s) => new RegExp(needString(pattern, "regexTest"))
      .test(needString(s, "regexTest")),
    regexReplace: (pattern, s, replacement) => needString(s, "regexReplace")
      .replace(new RegExp(needString(pattern, "regexReplace"), "g"),
        needString(replacement, "regexReplace")),
    regexFind: (pattern, s) => {
      const m = needString(s, "regexFind").match(new RegExp(needString(pattern, "regexFind")));
      return m ? some(m[0]) : none();
    },
    log: v => { helpers.output(`[log] ${display(v)}`); return null; },
    assert: (cond, message) => {
      if (!helpers.truthy(cond)) {
        fail("A4016", `Assertion failed${message ? `: ${message}` : ""}`, {});
      }
      return null;
    },
    assertEqual: (a, b) => {
      if (!deepEqual(a, b)) {
        fail("A4016", `Assertion failed: ${display(a)} != ${display(b)}`, {});
      }
      return null;
    },

    // Cooperative tasks + channels. Tasks run when awaited (or via
    // runTasks); this is concurrency of structure, not parallel threads.
    spawn: (fn, ...args) => helpers.makeTask(() => helpers.callValue(fn, args, null)),
    channel: () => ({ __channel: true, queue: [] }),
    send: (ch, v) => {
      if (!ch?.__channel) fail("A4004", `send expects Channel, got ${runtimeType(ch)}`, {});
      ch.queue.push(v);
      return null;
    },
    recv: ch => {
      if (!ch?.__channel) fail("A4004", `recv expects Channel, got ${runtimeType(ch)}`, {});
      return ch.queue.length ? some(ch.queue.shift()) : none();
    },
    sleep: ms => {
      needNumber(ms, "sleep");
      const capped = Math.min(Math.max(ms, 0), 5000);
      try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, capped);
      } catch {
        // Browser main thread forbids Atomics.wait; bounded busy wait.
        const until = Date.now() + capped;
        while (Date.now() < until) { /* capped at 5s */ }
      }
      return null;
    },

    // Real parallel OS thread: runs Alzaki source in a worker thread with
    // its own secure-by-default permissions, returns its printed output
    // joined by newlines. No shared mutable state between threads.
    threadRun: source => {
      const msg = runInThreadSync(needString(source, "threadRun"), {
        limits: ctx.limits, baseDir: ctx.baseDir,
      });
      return msg.outputs.join("\n");
    },

    // Capability-gated: security engine decides, default is denied.
    readFile: wrapResult(path => helpers.guardString(
      secureReadFile(ctx.security, needString(path, "readFile"), null))),
    writeFile: wrapResult((path, content) =>
      secureWriteFile(ctx.security, needString(path, "writeFile"),
        needString(content, "writeFile"), null)),
    listDir: wrapResult(path => secureListDir(ctx.security, needString(path, "listDir"), null)),
    fileExists: wrapResult(path =>
      secureFileExists(ctx.security, needString(path, "fileExists"), null)),
    appendFile: wrapResult((path, content) =>
      secureAppendFile(ctx.security, needString(path, "appendFile"),
        needString(content, "appendFile"), null)),
    deleteFile: wrapResult(path =>
      secureDeleteFile(ctx.security, needString(path, "deleteFile"), null)),
    fetch: wrapResult(url => helpers.guardString(
      secureHttpGet(ctx.security, needString(url, "fetch"), null))),
    httpGet: wrapResult(url => helpers.guardString(
      secureHttpGet(ctx.security, needString(url, "httpGet"), null))),
    exec: wrapResult(cmd => secureExec(ctx.security, needString(cmd, "exec"), null)),
    env: name => {
      const value = secureEnv(ctx.security, needString(name, "env"), null);
      return value === null ? none() : some(value);
    },
  };
  return builtins;
}

export function toPlain(value) {
  if (Array.isArray(value)) return value.map(toPlain);
  if (value?.__option) return value.some ? toPlain(value.value) : null;
  if (value?.__result) return { ok: value.ok, value: toPlain(value.value) };
  if (value?.__struct) {
    const out = { _type: value.__struct };
    for (const [k, v] of Object.entries(value.fields)) out[k] = toPlain(v);
    return out;
  }
  if (value?.__enum) return { _type: value.__enum, variant: value.variant, args: value.args.map(toPlain) };
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (!k.startsWith("__")) out[k] = toPlain(v);
    }
    return out;
  }
  return value;
}
