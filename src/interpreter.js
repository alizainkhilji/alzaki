import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
import { checkProgram, createTypeRegistry } from "./checker.js";
import { fail, AlzakiError } from "./errors.js";
import { matchesAnnotation, runtimeType, display, deepEqual, typeName } from "./types.js";
import { createBuiltins, some, none, ok, err } from "./stdlib.js";
import { normalizePermissions, applyManifest, DEFAULT_PERMISSIONS } from "./security.js";

// Alzaki secure runtime. Secure by default: no filesystem, network or
// system access unless the host grants a scoped permission (Phase 4).
// Resource limits bound steps, loops, call depth, output and sizes.

export const DEFAULT_LIMITS = Object.freeze({
  maxSteps: 1_000_000, maxLoopIterations: 1_000_000, maxCallDepth: 500,
  maxOutputLines: 10_000, maxStringLength: 1_000_000, maxArrayLength: 100_000,
});
export { DEFAULT_PERMISSIONS };

class ReturnSignal { constructor(value) { this.value = value; } }
class BreakSignal {}
class ContinueSignal {}
export { ReturnSignal, BreakSignal, ContinueSignal };

export class Environment {
  constructor(parent = null) {
    this.vars = new Map(); this.consts = new Set(); this.parent = parent;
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

export function makeContext(options = {}) {
  const security = normalizePermissions(options);
  return {
    output: options.output ?? console.log,
    limits: { ...DEFAULT_LIMITS, ...(options.limits ?? {}) },
    security,
    permissions: security.permissions,
    steps: 0, callDepth: 0, outputLines: 0, functionDepth: 0,
    modules: options.modules ?? null,
    moduleResolver: options.moduleResolver ?? null,
    moduleCache: new Map(), moduleStack: [],
    baseDir: security.baseDir,
    onStatement: options.onStatement ?? null,
    filename: options.filename ?? "<alzaki>",
    tasks: [],
  };
}

export function step(ctx, node) {
  if (++ctx.steps > ctx.limits.maxSteps) {
    fail("A5001",
      `Step limit exceeded (${ctx.limits.maxSteps} steps) — possible infinite loop`,
      node ?? {}, "Raise limits.maxSteps if this program legitimately needs more");
  }
}
export function guardString(ctx, value, node) {
  if (typeof value === "string" && value.length > ctx.limits.maxStringLength) {
    fail("A5002", `String size limit exceeded (${ctx.limits.maxStringLength} characters)`, node ?? {});
  }
  return value;
}
export function guardArray(ctx, value, node) {
  if (Array.isArray(value) && value.length > ctx.limits.maxArrayLength) {
    fail("A5003", `Array size limit exceeded (${ctx.limits.maxArrayLength} items)`, node ?? {});
  }
  return value;
}
export function truthy(v) { return v !== false && v !== null && v !== 0 && v !== ""; }

function checkAnnotation(annotation, value, node, what) {
  if (annotation && !matchesAnnotation(annotation, value)) {
    fail("A4005",
      `Type mismatch in ${what}: expected ${typeName(annotation)}, got ${runtimeType(value)}`, node);
  }
}

export function makeTask(ctx, thunk) {
  const task = {
    __task: true, state: "pending", result: null, error: null,
    run() {
      if (task.state === "done") return task.result;
      if (task.state === "failed") throw task.error;
      task.state = "running";
      try {
        task.result = thunk();
        task.state = "done";
        return task.result;
      } catch (e) {
        task.state = "failed"; task.error = e;
        throw e;
      }
    },
  };
  ctx.tasks.push(task);
  return task;
}

export function callValue(ctx, callee, args, node) {
  if (callee?.__vmfn && ctx.vmCall) return ctx.vmCall(callee, args, node);
  if (typeof callee === "function") return callee(...args);
  if (callee?.__enumCtor) {
    if (args.length !== callee.arity) {
      fail("A4006",
        `Variant '${callee.variant}' holds ${callee.arity} value(s), got ${args.length}`, node ?? {});
    }
    return { __enum: callee.enumName, variant: callee.variant, args };
  }
  if (callee?.__fn) {
    if (args.length !== callee.params.length) {
      fail("A4006",
        `Wrong number of arguments: expected ${callee.params.length}, got ${args.length}`, node ?? {});
    }
    const invoke = () => {
      if (ctx.callDepth >= ctx.limits.maxCallDepth) {
        fail("A5006",
          `Call depth limit exceeded (${ctx.limits.maxCallDepth}) — possible infinite recursion`,
          node ?? {}, "Raise limits.maxCallDepth if this recursion legitimately needs more");
      }
      const scope = new Environment(callee.closure);
      if (callee.name && !scope.vars.has(callee.name)) {
        try { scope.define(callee.name, callee.closure.get(callee.name, node), false); }
        catch { scope.define(callee.name, callee, false); }
      }
      callee.params.forEach((p, i) => {
        checkAnnotation(p.type, args[i], node?.args?.[i] ?? node, `argument '${p.name}'`);
        scope.define(p.name, args[i]);
      });
      ctx.callDepth++; ctx.functionDepth++;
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
      } finally { ctx.callDepth--; ctx.functionDepth--; }
    };
    return callee.async ? makeTask(ctx, invoke) : invoke();
  }
  fail("A4007", `Value of type ${runtimeType(callee)} is not callable`, node?.callee ?? node ?? {});
}

export function createGlobalEnv(ctx) {
  const env = new Environment();
  const builtins = createBuiltins(ctx, {
    callValue: (fn, args, node) => callValue(ctx, fn, args, node),
    guardString: v => guardString(ctx, v, null),
    guardArray: v => guardArray(ctx, v, null),
    truthy,
    output: v => ctx.output(v),
    makeTask: thunk => makeTask(ctx, thunk),
  });
  for (const [k, v] of Object.entries(builtins)) env.define(k, v, false);
  env.define("None", none(), false);
  env.__builtins = new Set([...Object.keys(builtins), "None"]);
  return env;
}

function resolveModuleSource(ctx, path, node) {
  if (ctx.modules && Object.prototype.hasOwnProperty.call(ctx.modules, path)) {
    return { source: ctx.modules[path], filename: path, dir: ctx.baseDir };
  }
  if (ctx.moduleResolver) {
    const resolved = ctx.moduleResolver(path, ctx.baseDir);
    if (resolved) return resolved;
  }
  const candidates = [
    resolve(ctx.baseDir, path),
    resolve(ctx.baseDir, `${path}.alz`),
    join(ctx.baseDir, "alzaki_modules", path, "main.alz"),
    join(ctx.baseDir, "alzaki_modules", `${path}.alz`),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return { source: readFileSync(candidate, "utf8"), filename: candidate, dir: dirname(candidate) };
    }
  }
  fail("A4017", `Module '${path}' not found`, node ?? {},
    "Check the path, or install it with: alzaki add <package>");
}

