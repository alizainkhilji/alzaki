import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
class ReturnSignal { constructor(value) { this.value = value; } }
export class Environment {
  constructor(parent = null) { this.vars = new Map(); this.parent = parent; }
  define(name, value) { this.vars.set(name, value); }
  get(name) { if (this.vars.has(name)) return this.vars.get(name);
    if (this.parent) return this.parent.get(name);
    throw new Error(`Undefined variable: ${name}`); }
  set(name, value) { if (this.vars.has(name)) { this.vars.set(name, value); return; }
    if (this.parent) { this.parent.set(name, value); return; }
    throw new Error(`Undefined variable: ${name}`); }
}
export function createGlobalEnv(output = console.log) {
  const env = new Environment();
  const builtins = {
    len: a => a.length, push: (a, v) => { a.push(v); return a; },
    str: v => String(v), num: v => Number(v),
    abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sqrt: Math.sqrt,
    min: (...a) => Math.min(...a), max: (...a) => Math.max(...a),
    type: v => Array.isArray(v) ? "array" : v === null ? "null" : typeof v
  };
  for (const [k, v] of Object.entries(builtins)) env.define(k, v);
  env.define("__output", output);
  return env;
}
function truthy(v) { return v !== false && v !== null && v !== 0 && v !== ""; }
export function evaluate(node, env) {
  switch (node.kind) {
    case "program": case "block": {
      const scope = node.kind === "block" ? new Environment(env) : env;
      let result = null;
      for (const stmt of node.body) result = evaluate(stmt, scope);
      return result; }
    case "let": { const v = evaluate(node.value, env); env.define(node.name, v); return v; }
    case "assign": { const v = evaluate(node.value, env);
      if (node.target.kind === "variable") env.set(node.target.name, v);
      else { const obj = evaluate(node.target.object, env);
        obj[evaluate(node.target.index, env)] = v; }
      return v; }
    case "expr": return evaluate(node.value, env);
    case "print": { const v = evaluate(node.value, env);
      env.get("__output")(Array.isArray(v) ? JSON.stringify(v) : String(v)); return v; }
    case "if": return truthy(evaluate(node.cond, env))
      ? evaluate(node.thenBranch, env)
      : (node.elseBranch ? evaluate(node.elseBranch, env) : null);
    case "while": { let result = null, guard = 0;
      while (truthy(evaluate(node.cond, env))) {
        if (++guard > 1000000) throw new Error("Loop iteration limit exceeded");
        result = evaluate(node.body, env); }
      return result; }
    case "return": throw new ReturnSignal(node.value ? evaluate(node.value, env) : null);
    case "literal": return node.value;
    case "variable": return env.get(node.name);
    case "array": return node.items.map(item => evaluate(item, env));
    case "index": { const obj = evaluate(node.object, env);
      return obj[evaluate(node.index, env)]; }
    case "function": return { __fn: true, params: node.params, body: node.body, closure: env };
    case "call": { const callee = evaluate(node.callee, env);
      const args = node.args.map(a => evaluate(a, env));
      if (typeof callee === "function") return callee(...args);
      if (callee && callee.__fn) {
        const scope = new Environment(callee.closure);
        callee.params.forEach((p, i) => scope.define(p, args[i] ?? null));
        try { return evaluate(callee.body, scope); }
        catch (e) { if (e instanceof ReturnSignal) return e.value; throw e; } }
      throw new Error("Value is not callable"); }
    case "unary": { const v = evaluate(node.value, env);
      return node.op === "-" ? -v : !truthy(v); }
    case "binary": {
      if (node.op === "&&") return truthy(evaluate(node.left, env)) && truthy(evaluate(node.right, env));
      if (node.op === "||") return truthy(evaluate(node.left, env)) || truthy(evaluate(node.right, env));
      const l = evaluate(node.left, env), r = evaluate(node.right, env);
      switch (node.op) {
        case "+": return l + r; case "-": return l - r; case "*": return l * r;
        case "/": if (r === 0) throw new Error("Division by zero"); return l / r;
        case "%": return l % r;
        case "==": return l === r; case "!=": return l !== r;
        case "<": return l < r; case ">": return l > r;
        case "<=": return l <= r; case ">=": return l >= r;
      } }
  }
  throw new Error(`Unknown node kind: ${node.kind}`);
}
export function run(source, output) {
  const env = createGlobalEnv(output);
  return evaluate(parse(tokenize(source)), env);
}
