import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
import { checkProgram } from "./checker.js";
import { fail, AlzakiError } from "./errors.js";
import { matchesAnnotation, runtimeType } from "./types.js";

// Alzaki secure runtime (Phase 1).
//
// Secure by default: a program gets no filesystem, network or system access
// unless the host explicitly grants a permission, and even then Phase 1 does
// not implement those capabilities yet — the call is refused, never faked.
// Resource limits bound steps, loop iterations, call depth, output and the
// size of strings/arrays so a runaway or hostile program stops cleanly.

export const DEFAULT_LIMITS = Object.freeze({
  maxSteps: 1_000_000,
  maxLoopIterations: 1_000_000,
  maxCallDepth: 500,
  maxOutputLines: 10_000,
  maxStringLength: 1_000_000,
  maxArrayLength: 100_000,
});

export const DEFAULT_PERMISSIONS = Object.freeze({
  filesystem: "none",
  network: "none",
  system: "none",
});

class ReturnSignal { constructor(value) { this.value = value; } }

export class Environment {
  constructor(parent = null) {
    this.vars = new Map();
    this.consts = new Set();
    this.parent = parent;
  }
  define(name, value, mutable = true) {
    this.vars.set(name, value);
    if (!mutable) this.consts.add(name); else this.consts.delete(name);
  }
  get(name, node) {
    if (this.vars.has(name)) return this.vars.get(name);
    if (this.parent) return this.parent.get(name, node);
    fail("A4001", `Undefined variable '${name}'`, node ?? {},
      "Declare it first with let or const");
  }
  set(name, value, node) {
    if (this.vars.has(name)) {
      if (this.consts.has(name)) {
        fail("A4002", `Cannot assign to '${name}' because it is const`, node ?? {});
      }
      this.vars.set(name, value);
      return;
    }
    if (this.parent) { this.parent.set(name, value, node); return; }
    fail("A4001", `Undefined variable '${name}'`, node ?? {},
      "Declare it first with let or const");
  }
}

function makeContext(options = {}) {
  const limits = { ...DEFAULT_LIMITS, ...(options.limits ?? {}) };
  const permissions = { ...DEFAULT_PERMISSIONS, ...(options.permissions ?? {}) };
  for (const [key, value] of Object.entries(permissions)) {
    if (!(key in DEFAULT_PERMISSIONS)) {
      fail("A4003", `Unknown permission '${key}'`, {},
        `Known permissions: ${Object.keys(DEFAULT_PERMISSIONS).join(", ")}`);
    }
    if (!["none", "read", "write", "full"].includes(value)) {
      fail("A4003", `Invalid permission level '${value}' for ${key}`, {},
        "Use none, read, write or full");
    }
  }
  return {
    output: options.output ?? console.log,
    limits, permissions,
    steps: 0, callDepth: 0, outputLines: 0,
  };
}

function step(ctx, node) {
  if (++ctx.steps > ctx.limits.maxSteps) {
    fail("A5001",
      `Step limit exceeded (${ctx.limits.maxSteps} steps) — possible infinite loop`,
      node ?? {}, "Raise limits.maxSteps if this program legitimately needs more");
  }
}

function guardString(ctx, value, node) {
  if (typeof value === "string" && value.length > ctx.limits.maxStringLength) {
    fail("A5002", `String size limit exceeded (${ctx.limits.maxStringLength} characters)`, node ?? {});
  }
  return value;
}
function guardArray(ctx, value, node) {
  if (Array.isArray(value) && value.length > ctx.limits.maxArrayLength) {
    fail("A5003", `Array size limit exceeded (${ctx.limits.maxArrayLength} items)`, node ?? {});
  }
  return value;
}

function denied(ctx, capability, node) {
  return () => {
    const level = ctx.permissions[capability];
    if (level === "none") {
      fail("A6001",
        `Permission denied: ${capability} access is not granted to this program`,
        node ?? {},
        `The host must grant permissions.${capability} explicitly; Alzaki is secure by default`);
    }
    fail("A6002",
      `${capability} access is granted (${level}) but not implemented in Phase 1`,
      node ?? {}, "This capability arrives in a later phase; it is never faked");
  };
}