export function loadModule(ctx, path, node) {
  const { source, filename, dir } = resolveModuleSource(ctx, path, node);
  if (ctx.moduleCache.has(filename)) return ctx.moduleCache.get(filename);
  if (ctx.moduleStack.includes(filename)) {
    fail("A4018", `Circular import involving '${path}'`, node ?? {});
  }
  const program = parse(tokenize(source));
  checkProgram(program);
  const moduleCtx = { ...ctx, baseDir: dir, filename };
  const env = createGlobalEnv(moduleCtx);
  ctx.moduleStack.push(filename);
  try {
    evaluate(program, env, moduleCtx);
  } finally { ctx.moduleStack.pop(); }
  const exports = {};
  for (const stmt of program.body) {
    if (!stmt.exported) continue;
    const name = stmt.name;
    if (name && env.vars.has(name)) exports[name] = env.vars.get(name);
  }
  const mod = { __module: true, name: path, exports };
  ctx.moduleCache.set(filename, mod);
  return mod;
}

function matchPattern(ctx, pattern, value, env) {
  switch (pattern.kind) {
    case "patternWildcard": return true;
    case "patternLiteral": return deepEqual(value, pattern.value);
    case "patternBind": env.define(pattern.name, value); return true;
    case "patternVariant": {
      if (pattern.variant === "Some") {
        return !!value?.__option && value.some &&
          matchBindings(ctx, pattern.bindings, [value.value], env);
      }
      if (pattern.variant === "None") return !!value?.__option && !value.some;
      if (pattern.variant === "Ok") {
        return !!value?.__result && value.ok &&
          matchBindings(ctx, pattern.bindings, [value.value], env);
      }
      if (pattern.variant === "Err") {
        return !!value?.__result && !value.ok &&
          matchBindings(ctx, pattern.bindings, [value.value], env);
      }
      return !!value?.__enum && value.variant === pattern.variant &&
        (!pattern.enumName || value.__enum === pattern.enumName) &&
        matchBindings(ctx, pattern.bindings, value.args, env);
    }
  }
  return false;
}
function matchBindings(ctx, bindings, values, env) {
  if (bindings.length !== values.length) return false;
  return bindings.every((b, i) => matchPattern(ctx, b, values[i], env));
}

