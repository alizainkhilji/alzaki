// Alzaki standard library (Phase 5) + core builtins.
// Every capability that touches the outside world goes through the security
// engine; everything else is pure computation inside the sandbox.
import { fail } from "./errors.js";
import { runtimeType, display, deepEqual } from "./types.js";
import {
  secureReadFile, secureWriteFile, secureListDir, secureHttpGet, secureExec, secureEnv,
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
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, capped);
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