export function createGlobalEnv(ctx) {
  const env = new Environment();
  const needNumber = (v, name) => {
    if (typeof v !== "number") fail("A4004", `${name} expects Number, got ${runtimeType(v)}`, {});
    return v;
  };
  const builtins = {
    len: a => {
      if (!Array.isArray(a) && typeof a !== "string") {
        fail("A4004", `len expects Array or String, got ${runtimeType(a)}`, {});
      }
      return a.length;
    },
    push: (a, v) => {
      if (!Array.isArray(a)) fail("A4004", `push expects Array, got ${runtimeType(a)}`, {});
      a.push(v);
      return guardArray(ctx, a, null);
    },
    str: v => guardString(ctx,
      Array.isArray(v) ? JSON.stringify(v) : v === null ? "null" : String(v), null),
    num: v => {
      const n = Number(v);
      if (Number.isNaN(n)) fail("A4004", `num cannot convert ${runtimeType(v)} '${v}' to Number`, {});
      return n;
    },
    abs: v => Math.abs(needNumber(v, "abs")),
    floor: v => Math.floor(needNumber(v, "floor")),
    ceil: v => Math.ceil(needNumber(v, "ceil")),
    sqrt: v => Math.sqrt(needNumber(v, "sqrt")),
    min: (...a) => Math.min(...a.map(v => needNumber(v, "min"))),
    max: (...a) => Math.max(...a.map(v => needNumber(v, "max"))),
    type: v => runtimeType(v),
    readFile: denied(ctx, "filesystem", null),
    writeFile: denied(ctx, "filesystem", null),
    fetch: denied(ctx, "network", null),
    exec: denied(ctx, "system", null),
  };
  for (const [k, v] of Object.entries(builtins)) env.define(k, v, false);
  return env;
}

function truthy(v) { return v !== false && v !== null && v !== 0 && v !== ""; }

function checkAnnotation(annotation, value, node, what) {
  if (annotation && !matchesAnnotation(annotation, value)) {
    fail("A4005",
      `Type mismatch in ${what}: expected ${annotation}, got ${runtimeType(value)}`, node);
  }
}

export function evaluate(node, env, ctx = makeContext()) {
  step(ctx, node);
  switch (node.kind) {
    case "program":
    case "block": {
      const scope = node.kind === "block" ? new Environment(env) : env;
      let result = null;
      for (const stmt of node.body) result = evaluate(stmt, scope, ctx);
      return result;
    }
    case "let": {
      // Named/recursive functions need their name visible inside the body.
      const value = evaluate(node.value, env, ctx);
      checkAnnotation(node.type, value, node.value, `declaration of '${node.name}'`);
      env.define(node.name, value, node.mutable);
      if (value?.__fn) value.name = node.name;
      return value;
    }
    case "assign": {
      const value = evaluate(node.value, env, ctx);
      if (node.target.kind === "variable") {
        env.set(node.target.name, value, node.target);
      } else {
        const obj = evaluate(node.target.object, env, ctx);
        const index = evaluate(node.target.index, env, ctx);
        checkIndex(obj, index, node.target);
        obj[index] = value;
      }
      return value;
    }
    case "expr":
      return evaluate(node.value, env, ctx);
    case "print": {
      const value = evaluate(node.value, env, ctx);
      if (++ctx.outputLines > ctx.limits.maxOutputLines) {
        fail("A5004", `Output limit exceeded (${ctx.limits.maxOutputLines} lines)`, node);
      }
      ctx.output(Array.isArray(value) ? JSON.stringify(value)
        : value === null ? "null" : String(value));
      return value;
    }
    case "if":
      return truthy(evaluate(node.cond, env, ctx))
        ? evaluate(node.thenBranch, env, ctx)
        : (node.elseBranch ? evaluate(node.elseBranch, env, ctx) : null);
    case "while": {
      let result = null, iterations = 0;
      while (truthy(evaluate(node.cond, env, ctx))) {
        if (++iterations > ctx.limits.maxLoopIterations) {
          fail("A5005",
            `Loop iteration limit exceeded (${ctx.limits.maxLoopIterations}) — possible infinite loop`,
            node, "Raise limits.maxLoopIterations if this loop legitimately needs more");
        }
        result = evaluate(node.body, env, ctx);
      }
      return result;
    }
    case "return":
      throw new ReturnSignal(node.value ? evaluate(node.value, env, ctx) : null);
    case "literal":
      return node.value;
    case "variable":
      return env.get(node.name, node);
    case "array":
      return guardArray(ctx, node.items.map(item => evaluate(item, env, ctx)), node);
    case "index": {
      const obj = evaluate(node.object, env, ctx);
      const index = evaluate(node.index, env, ctx);
      checkIndex(obj, index, node);
      return obj[index];
    }
    case "function":
      return {
        __fn: true, name: null, params: node.params,
        returnType: node.returnType, body: node.body, closure: env,
      };
    case "call": {
      const callee = evaluate(node.callee, env, ctx);
      const args = node.args.map(a => evaluate(a, env, ctx));
      if (typeof callee === "function") return callee(...args);
      if (callee?.__fn) {
        if (args.length !== callee.params.length) {
          fail("A4006",
            `Wrong number of arguments: expected ${callee.params.length}, got ${args.length}`,
            node);
        }
        if (ctx.callDepth >= ctx.limits.maxCallDepth) {
          fail("A5006",
            `Call depth limit exceeded (${ctx.limits.maxCallDepth}) — possible infinite recursion`,
            node, "Raise limits.maxCallDepth if this recursion legitimately needs more");
        }
        const scope = new Environment(callee.closure);
        // Recursion: the function's own name resolves inside its body even
        // though the binding is defined after the closure is created.
        if (callee.name && !scope.vars.has(callee.name)) {
          try { scope.define(callee.name, callee.closure.get(callee.name, node), false); }
          catch { scope.define(callee.name, callee, false); }
        }
        callee.params.forEach((p, i) => {
          checkAnnotation(p.type, args[i], node.args[i], `argument '${p.name}'`);
          scope.define(p.name, args[i]);
        });
        ctx.callDepth++;
        try {
          const result = evaluate(callee.body, scope, ctx);
          checkAnnotation(callee.returnType, result, node, "return value");
          return result;
        } catch (e) {
          if (e instanceof ReturnSignal) {
            checkAnnotation(callee.returnType, e.value, node, "return value");
            return e.value;
          }
          throw e;
        } finally {
          ctx.callDepth--;
        }
      }
      fail("A4007", `Value of type ${runtimeType(callee)} is not callable`, node.callee);
    }
    case "unary": {
      const v = evaluate(node.value, env, ctx);
      if (node.op === "-") {
        if (typeof v !== "number") {
          fail("A4008", `Unary - expects Number, got ${runtimeType(v)}`, node);
        }
        return -v;
      }
      return !truthy(v);
    }
    case "binary": {
      if (node.op === "&&") {
        return truthy(evaluate(node.left, env, ctx)) &&
          truthy(evaluate(node.right, env, ctx));
      }
      if (node.op === "||") {
        return truthy(evaluate(node.left, env, ctx)) ||
          truthy(evaluate(node.right, env, ctx));
      }
      const l = evaluate(node.left, env, ctx);
      const r = evaluate(node.right, env, ctx);
      switch (node.op) {
        case "+":
          if (typeof l === "number" && typeof r === "number") return l + r;
          if (typeof l === "string" && typeof r === "string") {
            return guardString(ctx, l + r, node);
          }
          fail("A4008",
            `Operator + cannot combine ${runtimeType(l)} and ${runtimeType(r)}`, node,
            "Convert explicitly with str() or num()");
        case "-": case "*": case "/": case "%": {
          if (typeof l !== "number" || typeof r !== "number") {
            fail("A4008",
              `Operator ${node.op} expects Number operands, got ${runtimeType(l)} and ${runtimeType(r)}`,
              node);
          }
          if ((node.op === "/" || node.op === "%") && r === 0) {
            fail("A4009", node.op === "/" ? "Division by zero" : "Modulo by zero", node);
          }
          return node.op === "-" ? l - r
            : node.op === "*" ? l * r
            : node.op === "/" ? l / r : l % r;
        }
        case "==": return l === r;
        case "!=": return l !== r;
        case "<": case ">": case "<=": case ">=": {
          const ok = (typeof l === "number" && typeof r === "number") ||
            (typeof l === "string" && typeof r === "string");
          if (!ok) {
            fail("A4008",
              `Operator ${node.op} cannot compare ${runtimeType(l)} with ${runtimeType(r)}`, node);
          }
          return node.op === "<" ? l < r
            : node.op === ">" ? l > r
            : node.op === "<=" ? l <= r : l >= r;
        }
      }
    }
  }
  fail("A4010", `Unknown node kind '${node.kind}'`, node);
}

