// Alzaki JIT tier: transpiles the checked AST to JavaScript at runtime and
// lets the host engine (V8) JIT-compile that to machine code. Honest scope:
// this is not Alzaki's own machine-code JIT; it is a runtime compilation
// tier on top of the host JIT, with automatic fallback to the bytecode VM
// for language features outside the transpiled subset (structs, enums,
// match, modules, async, Option/Result propagation).
import { prepareProgram, createGlobalEnv, applyBinary, memberValue, truthy } from "./interpreter.js";
import { runVM } from "./vm.js";
import { display, deepEqual } from "./types.js";
import { fail } from "./errors.js";

class Unsupported extends Error {}

export function transpileToJS(program) {
  const declared = new Set();
  const collect = node => {
    if (!node || typeof node !== "object") return;
    if (node.kind === "let") declared.add(node.name);
    if (node.kind === "for") declared.add(node.name);
    if (node.kind === "function") node.params.forEach(p => declared.add(p.name));
    for (const v of Object.values(node)) {
      if (Array.isArray(v)) v.forEach(collect);
      else if (v && typeof v === "object") collect(v);
    }
  };
  collect(program);
  const name = n => declared.has(n) ? `_${n}` : n;
  let tempCount = 0;

  function expr(node) {
    switch (node.kind) {
      case "literal":
        return typeof node.value === "string" ? JSON.stringify(node.value)
          : node.value === null ? "null" : String(node.value);
      case "variable": return name(node.name);
      case "array": return `[${node.items.map(expr).join(", ")}]`;
      case "map":
        return `({${node.entries.map(e => `${JSON.stringify(e.key)}: ${expr(e.value)}`).join(", ")}})`;
      case "member": return `__member(${expr(node.object)}, ${JSON.stringify(node.name)})`;
      case "index": return `__index(${expr(node.object)}, ${expr(node.index)})`;
      case "call": {
        const callee = node.callee.kind === "variable" ? name(node.callee.name)
          : `(${expr(node.callee)})`;
        return `${callee}(${node.args.map(expr).join(", ")})`;
      }
      case "function": {
        if (node.async) throw new Unsupported("async functions");
        return `(function(${node.params.map(p => `_${p.name}`).join(", ")}) {
          __enter(); try { ${block(node.body)} } finally { __exit(); } })`;
      }
      case "unary":
        return node.op === "-" ? `__neg(${expr(node.value)})` : `(!__truthy(${expr(node.value)}))`;
      case "binary": {
        const l = expr(node.left), r = expr(node.right);
        if (node.op === "&&") return `(__truthy(${l}) && __truthy(${r}))`;
        if (node.op === "||") return `(__truthy(${l}) || __truthy(${r}))`;
        if (["+", "-", "*", "/", "%", "<", ">", "<=", ">="].includes(node.op)) {
          // Numeric fast path inline so V8 can specialize; other types go
          // through the exact interpreter semantics.
          return `__num(${JSON.stringify(node.op)}, ${l}, ${r})`;
        }
        return `__bin(${JSON.stringify(node.op)}, ${l}, ${r})`;
      }
      default: throw new Unsupported(node.kind);
    }
  }
  function block(node) { return node.body.map(stmt).join("\n"); }
  function stmt(node) {
    switch (node.kind) {
      case "permissions": return "";
      case "let": {
        if (node.value.kind === "function" && !node.mutable) {
          if (node.value.async) throw new Unsupported("async functions");
          const fn = node.value;
          return `function _${node.name}(${fn.params.map(p => `_${p.name}`).join(", ")}) {
            __enter(); try { ${block(fn.body)} } finally { __exit(); } }`;
        }
        return `${node.mutable ? "let" : "const"} _${node.name} = ${expr(node.value)};`;
      }
      case "assign": {
        const v = expr(node.value);
        if (node.target.kind === "variable") return `_${node.target.name} = ${v};`;
        if (node.target.kind === "member")
          return `__setMember(${expr(node.target.object)}, ${JSON.stringify(node.target.name)}, ${v});`;
        return `__setIndex(${expr(node.target.object)}, ${expr(node.target.index)}, ${v});`;
      }
      case "expr": return `${expr(node.value)};`;
      case "print": return `__print(${expr(node.value)});`;
      case "if":
        return `if (__truthy(${expr(node.cond)})) { ${block(node.thenBranch)} }` +
          (node.elseBranch ? ` else { ${block(node.elseBranch)} }` : "");
      case "while":
        return `while (__truthy(${expr(node.cond)})) { __tick(); ${block(node.body)} }`;
      case "for":
        return `for (const _${node.name} of __iter(${expr(node.iterable)})) { __tick(); ${block(node.body)} }`;
      case "break": return "break;";
      case "continue": return "continue;";
      case "return": return `return ${node.value ? expr(node.value) : "null"};`;
      case "block": return `{ ${block(node)} }`;
      default: throw new Unsupported(node.kind);
    }
  }
  return program.body.map(stmt).join("\n");
}

