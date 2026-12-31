// Alzaki WebAssembly compiler for the numeric subset: top-level functions
// and main code using Number values, arithmetic, comparisons, if/while,
// recursion and print. Anything outside the subset is refused with a clear
// error (use the VM/JIT for the full language) — never silently miscompiled.
import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
import { checkProgram } from "./checker.js";
import { fail } from "./errors.js";

const uleb = n => { const out = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n); return out; };
const sleb = n => { const out = []; let more = true;
  while (more) { let b = n & 0x7f; n >>= 7;
    if ((n === 0 && !(b & 0x40)) || (n === -1 && (b & 0x40))) more = false; else b |= 0x80;
    out.push(b); } return out; };
const f64bytes = v => [...new Uint8Array(new Float64Array([v]).buffer)];
const vec = items => [...uleb(items.length), ...items.flat()];
const section = (id, body) => [id, ...uleb(body.length), ...body];
const nameBytes = s => { const b = [...new TextEncoder().encode(s)]; return [...uleb(b.length), ...b]; };

const BINOP = { "+": 0xa0, "-": 0xa1, "*": 0xa2, "/": 0xa3,
  "==": 0x61, "!=": 0x62, "<": 0x63, ">": 0x64, "<=": 0x65, ">=": 0x66 };

export function compileToWasm(source) {
  const program = parse(tokenize(source));
  checkProgram(program);
  const functions = [];
  const mainBody = [];
  for (const stmt of program.body) {
    if (stmt.kind === "let" && stmt.value.kind === "function" && !stmt.mutable) {
      if (stmt.value.async) fail("A9101", "WASM target does not support async functions", stmt);
      functions.push({ name: stmt.name, params: stmt.value.params.map(p => p.name), body: stmt.value.body });
    } else if (stmt.kind !== "permissions") mainBody.push(stmt);
  }
  functions.push({ name: "main", params: [], body: { kind: "block", body: mainBody } });
  const fnIndex = new Map(functions.map((f, i) => [f.name, i + 1])); // 0 = print import

  function compileFunction(fn) {
    const locals = new Map(fn.params.map((p, i) => [p, i]));
    const collect = node => {
      if (!node || typeof node !== "object") return;
      if (node.kind === "let") { if (!locals.has(node.name)) locals.set(node.name, locals.size); }
      if (node.kind === "for") fail("A9101", "WASM target does not support for loops yet; use while", node);
      for (const v of Object.values(node)) {
        if (Array.isArray(v)) v.forEach(collect);
        else if (v && typeof v === "object") collect(v);
      }
    };
    collect(fn.body);
    const code = [];
    const labels = []; // "loop" | "block"
    const emit = (...bytes) => code.push(...bytes);

    function expr(node) {
      switch (node.kind) {
        case "literal":
          if (typeof node.value === "number") { emit(0x44, ...f64bytes(node.value)); return; }
          if (typeof node.value === "boolean") { emit(0x44, ...f64bytes(node.value ? 1 : 0)); return; }
          break;
        case "variable":
          if (locals.has(node.name)) { emit(0x20, ...uleb(locals.get(node.name))); return; }
          break;
        case "unary":
          if (node.op === "-") { expr(node.value); emit(0x9a); return; }
          if (node.op === "!") { expr(node.value); emit(0x44, ...f64bytes(0), 0x61, 0xb7); return; }
          break;
        case "binary": {
          if (node.op === "%") fail("A9101", "WASM target does not support % yet", node);
          if (node.op === "&&" || node.op === "||") {
            expr(node.left); emit(0x44, ...f64bytes(0), 0x62);
            expr(node.right); emit(0x44, ...f64bytes(0), 0x62);
            emit(node.op === "&&" ? 0x71 : 0x72, 0xb7); return;
          }
          if (BINOP[node.op] !== undefined) {
            expr(node.left); expr(node.right); emit(BINOP[node.op]);
            if (["==", "!=", "<", ">", "<=", ">="].includes(node.op)) emit(0xb7);
            return;
          }
          break;
        }
        case "call": {
          if (node.callee.kind === "variable" && fnIndex.has(node.callee.name)) {
            node.args.forEach(expr);
            emit(0x10, ...uleb(fnIndex.get(node.callee.name)));
            return;
          }
          break;
        }
      }
      fail("A9101", `WASM target does not support '${node.kind}' — numeric subset only`, node);
    }
    function block(node) { node.body.forEach(stmt); }
    function stmt(node) {
      switch (node.kind) {
        case "let": expr(node.value); emit(0x21, ...uleb(locals.get(node.name))); return;
        case "assign":
          if (node.target.kind !== "variable" || !locals.has(node.target.name))
            fail("A9101", "WASM target only assigns local variables", node);
          expr(node.value); emit(0x21, ...uleb(locals.get(node.target.name))); return;
        case "print": expr(node.value); emit(0x10, 0x00); return;
        case "expr": expr(node.value); emit(0x1a); return;
        case "return": if (node.value) expr(node.value); else emit(0x44, ...f64bytes(0)); emit(0x0f); return;
        case "if":
          expr(node.cond); emit(0x44, ...f64bytes(0), 0x62, 0x04, 0x40);
          labels.push("block"); block(node.thenBranch);
          if (node.elseBranch) { emit(0x05); block(node.elseBranch); }
          labels.pop(); emit(0x0b); return;
        case "while":
          emit(0x02, 0x40); labels.push("block");
          emit(0x03, 0x40); labels.push("loop");
          expr(node.cond); emit(0x44, ...f64bytes(0), 0x61, 0x0d, 0x01);
          block(node.body);
          emit(0x0c, 0x00, 0x0b); labels.pop();
          emit(0x0b); labels.pop(); return;
        case "break": case "continue": {
          const want = node.kind === "break" ? "block" : "loop";
          let depth = -1;
          for (let i = labels.length - 1; i >= 0; i--) {
            if (labels[i] === want) { depth = labels.length - 1 - i; break; }
          }
          if (depth < 0) fail("A9101", `${node.kind} outside a loop`, node);
          emit(0x0c, ...uleb(depth)); return;
        }
        case "block": block(node); return;
        case "permissions": return;
        default: fail("A9101", `WASM target does not support '${node.kind}' — numeric subset only`, node);
      }
    }
    block(fn.body);
    emit(0x44, ...f64bytes(0), 0x0b); // default return + end
    const localDecls = locals.size > fn.params.length
      ? [[...uleb(locals.size - fn.params.length), 0x7c]] : [];
    const body = [...vec(localDecls), ...code];
    return [...uleb(body.length), ...body];
  }

  const types = [
    [0x60, ...vec([[0x7c]]), ...vec([])],                    // print(f64)
    ...functions.map(f => [0x60, ...vec(f.params.map(() => [0x7c])), ...vec([[0x7c]])]),
  ];
  const module = [
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, vec(types)),
    ...section(2, vec([[...nameBytes("env"), ...nameBytes("print"), 0x00, 0x00]])),
    ...section(3, vec(functions.map((_, i) => [i + 1]))),
    ...section(7, vec(functions.map((f, i) => [...nameBytes(f.name), 0x00, ...uleb(i + 1)]))),
    ...section(10, vec(functions.map(compileFunction))),
  ];
  return new Uint8Array(module);
}

export async function runWasm(source, options = {}) {
  const bytes = compileToWasm(source);
  const outputs = [];
  const output = options.output ?? console.log;
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: { print: v => { outputs.push(v); output(Number.isInteger(v) ? String(v) : String(v)); } },
  });
  const result = instance.exports.main();
  return { result, outputs, bytes, exports: instance.exports };
}