const STATEMENT_KINDS = new Set(["let", "assign", "expr", "print", "if",
  "while", "for", "return", "break", "continue", "import", "struct", "enum"]);
export function evaluate(node, env, ctx = makeContext()) {
  step(ctx, node);
  if (ctx.onStatement && STATEMENT_KINDS.has(node.kind)) {
    ctx.onStatement(node, env, ctx);
  }
  switch (node.kind) {
    case "program":
    case "block": {
      const scope = node.kind === "block" ? new Environment(env) : env;
      let result = null;
      for (const stmt of node.body) result = evaluate(stmt, scope, ctx);
      return result;
    }
    case "permissions": return null; // applied before execution
    case "import": {
      const mod = loadModule(ctx, node.path, node);
      if (node.alias) env.define(node.alias, mod, false);
      for (const n of node.names ?? []) {
        if (!(n.name in mod.exports)) {
          fail("A4019", `Module '${node.path}' does not export '${n.name}'`, node,
            `Exports: ${Object.keys(mod.exports).join(", ") || "(none)"}`);
        }
        env.define(n.alias, mod.exports[n.name], false);
      }
      return mod;
    }
    case "struct": {
      const decl = { __structDecl: true, name: node.name, fields: node.fields };
      env.define(node.name, decl, false);
      return decl;
    }
    case "enum": {
      const decl = { __enumDecl: true, name: node.name, variants: node.variants };
      env.define(node.name, decl, false);
      return decl;
    }
    case "let": {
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
      } else if (node.target.kind === "member") {
        const obj = evaluate(node.target.object, env, ctx);
        if (obj?.__struct) {
          if (!(node.target.name in obj.fields)) {
            fail("A4020", `Struct '${obj.__struct}' has no field '${node.target.name}'`, node.target);
          }
          obj.fields[node.target.name] = value;
        } else if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          obj[node.target.name] = value;
        } else {
          fail("A4020", `Cannot set field '${node.target.name}' on ${runtimeType(obj)}`, node.target);
        }
      } else {
        const obj = evaluate(node.target.object, env, ctx);
        const index = evaluate(node.target.index, env, ctx);
        if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof index === "string") {
          obj[index] = value;
        } else {
          checkIndex(obj, index, node.target);
          obj[index] = value;
        }
      }
      return value;
    }
    case "expr": return evaluate(node.value, env, ctx);
    case "print": {
      const value = evaluate(node.value, env, ctx);
      if (++ctx.outputLines > ctx.limits.maxOutputLines) {
        fail("A5004", `Output limit exceeded (${ctx.limits.maxOutputLines} lines)`, node);
      }
      ctx.output(display(value));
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
        try { result = evaluate(node.body, env, ctx); }
        catch (e) {
          if (e instanceof BreakSignal) break;
          if (e instanceof ContinueSignal) continue;
          throw e;
        }
      }
      return result;
    }
    case "for": {
      const iterable = evaluate(node.iterable, env, ctx);
      const items = Array.isArray(iterable) ? iterable
        : typeof iterable === "string" ? [...iterable]
        : iterable && typeof iterable === "object" && !iterable.__struct
          ? Object.keys(iterable) : null;
      if (!items) fail("A4021", `Cannot iterate over ${runtimeType(iterable)}`, node.iterable);
      let result = null, iterations = 0;
      for (const item of items) {
        if (++iterations > ctx.limits.maxLoopIterations) {
          fail("A5005", `Loop iteration limit exceeded (${ctx.limits.maxLoopIterations})`, node);
        }
        const scope = new Environment(env);
        scope.define(node.name, item);
        try { result = evaluate(node.body, scope, ctx); }
        catch (e) {
          if (e instanceof BreakSignal) break;
          if (e instanceof ContinueSignal) continue;
          throw e;
        }
      }
      return result;
    }
    case "break": throw new BreakSignal();
    case "continue": throw new ContinueSignal();
    case "return":
      throw new ReturnSignal(node.value ? evaluate(node.value, env, ctx) : null);
    case "literal": return node.value;
    case "variable": return env.get(node.name, node);
    case "array":
      return guardArray(ctx, node.items.map(item => evaluate(item, env, ctx)), node);
    case "map": {
      const out = {};
      for (const e of node.entries) out[e.key] = evaluate(e.value, env, ctx);
      return out;
    }
    case "structLiteral": {
      const fields = {};
      for (const f of node.fields) fields[f.name] = evaluate(f.value, env, ctx);
      return { __struct: node.name, fields };
    }
    case "member": {
      const obj = evaluate(node.object, env, ctx);
      return memberValue(ctx, obj, node.name, node);
    }
    case "index": {
      const obj = evaluate(node.object, env, ctx);
      const index = evaluate(node.index, env, ctx);
      if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof index === "string") {
        return index in obj ? some(obj[index]) : none();
      }
      checkIndex(obj, index, node);
      return obj[index];
    }
    case "function":
      return {
        __fn: true, name: null, params: node.params, returnType: node.returnType,
        body: node.body, closure: env, async: !!node.async, typeParams: node.typeParams ?? [],
      };
    case "match": {
      const subject = evaluate(node.subject, env, ctx);
      for (const arm of node.arms) {
        const scope = new Environment(env);
        if (matchPattern(ctx, arm.pattern, subject, scope)) {
          if (arm.body.expression) return evaluate(arm.body.expression, scope, ctx);
          return evaluate(arm.body, scope, ctx);
        }
      }
      fail("A4022", `No match arm matched ${display(subject)}`, node,
        "Add a wildcard arm: _ => { ... }");
    }
    case "await": {
      const value = evaluate(node.value, env, ctx);
      if (value?.__task) return value.run();
      return value;
    }
    case "propagate": {
      const value = evaluate(node.value, env, ctx);
      if (value?.__option) {
        if (value.some) return value.value;
        if (ctx.functionDepth > 0) throw new ReturnSignal(value);
        fail("A4023", "Cannot propagate None outside a function", node);
      }
      if (value?.__result) {
        if (value.ok) return value.value;
        if (ctx.functionDepth > 0) throw new ReturnSignal(value);
        fail("A4023", `Cannot propagate Err(${display(value.value)}) outside a function`, node);
      }
      fail("A4023", `? operator expects Option or Result, got ${runtimeType(value)}`, node);
    }
    case "call": {
      const callee = evaluate(node.callee, env, ctx);
      const args = node.args.map(a => evaluate(a, env, ctx));
      return callValue(ctx, callee, args, node);
    }
    case "unary": {
      const v = evaluate(node.value, env, ctx);
      if (node.op === "-") {
        if (typeof v !== "number") fail("A4008", `Unary - expects Number, got ${runtimeType(v)}`, node);
        return -v;
      }
      return !truthy(v);
    }
    case "binary": return evaluateBinary(ctx, node, env);
  }
  fail("A4010", `Unknown node kind '${node.kind}'`, node);
}