export function compileJIT(source, options = {}) {
  const { program, ctx } = prepareProgram(source, options);
  let code;
  try { code = transpileToJS(program); }
  catch (e) {
    if (e instanceof Unsupported) return { supported: false, reason: e.message, program, ctx };
    throw e;
  }
  const globals = createGlobalEnv(ctx);
  const builtinNames = [...globals.vars.keys()].filter(n => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(n));
  let steps = 0, depth = 0;
  const helpers = {
    __truthy: truthy,
    __bin: (op, l, r) => applyBinary(ctx, op, l, r, {}),
    __num: (op, l, r) => {
      if (typeof l === "number" && typeof r === "number" && r !== 0) {
        switch (op) {
          case "+": return l + r; case "-": return l - r;
          case "*": return l * r; case "/": return l / r;
          case "%": return l % r; case "<": return l < r;
          case ">": return l > r; case "<=": return l <= r;
          case ">=": return l >= r;
        }
      }
      return applyBinary(ctx, op, l, r, {});
    },
    __neg: v => {
      if (typeof v !== "number") fail("A4008", "Unary - expects Number", {});
      return -v;
    },
    __member: (obj, n) => memberValue(ctx, obj, n, {}),
    __index: (obj, index) => {
      if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof index === "string") {
        const { some, none } = globals.vars.get("Some") ? {} : {};
        return index in obj ? { __option: true, some: true, value: obj[index] }
          : { __option: true, some: false, value: null };
      }
      if (!Array.isArray(obj) && typeof obj !== "string") fail("A4011", "Cannot index value", {});
      if (!Number.isInteger(index) || index < 0 || index >= obj.length)
        fail("A4013", `Index ${index} out of bounds for length ${obj.length}`, {});
      return obj[index];
    },
    __setMember: (obj, n, v) => {
      if (obj?.__struct) obj.fields[n] = v;
      else if (obj && typeof obj === "object") obj[n] = v;
      else fail("A4020", `Cannot set field '${n}'`, {});
      return v;
    },
    __setIndex: (obj, index, v) => { obj[index] = v; return v; },
    __iter: v => Array.isArray(v) ? v : typeof v === "string" ? [...v]
      : v && typeof v === "object" ? Object.keys(v)
      : fail("A4021", "Cannot iterate over value", {}),
    __print: v => {
      if (++ctx.outputLines > ctx.limits.maxOutputLines)
        fail("A5004", "Output limit exceeded", {});
      ctx.output(display(v));
    },
    __tick: () => {
      if (++steps > ctx.limits.maxSteps)
        fail("A5001", `Step limit exceeded (${ctx.limits.maxSteps} steps)`, {});
    },
    __enter: () => {
      if (++depth > ctx.limits.maxCallDepth)
        fail("A5006", "Call depth limit exceeded — possible infinite recursion", {});
      if (++steps > ctx.limits.maxSteps)
        fail("A5001", `Step limit exceeded (${ctx.limits.maxSteps} steps)`, {});
    },
    __exit: () => { depth--; },
  };
  const helperNames = Object.keys(helpers);
  const fn = new Function(...builtinNames, ...helperNames,
    `"use strict";\n${code}\nreturn null;`);
  const builtinValues = builtinNames.map(n => globals.vars.get(n));
  return {
    supported: true, code, program, ctx,
    run: () => fn(...builtinValues, ...helperNames.map(n => helpers[n])),
  };
}

export function runJIT(source, options = {}) {
  const compiled = compileJIT(source, options);
  if (!compiled.supported) {
    return { result: runVM(source, options), engine: "vm-fallback", reason: compiled.reason };
  }
  return { result: compiled.run(), engine: "jit", code: compiled.code };
}

// Adaptive tier: run on the VM until a program is hot, then JIT-compile it.
export class JitTier {
  constructor(threshold = 3) { this.threshold = threshold; this.counts = new Map(); this.cache = new Map(); }
  run(source, options = {}) {
    const count = (this.counts.get(source) ?? 0) + 1;
    this.counts.set(source, count);
    if (count < this.threshold) {
      return { result: runVM(source, options), engine: "vm", runs: count };
    }
    if (!this.cache.has(source)) this.cache.set(source, compileJIT(source, options));
    const compiled = this.cache.get(source);
    if (!compiled.supported) {
      return { result: runVM(source, options), engine: "vm-fallback", reason: compiled.reason, runs: count };
    }
    // Recompile per run so output/limits bind to this call's options.
    const fresh = compileJIT(source, options);
    return { result: fresh.run(), engine: "jit", runs: count };
  }
}
export { deepEqual };