function checkIndex(obj, index, node) {
  if (!Array.isArray(obj) && typeof obj !== "string") {
    fail("A4011", `Cannot index ${runtimeType(obj)}`, node);
  }
  if (typeof index !== "number" || !Number.isInteger(index)) {
    fail("A4012", `Index must be a whole Number, got ${runtimeType(index)}`, node);
  }
  if (index < 0 || index >= obj.length) {
    fail("A4013",
      `Index ${index} out of bounds for length ${obj.length}`, node,
      "Valid indexes run from 0 to length - 1; use push() to append");
  }
}

// Parse + type-check without running. Throws AlzakiError on the first problem.
export function check(source) {
  const program = parse(tokenize(source));
  checkProgram(program);
  return program;
}

// Run Alzaki source in the secure runtime.
//   run(source)
//   run(source, outputFn)                    (backwards compatible)
//   run(source, { output, limits, permissions, typeCheck })
export function run(source, optionsOrOutput) {
  const options = typeof optionsOrOutput === "function"
    ? { output: optionsOrOutput }
    : (optionsOrOutput ?? {});
  const program = parse(tokenize(source));
  if (options.typeCheck !== false) checkProgram(program);
  const ctx = makeContext(options);
  const env = createGlobalEnv(ctx);
  try {
    return evaluate(program, env, ctx);
  } catch (e) {
    if (e instanceof ReturnSignal) {
      fail("A4014", "return outside a function", {});
    }
    if (e instanceof RangeError) {
      fail("A5006", "Call depth limit exceeded — possible infinite recursion", {});
    }
    throw e;
  }
}

export { AlzakiError };