export function memberValue(ctx, obj, name, node) {
  if (obj?.__enumDecl) {
    const variant = obj.variants.find(v => v.name === name);
    if (!variant) fail("A4020", `Enum '${obj.name}' has no variant '${name}'`, node ?? {});
    if (variant.types.length === 0) return { __enum: obj.name, variant: name, args: [] };
    return { __enumCtor: true, enumName: obj.name, variant: name, arity: variant.types.length };
  }
  if (obj?.__module) {
    if (!(name in obj.exports)) {
      fail("A4019", `Module '${obj.name}' does not export '${name}'`, node ?? {},
        `Exports: ${Object.keys(obj.exports).join(", ") || "(none)"}`);
    }
    return obj.exports[name];
  }
  if (obj?.__struct) {
    if (!(name in obj.fields)) {
      fail("A4020", `Struct '${obj.__struct}' has no field '${name}'`, node ?? {});
    }
    return obj.fields[name];
  }
  if (obj?.__option) {
    if (name === "isSome") return () => obj.some;
    if (name === "isNone") return () => !obj.some;
    if (name === "unwrap") return () => {
      if (!obj.some) fail("A4015", "unwrap called on None", node ?? {});
      return obj.value;
    };
    if (name === "unwrapOr") return fallback => obj.some ? obj.value : fallback;
  }
  if (obj?.__result) {
    if (name === "isOk") return () => obj.ok;
    if (name === "isErr") return () => !obj.ok;
    if (name === "unwrap") return () => {
      if (!obj.ok) fail("A4015", `unwrap called on Err(${display(obj.value)})`, node ?? {});
      return obj.value;
    };
    if (name === "unwrapOr") return fallback => obj.ok ? obj.value : fallback;
  }
  if ((Array.isArray(obj) || typeof obj === "string") && name === "length") return obj.length;
  if (obj && typeof obj === "object") {
    if (name in obj) return obj[name];
    fail("A4020", `Map has no key '${name}'`, node ?? {},
      "Use map[\"key\"] to get an Option instead");
  }
  fail("A4020", `Cannot read field '${name}' of ${runtimeType(obj)}`, node ?? {});
}

export function evaluateBinary(ctx, node, env) {
  if (node.op === "&&") {
    return truthy(evaluate(node.left, env, ctx)) && truthy(evaluate(node.right, env, ctx));
  }
  if (node.op === "||") {
    return truthy(evaluate(node.left, env, ctx)) || truthy(evaluate(node.right, env, ctx));
  }
  const l = evaluate(node.left, env, ctx);
  const r = evaluate(node.right, env, ctx);
  return applyBinary(ctx, node.op, l, r, node);
}

export function applyBinary(ctx, op, l, r, node) {
  switch (op) {
    case "+":
      if (typeof l === "number" && typeof r === "number") return l + r;
      if (typeof l === "string" && typeof r === "string") return guardString(ctx, l + r, node);
      if (Array.isArray(l) && Array.isArray(r)) return guardArray(ctx, [...l, ...r], node);
      fail("A4008", `Operator + cannot combine ${runtimeType(l)} and ${runtimeType(r)}`, node ?? {},
        "Convert explicitly with str() or num()");
    case "-": case "*": case "/": case "%": {
      if (typeof l !== "number" || typeof r !== "number") {
        fail("A4008",
          `Operator ${op} expects Number operands, got ${runtimeType(l)} and ${runtimeType(r)}`, node ?? {});
      }
      if ((op === "/" || op === "%") && r === 0) {
        fail("A4009", op === "/" ? "Division by zero" : "Modulo by zero", node ?? {});
      }
      return op === "-" ? l - r : op === "*" ? l * r : op === "/" ? l / r : l % r;
    }
    case "==": return deepEqual(l, r);
    case "!=": return !deepEqual(l, r);
    case "<": case ">": case "<=": case ">=": {
      const okTypes = (typeof l === "number" && typeof r === "number") ||
        (typeof l === "string" && typeof r === "string");
      if (!okTypes) {
        fail("A4008", `Operator ${op} cannot compare ${runtimeType(l)} with ${runtimeType(r)}`, node ?? {});
      }
      return op === "<" ? l < r : op === ">" ? l > r : op === "<=" ? l <= r : l >= r;
    }
  }
  fail("A4010", `Unknown operator '${op}'`, node ?? {});
}

function checkIndex(obj, index, node) {
  if (!Array.isArray(obj) && typeof obj !== "string") {
    fail("A4011", `Cannot index ${runtimeType(obj)}`, node);
  }
  if (typeof index !== "number" || !Number.isInteger(index)) {
    fail("A4012", `Index must be a whole Number, got ${runtimeType(index)}`, node);
  }
  if (index < 0 || index >= obj.length) {
    fail("A4013", `Index ${index} out of bounds for length ${obj.length}`, node,
      "Valid indexes run from 0 to length - 1; use push() to append");
  }
}

export function prepareProgram(source, options = {}) {
  const program = parse(tokenize(source));
  const ctx = makeContext(options);
  for (const stmt of program.body) {
    if (stmt.kind === "permissions") applyManifest(ctx.security, stmt.manifest, stmt);
  }
  if (options.typeCheck !== false) checkProgram(program);
  return { program, ctx };
}

export function check(source) {
  const program = parse(tokenize(source));
  checkProgram(program);
  return program;
}

export function run(source, optionsOrOutput) {
  const options = typeof optionsOrOutput === "function"
    ? { output: optionsOrOutput } : (optionsOrOutput ?? {});
  const { program, ctx } = prepareProgram(source, options);
  const env = createGlobalEnv(ctx);
  try {
    const result = evaluate(program, env, ctx);
    // Drain cooperative tasks that were spawned but never awaited.
    for (const task of ctx.tasks) if (task.state === "pending") task.run();
    return result;
  } catch (e) {
    if (e instanceof ReturnSignal) fail("A4014", "return outside a function", {});
    if (e instanceof BreakSignal || e instanceof ContinueSignal) {
      fail("A4014", "break/continue outside a loop", {});
    }
    if (e instanceof RangeError) {
      fail("A5006", "Call depth limit exceeded — possible infinite recursion", {});
    }
    throw e;
  }
}

export { AlzakiError, some, none, ok, err };
